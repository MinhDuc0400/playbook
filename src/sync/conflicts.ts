/**
 * Push rejections (FR-SYNC-06, spec "Conflicts never lose work"). Each rejection is resolved in its own
 * transaction against the current local state, so an edit made while the push was in flight is never lost:
 * - stale / deleted put: the local version is saved as a new "(xung đột)" record (queued as a new put) and the
 *   original id takes the server copy (`current`, a tombstone deletes it); stale delete: dropped, record restored.
 *   A stale put whose `current` already holds exactly the local data (our earlier push landed but its response
 *   was lost) is treated as accepted instead;
 * - forbidden edit of an existing record: copied with its closure into the personal space as "(bản của tôi)",
 *   the team copy is pulled back; no personal space: kept with `syncError`;
 * - forbidden new record, invalid, missing-ref, not-member: kept with `syncError`, skipped by later pushes (no
 *   notice for a hidden matchup/install while Install is off, D-81). A
 *   missing-ref whose target was accepted in this run, or still waits in the outbox, is left queued instead (the
 *   next batch or run sends it after its target);
 * - id-taken: the record and its local referrers are re-keyed and queued again;
 * - settings: never copied; the server copy is kept and a `rejected` notice names "Cài đặt sân".
 * Server data is written directly (never queued); local copies go through the repo helpers (queued).
 */
import type { Transaction } from 'dexie';
import type { PushResponse, ServerRecord } from '@/api/contract';
import type { OutboxEntry } from '@/db/outbox';
import { inSpace, putRecords } from '@/db/repos/base';
import { getDb } from '@/db/schema';
import { rekeyRecords, type SpaceRecords } from '@/domain/copy';
import { META_KEYS, stripMeta, type SpaceId, type Stored } from '@/domain/spaces';
import { SCHEMA_VERSION, type ID, type Matchup } from '@/domain/types';
import { INSTALL_ENABLED } from '@/config/features';
import { t } from '@/i18n/vi';
import { storeServerRecord } from './applyPull';
import {
  TABLE_OF_KIND,
  WRITE_ORDER,
  displayName,
  lowerCursor,
  outboxRow,
  personalSpaceId,
  refsOfRecord,
  sameData,
  sameRow,
  tableOf,
  writeTx,
  type AnyRecord,
  type AnyTable,
  type DataKind,
  type Notices,
  type SyncDb,
} from './local';
import { copyToPersonal, loadSpace, putAll, withRecord } from './ownCopy';

type Rejected = PushResponse['rejected'][number];

export interface ConflictContext {
  newId: () => ID;
  now: number;
  notices: Notices;
  userId: string;
  /** Records whose put the server accepted earlier in this run. */
  acceptedPuts: ReadonlySet<ID>;
}

interface Case {
  db: SyncDb;
  tx: Transaction;
  r: Rejected;
  /** The outbox row as it was sent. */
  sent: OutboxEntry;
  /** The outbox row now (it may have changed or gone during the push). */
  row: OutboxEntry | undefined;
  kind: DataKind;
  table: AnyTable;
  /** The local record now, if it still exists in the sent space. */
  rec: Stored<AnyRecord> | undefined;
  ctx: ConflictContext;
}

/** Resolve every rejection of one push response, in response order. `sent` maps record id → sent outbox row. */
export async function resolveRejections(
  rejected: Rejected[],
  sent: ReadonlyMap<ID, OutboxEntry>,
  ctx: ConflictContext,
): Promise<void> {
  for (const r of rejected) {
    const row = sent.get(r.id);
    if (row) await resolveOne(r, row, ctx);
  }
}

async function resolveOne(r: Rejected, sent: OutboxEntry, ctx: ConflictContext): Promise<void> {
  await writeTx(getDb(), async (db, tx) => {
    const row = await outboxRow(db, r.id);
    if (sent.kind === 'settings') return settingsRejected(db, r, sent, row, ctx);
    const table = tableOf(db, sent.kind);
    const rec = inSpace(await table.get(r.id), sent.spaceId);
    const c: Case = { db, tx, r, sent, row, kind: sent.kind, table, rec, ctx };
    switch (r.reason) {
      case 'stale':
      case 'deleted':
        return keepAsConflictCopy(c);
      case 'id-taken':
        return rekeyTaken(c);
      case 'forbidden':
        return sent.baseVersion === null ? markError(c) : ownCopy(c);
      case 'missing-ref':
        return (await waitsForRefs(c)) ? undefined : markError(c);
      default:
        return markError(c);
    }
  });
}

