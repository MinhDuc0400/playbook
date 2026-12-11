/**
 * Push rejections (FR-SYNC-06, spec "Conflicts never lose work"). Each rejection is resolved in its own
 * transaction against the current local state, so an edit made while the push was in flight is never lost:
 * - stale / deleted put: the local version is saved as a new "(xung đột)" record (queued as a new put) and the
 *   original id takes the server copy (`current`, a tombstone deletes it); stale delete: dropped, record restored;
 * - forbidden edit of an existing record: copied with its closure into the personal space as "(bản của tôi)",
 *   the team copy is pulled back; no personal space: kept with `syncError`;
 * - forbidden new record, invalid, missing-ref, not-member: kept with `syncError`, skipped by later pushes;
 * - id-taken: the record and its local referrers are re-keyed and queued again;
 * - settings: never copied; the server copy is kept and a `rejected` notice names "Cài đặt sân".
 * Server data is written directly (never queued); local copies go through the repo helpers (queued).
 */
import type { Transaction } from 'dexie';
import type { PushResponse } from '@/api/contract';
import type { OutboxEntry } from '@/db/outbox';
import { inSpace, listInSpace, putRecords } from '@/db/repos/base';
import { getDb, type FlagDB } from '@/db/schema';
import { planCopy, rekeyRecords, type SpaceRecords } from '@/domain/copy';
import { stripMeta, type SpaceId, type SpaceTableName, type Stored } from '@/domain/spaces';
import { SCHEMA_VERSION, type ID, type Lineup, type Matchup } from '@/domain/types';
import { t } from '@/i18n/vi';
import { storeServerRecord } from './applyPull';
import {
  TABLE_OF_KIND,
  WRITE_ORDER,
  displayName,
  lowerCursor,
  outboxRow,
  personalSpaceId,
  sameRow,
  syncTables,
  tableOf,
  type AnyRecord,
  type AnyTable,
  type DataKind,
  type Notices,
} from './local';

type Rejected = PushResponse['rejected'][number];

export interface ConflictContext {
  newId: () => ID;
  now: number;
  notices: Notices;
  userId: string | undefined;
}

interface Case {
  db: FlagDB;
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
  const db = getDb();
  await db.transaction('rw', syncTables(db), async (tx) => {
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
      default:
        return markError(c);
    }
  });
}

async function dropRow(c: Pick<Case, 'db' | 'row'>): Promise<void> {
  if (c.row?.seq !== undefined) await c.db.outbox.delete(c.row.seq);
}

/** Put records into `spaceId` through the repo helpers (queued as puts), dependency order first. */
async function putAll(tx: Transaction, db: FlagDB, recs: SpaceRecords, spaceId: SpaceId): Promise<void> {
  for (const name of WRITE_ORDER) {
    const rows = recs[name] as AnyRecord[];
    if (rows.length > 0) await putRecords(tx, db[name] as unknown as AnyTable, rows, spaceId);
  }
}

function emptyRecords(): SpaceRecords {
  return { plays: [], matchups: [], installs: [], lineups: [], athletes: [] };
}

function withRecord(recs: SpaceRecords, table: SpaceTableName, rec: AnyRecord): SpaceRecords {
  (recs[table] as AnyRecord[]).push(rec);
  return recs;
}

async function loadSpace(db: FlagDB, spaceId: SpaceId): Promise<SpaceRecords> {
  return {
    plays: await listInSpace(db.plays, spaceId),
    matchups: await listInSpace(db.matchups, spaceId),
    installs: await listInSpace(db.installs, spaceId),
    lineups: await listInSpace(db.lineups, spaceId),
    athletes: await listInSpace(db.athletes, spaceId),
  };
}

/** Stale or deleted: save the local version as a new record, let the server copy take the original id. */
async function keepAsConflictCopy(c: Case): Promise<void> {
  const { db, rec, ctx } = c;
  if (rec) {
    const name = (await displayName(db, c.kind, rec)) + t.sync.conflictSuffix;
    const copy = { ...stripMeta(rec), id: ctx.newId(), name, createdAt: ctx.now, updatedAt: ctx.now };
    await putRecords(c.tx, c.table, [copy as AnyRecord], c.sent.spaceId);
    ctx.notices.add('conflict-copy', name);
  }
  await dropRow(c);
  const cur = c.r.current;
  if (cur && cur.schemaVersion > SCHEMA_VERSION) await lowerCursor(db, c.sent.spaceId, cur.version);
  else if (cur) await storeServerRecord(db, cur);
  else if (rec) await c.table.delete(c.r.id); // the server holds no row: the copy keeps the work
}

