/**
 * Pull (FR-SYNC-05, FR-SYNC-07): page through server changes and write them straight into Dexie, never through
 * the repositories, so nothing pulled is queued again. Pages are stored as they come, without reference checks
 * (a matchup may land before its plays). A record with a pending outbox row is left alone: the local edit wins
 * until its push resolves it.
 */
import type { Transaction } from 'dexie';
import { LOCAL_SPACE_ID, type PullResponse, type ServerRecord, type SpaceInfo } from '@/api/contract';
import { getActiveSpaceId, isSyncedSpace, setActiveSpaceId } from '@/db/activeSpace';
import { inSpace } from '@/db/repos/base';
import { SPACE_SETTING_KEYS } from '@/db/repos/settings';
import { getDb, type SpaceSettingsRow } from '@/db/schema';
import { migrateRecord } from '@/domain/recordMigrations';
import { META_KEYS, type SpaceId, type Stored } from '@/domain/spaces';
import { SCHEMA_VERSION, type ID } from '@/domain/types';
import type { ApiClient } from './apiClient';
import {
  TABLE_OF_KIND,
  WRITE_ORDER,
  outboxRow,
  personalSpaceId,
  readCursors,
  inTx,
  readSnapshot,
  settingsRecordId,
  syncTables,
  tableOf,
  userSpaceIds,
  writeCursors,
  writeTx,
  type AnyRecord,
  type Cursors,
  type DataKind,
  type Notices,
  type SyncDb,
} from './local';
import { copyToPersonal } from './ownCopy';

/** Safety net against a server that keeps answering hasMore without moving its cursors. */
const MAX_PAGES = 10_000;

/** Local stored form of a live server record, or undefined if its data is unusable. */
function toLocalRecord(r: ServerRecord & { kind: DataKind }): Stored<AnyRecord> | undefined {
  if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) return undefined;
  let body = r.data as Record<string, unknown>;
  const from = body.schemaVersion;
  if (typeof from === 'number' && from < SCHEMA_VERSION) {
    try {
      body = migrateRecord(TABLE_OF_KIND[r.kind], body, from) as Record<string, unknown>;
    } catch (e) {
      console.warn(`sync: cannot migrate pulled ${r.kind} ${r.id}, skipped`, e);
      return undefined;
    }
  }
  const out: Record<string, unknown> = { ...body };
  for (const k of META_KEYS) delete out[k];
  Object.assign(out, { id: r.id, spaceId: r.spaceId, version: r.version, createdBy: r.createdBy });
  if (r.originId !== null) out.originId = r.originId;
  return out as unknown as Stored<AnyRecord>;
}

/**
 * Write one server record over the local copy (callers have checked the outbox and schemaVersion). A tombstone
 * deletes the local record. Never rolls a record back to an older version and never touches a row of another
 * space. Returns whether local data changed.
 */
export async function storeServerRecord(db: SyncDb, r: ServerRecord): Promise<boolean> {
  if (r.kind === 'settings') {
    if (r.deleted || r.id !== settingsRecordId(r.spaceId)) return false;
    const prev = await db.spaceSettings.get(r.spaceId);
    if (prev?.version !== undefined && prev.version > r.version) return false;
    const row: Record<string, unknown> = { spaceId: r.spaceId, version: r.version };
    const data = (r.data ?? {}) as Record<string, unknown>;
    for (const k of SPACE_SETTING_KEYS) if (data[k] !== undefined) row[k] = data[k];
    await db.spaceSettings.put(row as SpaceSettingsRow);
    return true;
  }
  const kind = r.kind;
  const table = tableOf(db, kind);
  const prev = await table.get(r.id);
  if (prev && prev.spaceId !== r.spaceId) {
    console.warn(`sync: pulled ${kind} ${r.id} of ${r.spaceId} collides with a record of ${prev.spaceId}`);
    return false;
  }
  if (prev?.version !== undefined && prev.version > r.version) return false;
  if (r.deleted) {
    if (!prev) return false;
    await table.delete(r.id);
    return true;
  }
  const rec = toLocalRecord({ ...r, kind });
  if (!rec) return false;
  await table.put(rec);
  return true;
}

/**
 * Leave a space the server no longer lists (FR-SYNC-07). Pending work is kept first: every record with a
 * queued put is copied into the personal space as "(bản của tôi)" (queued). Then the space's records, settings,
 * outbox rows, `spaces` row and device wristband picks are deleted. The personal space itself is never removed,
 * and nothing is removed when there is no personal space to keep pending work in: the space stays and a
 * `rejected` notice names it. Returns whether the space was removed. Runs in its own transaction (a short one,
 * like a conflict resolution), before the page is applied.
 */
