/**
 * Pull (FR-SYNC-05, FR-SYNC-07): page through server changes and write them straight into Dexie, never through
 * the repositories, so nothing pulled is queued again. Pages are stored as they come, without reference checks
 * (a matchup may land before its plays). A record with a pending outbox row is left alone: the local edit wins
 * until its push resolves it.
 */
import { LOCAL_SPACE_ID, type PullResponse, type ServerRecord, type SpaceInfo } from '@/api/contract';
import { getActiveSpaceId, isSyncedSpace, setActiveSpaceId } from '@/db/activeSpace';
import { SPACE_SETTING_KEYS } from '@/db/repos/settings';
import { getDb, type FlagDB, type SpaceSettingsRow } from '@/db/schema';
import { migrateRecord } from '@/domain/recordMigrations';
import { META_KEYS, type SpaceId, type Stored } from '@/domain/spaces';
import { SCHEMA_VERSION } from '@/domain/types';
import type { ApiClient } from './apiClient';
import {
  TABLE_OF_KIND,
  WRITE_ORDER,
  outboxRow,
  readCursors,
  readSnapshot,
  settingsRecordId,
  syncTables,
  tableOf,
  writeCursors,
  type AnyRecord,
  type Cursors,
  type DataKind,
  type Notices,
} from './local';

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
export async function storeServerRecord(db: FlagDB, r: ServerRecord): Promise<boolean> {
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

/** Synced spaces this device knows: `spaces` rows, cursors, outbox rows and records that carry them. */
async function knownSpaces(db: FlagDB, cursors: Cursors): Promise<Set<SpaceId>> {
  const ids = new Set<SpaceId>([...(await db.spaces.toCollection().primaryKeys()), ...Object.keys(cursors)]);
  for (const id of await db.outbox.orderBy('spaceId').uniqueKeys()) ids.add(String(id));
  for (const t of WRITE_ORDER) {
    for (const id of await db[t].orderBy('spaceId').uniqueKeys()) ids.add(String(id));
  }
  return new Set([...ids].filter(isSyncedSpace));
}

/** Delete everything of a space the user no longer belongs to (records, settings, outbox, device picks). */
async function removeSpace(db: FlagDB, spaceId: SpaceId): Promise<string> {
  const name = (await db.spaces.get(spaceId))?.name ?? spaceId;
  for (const t of WRITE_ORDER) await db[t].where('spaceId').equals(spaceId).delete();
  await db.spaceSettings.delete(spaceId);
  await db.outbox.where('spaceId').equals(spaceId).delete();
  await db.spaces.delete(spaceId);
  const app = await db.settings.get('app');
  const picks = app?.ui.wristbandBySpace;
  if (app && picks && spaceId in picks) {
    const { [spaceId]: _gone, ...rest } = picks;
    await db.settings.put({ ...app, ui: { ...app.ui, wristbandBySpace: rest } });
  }
  return name;
}

function recordName(r: ServerRecord): string {
  const name = (r.data as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name !== '' ? name : r.id;
}

interface PageResult {
  stored: number;
  removed: SpaceId[];
}

/**
 * One page in one transaction. `held` caps a space's saved cursor below a record that was skipped for its newer
 * schemaVersion, so that record is fetched again after the app updates (later records are re-fetched too;
 * storing them again is harmless).
 */
async function applyPage(
  db: FlagDB,
  res: PullResponse,
  held: Cursors,
  notices: Notices,
): Promise<PageResult> {
  const listed = new Set(res.spaces.map((s) => s.id));
  const cursors = await readCursors(db);
  // A personal space always exists: an empty list is a server anomaly, never a reason to wipe the device.
  const removed =
    res.spaces.length === 0 ? [] : [...(await knownSpaces(db, cursors))].filter((id) => !listed.has(id));
  for (const id of removed) {
    notices.add('space-removed', await removeSpace(db, id));
    delete cursors[id];
  }
  await db.spaces.bulkPut(res.spaces);
  await saveSnapshotSpaces(db, res.spaces);

  let stored = 0;
  for (const r of res.records) {
    if (!listed.has(r.spaceId)) continue;
    if (r.schemaVersion > SCHEMA_VERSION) {
      notices.add('update-required', recordName(r));
      held[r.spaceId] = Math.min(held[r.spaceId] ?? Infinity, r.version - 1);
      continue;
    }
    if (await outboxRow(db, r.id)) continue;
    if (await storeServerRecord(db, r)) stored++;
  }

  for (const [id, c] of Object.entries(res.cursors)) {
    if (listed.has(id)) cursors[id] = Math.max(0, Math.min(c, held[id] ?? c));
  }
  await writeCursors(db, cursors);
  return { stored, removed };
}

/** Keep the offline-start snapshot's space list in step with the server. */
async function saveSnapshotSpaces(db: FlagDB, spaces: SpaceInfo[]): Promise<void> {
  const snap = await readSnapshot(db);
  if (snap) await db.syncMeta.put({ key: 'session', value: { ...snap, spaces } });
}

/** Cursors to send: every known synced space, 0 for one never pulled. */
async function requestCursors(db: FlagDB): Promise<Cursors> {
  const saved = await readCursors(db);
  const out: Cursors = {};
  for (const id of await knownSpaces(db, saved)) out[id] = saved[id] ?? 0;
  return out;
}

/** Pull pages until `!hasMore`. Returns how many local records changed. */
export async function pullAll(api: ApiClient, notices: Notices, now: number): Promise<number> {
  const db = getDb();
  let paging = await db.transaction('r', syncTables(db), () => requestCursors(db));
  const held: Cursors = {};
  let pulled = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await api.pull({ schemaVersion: SCHEMA_VERSION, cursors: paging });
    const out = await db.transaction('rw', syncTables(db), () => applyPage(db, res, held, notices));
    pulled += out.stored;
    if (out.removed.includes(getActiveSpaceId())) {
      setActiveSpaceId(res.spaces.find((s) => s.kind === 'personal')?.id ?? LOCAL_SPACE_ID);
    }
    // keep paging from the server's cursors; only the saved ones are held back
    const next: Cursors = {};
    for (const s of res.spaces) next[s.id] = res.cursors[s.id] ?? paging[s.id] ?? 0;
    const moved = JSON.stringify(next) !== JSON.stringify(paging);
    paging = next;
    if (!res.hasMore || !moved) break;
  }
  await db.syncMeta.put({ key: 'lastPullAt', value: now });
  return pulled;
}