/** Invalid, missing-ref, not-member, forbidden new record: keep it with `syncError`; later pushes skip it. */
async function markError(c: Case): Promise<void> {
  // changed (or gone) while the push was in flight: that change is a new attempt, the next batch sends it
  if (!sameRow(c.row, c.sent)) return;
  const quiet = c.r.reason === 'not-member'; // the space is gone: the pull removes it with its own notice
  if (!c.rec) {
    // a refused delete: the record stays on the server and comes back on pull
    await dropRow(c);
    if (c.sent.baseVersion !== null) await lowerCursor(c.db, c.sent.spaceId, c.sent.baseVersion);
    if (!quiet) c.ctx.notices.add('rejected', c.r.id);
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
    await lowerCursor(db, sent.spaceId, base);
    ctx.notices.add('rejected', c.r.id);
    return;
  }
  const personal = await personalSpaceId(db);
  if (!personal || personal === sent.spaceId) return markError(c);

  const { recs, root } = await planOwnCopy(c, rec, personal);
  const name = (await displayName(db, c.kind, rec)) + t.sync.ownCopySuffix;
  (root as { name?: string }).name = name;
  await putAll(c.tx, db, recs, personal);
  await dropRow(c);
  await lowerCursor(db, sent.spaceId, base);
  ctx.notices.add('own-copy', name);
}

/** New records for the personal space: the record and its closure, new ids, `originId` = source id. */
async function planOwnCopy(
  c: Case,
  rec: Stored<AnyRecord>,
  personal: SpaceId,
): Promise<{ recs: SpaceRecords; root: AnyRecord }> {
  const { db, kind, ctx } = c;
  const src = await loadSpace(db, c.sent.spaceId);
  const tableName = TABLE_OF_KIND[kind];
  if (kind === 'play' || kind === 'matchup' || kind === 'install') {
    const plan = planCopy({
      root: { kind, id: rec.id },
      src,
      target: await loadSpace(db, personal),
      targetSpaceId: personal,
      userId: ctx.userId,
      mode: 'new',
      canWrite: () => true,
      newId: ctx.newId,
      now: ctx.now,
    });
    const rows = plan.create[tableName] as Stored<AnyRecord>[];
    const root = rows.find((x) => x.originId === rec.id) as AnyRecord;
    return { recs: plan.create, root };
  }
  // athlete, or lineup with its athletes: no origin matching here, every record is new
  const closure = withRecord(emptyRecords(), tableName, rec);
  if (kind === 'lineup') {
    const ids = new Set((rec as Stored<Lineup>).slots.map((s) => s.athleteId));
    closure.athletes = src.athletes.filter((a) => ids.has(a.id));
  }
  const { recs, idMap } = rekeyRecords(closure, ctx.newId, () => false);
  const sourceOf = new Map(Object.entries(idMap).map(([from, to]) => [to, from]));
  for (const name of WRITE_ORDER) {
    for (const r of recs[name] as Stored<AnyRecord>[]) {
      r.originId = sourceOf.get(r.id);
      r.spaceId = personal;
      if (ctx.userId === undefined) delete r.createdBy;
      else r.createdBy = ctx.userId;
      r.createdAt = ctx.now;
      r.updatedAt = ctx.now;
      delete r.version;
      delete r.syncError;
    }
  }
  const root = (recs[tableName] as AnyRecord[]).find((x) => x.id === idMap[rec.id]) as AnyRecord;
  return { recs, root };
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
async function remapWristband(db: FlagDB, spaceId: SpaceId, from: ID, to: ID): Promise<void> {
  const app = await db.settings.get('app');
  const picks = app?.ui.wristbandBySpace?.[spaceId];
  if (!app || !picks || !picks.playIds.includes(from)) return;
  const playIds = picks.playIds.map((id) => (id === from ? to : id));
  const wristbandBySpace = { ...app.ui.wristbandBySpace, [spaceId]: { ...picks, playIds } };
  await db.settings.put({ ...app, ui: { ...app.ui, wristbandBySpace } });
}

/** Settings have no name or list: keep the server copy (from `current` or the next pull), notify. */
async function settingsRejected(
  db: FlagDB,
  r: Rejected,
  sent: OutboxEntry,
  row: OutboxEntry | undefined,
  ctx: ConflictContext,
): Promise<void> {
  await dropRow({ db, row });
  const cur = r.current;
  if (cur && !cur.deleted && cur.schemaVersion <= SCHEMA_VERSION) await storeServerRecord(db, cur);
  else if (cur) await lowerCursor(db, sent.spaceId, cur.version);
  else if (sent.baseVersion !== null) await lowerCursor(db, sent.spaceId, sent.baseVersion);
  ctx.notices.add('rejected', t.sync.settingsName);
}