async function dropRow(c: Pick<Case, 'db' | 'row'>): Promise<void> {
  if (c.row?.seq !== undefined) await c.db.outbox.delete(c.row.seq);
}

/** Name of a record that is gone locally: from the server copy if it came along, else after the pull. */
function noticeRefused(c: Case): void {
  const name = (c.r.current?.data as { name?: unknown } | null | undefined)?.name;
  if (typeof name === 'string' && name !== '') c.ctx.notices.add('rejected', name);
  else c.ctx.notices.addRecord('rejected', c.kind, c.r.id);
}

/** `current` is live, readable, and holds exactly the local record's data. */
function landedAlready(rec: Stored<AnyRecord>, cur: ServerRecord | undefined): cur is ServerRecord {
  if (!cur || cur.deleted || cur.schemaVersion > SCHEMA_VERSION) return false;
  if (!cur.data || typeof cur.data !== 'object') return false;
  const server: Record<string, unknown> = { ...(cur.data as Record<string, unknown>) };
  for (const k of META_KEYS) delete server[k];
  return sameData(stripMeta(rec), server);
}

/** Stale or deleted: save the local version as a new record, let the server copy take the original id. */
async function keepAsConflictCopy(c: Case): Promise<void> {
  const { db, rec, ctx } = c;
  const cur = c.r.current;
  if (rec && landedAlready(rec, cur)) {
    // our own earlier push (response lost, or another tab): accepted, not a conflict
    await c.table.put({ ...rec, version: cur.version });
    if (sameRow(c.row, c.sent)) await dropRow(c);
    else if (c.row?.seq !== undefined) await db.outbox.update(c.row.seq, { baseVersion: cur.version });
    return;
  }
  if (rec) {
    const name = (await displayName(db, c.kind, rec)) + t.sync.conflictSuffix;
    const copy = { ...stripMeta(rec), id: ctx.newId(), name, createdAt: ctx.now, updatedAt: ctx.now };
    await putRecords(c.tx, c.table, [copy as AnyRecord], c.sent.spaceId);
    ctx.notices.add('conflict-copy', name);
  }
  await dropRow(c);
  if (cur && cur.schemaVersion > SCHEMA_VERSION)
    await lowerCursor(db, ctx.userId, c.sent.spaceId, cur.version);
  else if (cur) await storeServerRecord(db, cur);
  else if (rec) await c.table.delete(c.r.id); // the server holds no row: the copy keeps the work
}

/**
 * A missing-ref that is only an ordering problem: a record it references was accepted earlier in this run, or is
 * a local record still queued for a put (and not itself stuck with `syncError`). The row stays as it is, so the
 * next batch or run sends it again after its target.
 */
async function waitsForRefs(c: Case): Promise<boolean> {
  if (!c.rec || !sameRow(c.row, c.sent)) return false;
  for (const id of refsOfRecord(c.kind, c.rec as AnyRecord)) {
    if (c.ctx.acceptedPuts.has(id)) return true;
    const row = await outboxRow(c.db, id);
    if (!row || row.op !== 'put' || row.kind === 'settings' || row.spaceId !== c.sent.spaceId) continue;
    const target = inSpace(await tableOf(c.db, row.kind).get(id), row.spaceId);
    if (target && target.syncError === undefined) return true;
  }
  return false;
}

/** Invalid, missing-ref, not-member, forbidden new record: keep it with `syncError`; later pushes skip it. */
async function markError(c: Case): Promise<void> {
  // changed (or gone) while the push was in flight: that change is a new attempt, the next batch sends it
  if (!sameRow(c.row, c.sent)) return;
  // not-member: the space is gone, the pull removes it with its own notice.
  // Hidden matchup/install whose play was deleted (D-81): the user cannot see or fix it, so no notice. It keeps
  // its local data and `syncError`, which stops later pushes until it is edited.
  const hiddenDangling =
    !INSTALL_ENABLED && c.r.reason === 'missing-ref' && (c.kind === 'matchup' || c.kind === 'install');
  const quiet = c.r.reason === 'not-member' || hiddenDangling;
  if (!c.rec) {
    // a refused delete: the record stays on the server and comes back on pull
    await dropRow(c);
    if (c.sent.baseVersion !== null)
      await lowerCursor(c.db, c.ctx.userId, c.sent.spaceId, c.sent.baseVersion);
    if (!quiet) noticeRefused(c);
    return;
  }
  await c.table.put({ ...c.rec, syncError: c.r.reason });
  if (!quiet) c.ctx.notices.add('rejected', await displayName(c.db, c.kind, c.rec));
}