async function removeSpace(
  tx: Transaction,
  db: SyncDb,
  spaceId: SpaceId,
  personal: SpaceId | undefined,
  ctx: PullContext,
): Promise<boolean> {
  const name = (await db.spaces.get(spaceId))?.name ?? spaceId;
  if (!personal || personal === spaceId) {
    ctx.notices.add('rejected', name);
    return false;
  }
  const pending = await db.outbox.where('spaceId').equals(spaceId).toArray();
  pending.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  for (const row of pending) {
    if (row.op !== 'put' || row.kind === 'settings') continue;
    const rec = inSpace(await tableOf(db, row.kind).get(row.recordId), spaceId);
    if (rec) ctx.notices.add('own-copy', await copyToPersonal(tx, db, row.kind, rec, personal, ctx));
  }
  for (const t of WRITE_ORDER) await db[t].where('spaceId').equals(spaceId).delete();
  await db.spaceSettings.delete(spaceId);
  await db.outbox.where('spaceId').equals(spaceId).delete();
  await db.spaces.delete(spaceId);
  const cursors = await readCursors(db, ctx.userId);
  delete cursors[spaceId];
  await writeCursors(db, ctx.userId, cursors);
  const app = await db.settings.get('app');
  const picks = app?.ui.wristbandBySpace;
  if (app && picks && spaceId in picks) {
    const { [spaceId]: _gone, ...rest } = picks;
    await db.settings.put({ ...app, ui: { ...app.ui, wristbandBySpace: rest } });
  }
  ctx.notices.add('space-removed', name);
  return true;
}

function recordName(r: ServerRecord): string {
  const name = (r.data as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name !== '' ? name : r.id;
}

export interface PullContext {
  userId: string;
  newId: () => ID;
  now: number;
  notices: Notices;
}

/**
 * Spaces this user has pulled before (keys of the user's cursors) that the response no longer lists. Spaces never
 * pulled by this user are never candidates. A personal space always exists: an empty list is a server anomaly,
 * never a reason to remove anything.
 */
async function goneSpaces(db: SyncDb, res: PullResponse, userId: string): Promise<SpaceId[]> {
  if (res.spaces.length === 0) return [];
  const listed = new Set(res.spaces.map((s) => s.id));
  return Object.keys(await readCursors(db, userId)).filter((id) => !listed.has(id));
}

/**
 * One page in one transaction. `held` caps a space's saved cursor below a record that was skipped for its newer
 * schemaVersion, so that record is fetched again after the app updates (later records are re-fetched too;
 * storing them again is harmless).
 */
async function applyPage(db: SyncDb, res: PullResponse, held: Cursors, ctx: PullContext): Promise<number> {
  const listed = new Set(res.spaces.map((s) => s.id));
  await db.spaces.bulkPut(res.spaces);
  let stored = 0;
  for (const r of res.records) {
    if (!listed.has(r.spaceId)) continue;
    if (r.schemaVersion > SCHEMA_VERSION) {
      ctx.notices.add('update-required', recordName(r));
      held[r.spaceId] = Math.min(held[r.spaceId] ?? Infinity, r.version - 1);
      continue;
    }
    if (await outboxRow(db, r.id)) continue;
    if (await storeServerRecord(db, r)) stored++;
  }
  const cursors = await readCursors(db, ctx.userId);
  for (const [id, c] of Object.entries(res.cursors)) {
    if (listed.has(id)) cursors[id] = Math.max(0, Math.min(c, held[id] ?? c));
  }
  await writeCursors(db, ctx.userId, cursors);
  await saveSnapshotSpaces(db, ctx.userId, res.spaces);
  return stored;
}

/** Keep the offline-start snapshot's space list in step with the server. */
async function saveSnapshotSpaces(db: SyncDb, userId: string, spaces: SpaceInfo[]): Promise<void> {
  const snap = await readSnapshot(db);
  if (snap?.user.id === userId) await db.syncMeta.put({ key: 'session', value: { ...snap, spaces } });
}

/** Cursors to send: every synced space of this user (snapshot spaces and pulled ones), 0 for one never pulled. */
async function requestCursors(db: SyncDb, userId: string): Promise<Cursors> {
  const saved = await readCursors(db, userId);
  const out: Cursors = {};
  for (const id of await userSpaceIds(db, userId)) if (isSyncedSpace(id)) out[id] = saved[id] ?? 0;
  return out;
}

/** Pull pages until `!hasMore`. Returns how many local records changed. */
export async function pullAll(api: ApiClient, ctx: PullContext): Promise<number> {
  const db = getDb();
  let paging = await db.transaction('r', syncTables(db), (tx) => requestCursors(inTx(tx), ctx.userId));
  const held: Cursors = {};
  let pulled = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await api.pull({ schemaVersion: SCHEMA_VERSION, cursors: paging });
    const personal =
      res.spaces.find((s) => s.kind === 'personal' && s.ownerId === ctx.userId)?.id ??
      (await personalSpaceId(db, ctx.userId));
    for (const id of await goneSpaces(db, res, ctx.userId)) {
      const removed = await writeTx(db, (tdb, tx) => removeSpace(tx, tdb, id, personal, ctx));
      if (removed && getActiveSpaceId() === id) setActiveSpaceId(personal ?? LOCAL_SPACE_ID);
    }
    pulled += await writeTx(db, (tdb) => applyPage(tdb, res, held, ctx));
    // keep paging from the server's cursors; only the saved ones are held back
    const next: Cursors = {};
    for (const s of res.spaces) next[s.id] = res.cursors[s.id] ?? paging[s.id] ?? 0;
    const moved = JSON.stringify(next) !== JSON.stringify(paging);
    paging = next;
    if (!res.hasMore || !moved) break;
  }
  await db.syncMeta.put({ key: 'lastPullAt', value: ctx.now });
  return pulled;
}