/** Forbidden edit of an existing record: copy it into the personal space, pull the team copy back. */
async function ownCopy(c: Case): Promise<void> {
  const { db, rec, sent, ctx } = c;
  const base = sent.baseVersion as number;
  if (!rec) {
    await dropRow(c);
    await lowerCursor(db, ctx.userId, sent.spaceId, base);
    noticeRefused(c);
    return;
  }
  const personal = await personalSpaceId(db, ctx.userId);
  if (!personal || personal === sent.spaceId) return markError(c);
  const name = await copyToPersonal(c.tx, db, c.kind, rec, personal, ctx);
  await dropRow(c);
  await lowerCursor(db, ctx.userId, sent.spaceId, base);
  ctx.notices.add('own-copy', name);
}

/** Local records of `space` that reference `id`. */
function referrersOf(space: SpaceRecords, id: ID): SpaceRecords {
  const refs = (m: Matchup) =>
    [m.offensePlayId, m.defensePlayId, m.offenseLineupId, m.defenseLineupId].includes(id);
  return {
    plays: [],
    athletes: [],
    lineups: space.lineups.filter((l) => l.slots.some((s) => s.athleteId === id)),
    matchups: space.matchups.filter(refs),
    installs: space.installs.filter((i) => i.items.some((it) => it.matchupId === id)),
  };
}

/** id-taken: give the record a new id, rewrite its local referrers, queue them again (record first). */
async function rekeyTaken(c: Case): Promise<void> {
  const { db, rec, sent, ctx } = c;
  if (!rec) {
    // a delete of an id held by another space: nothing of ours is on the server
    await dropRow(c);
    return;
  }
  const referrers = referrersOf(await loadSpace(db, sent.spaceId), rec.id);
  const input = withRecord(referrers, TABLE_OF_KIND[c.kind], rec);
  const { recs, idMap } = rekeyRecords(input, ctx.newId, (id) => id !== rec.id);
  const oldIds = WRITE_ORDER.flatMap((name) => (input[name] as AnyRecord[]).map((x) => x.id));
  // fresh outbox rows in dependency order, so the referrers go out after the record they point at
  await db.outbox.where('recordId').anyOf(oldIds).delete();
  await c.table.delete(rec.id);
  await putAll(c.tx, db, recs, sent.spaceId);
  if (c.kind === 'play') await remapWristband(db, sent.spaceId, rec.id, idMap[rec.id] as ID);
}

/** Device wristband picks of the space that held the old play id. */
async function remapWristband(db: SyncDb, spaceId: SpaceId, from: ID, to: ID): Promise<void> {
  const app = await db.settings.get('app');
  const picks = app?.ui.wristbandBySpace?.[spaceId];
  if (!app || !picks || !picks.playIds.includes(from)) return;
  const playIds = picks.playIds.map((id) => (id === from ? to : id));
  const wristbandBySpace = { ...app.ui.wristbandBySpace, [spaceId]: { ...picks, playIds } };
  await db.settings.put({ ...app, ui: { ...app.ui, wristbandBySpace } });
}

/** Settings have no name or list: keep the server copy (from `current` or the next pull), notify. */
async function settingsRejected(
  db: SyncDb,
  r: Rejected,
  sent: OutboxEntry,
  row: OutboxEntry | undefined,
  ctx: ConflictContext,
): Promise<void> {
  await dropRow({ db, row });
  const cur = r.current;
  if (cur && !cur.deleted && cur.schemaVersion <= SCHEMA_VERSION) await storeServerRecord(db, cur);
  else if (cur) await lowerCursor(db, ctx.userId, sent.spaceId, cur.version);
  else if (sent.baseVersion !== null) await lowerCursor(db, ctx.userId, sent.spaceId, sent.baseVersion);
  ctx.notices.add('rejected', t.sync.settingsName);
}
