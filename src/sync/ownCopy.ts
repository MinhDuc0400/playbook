/**
 * Copying a record with its closure into the user's personal space as "(bản của tôi)" (FR-SYNC-06): used for a
 * refused edit of a team record and for pending work of a space that is being removed. Writes go through the
 * repo helpers, so every copy is queued as a new put.
 */
import type { Transaction } from 'dexie';
import { listInSpace, putRecords } from '@/db/repos/base';
import { planCopy, rekeyRecords, type SpaceRecords } from '@/domain/copy';
import type { SpaceId, SpaceTableName, Stored } from '@/domain/spaces';
import type { ID, Lineup } from '@/domain/types';
import { t } from '@/i18n/vi';
import {
  TABLE_OF_KIND,
  WRITE_ORDER,
  displayName,
  type AnyRecord,
  type AnyTable,
  type DataKind,
  type SyncDb,
} from './local';

export interface CopyContext {
  userId: string;
  newId: () => ID;
  now: number;
}

export function emptyRecords(): SpaceRecords {
  return { plays: [], matchups: [], installs: [], lineups: [], athletes: [] };
}

export function withRecord(recs: SpaceRecords, table: SpaceTableName, rec: AnyRecord): SpaceRecords {
  (recs[table] as AnyRecord[]).push(rec);
  return recs;
}

export async function loadSpace(db: SyncDb, spaceId: SpaceId): Promise<SpaceRecords> {
  return {
    plays: await listInSpace(db.plays, spaceId),
    matchups: await listInSpace(db.matchups, spaceId),
    installs: await listInSpace(db.installs, spaceId),
    lineups: await listInSpace(db.lineups, spaceId),
    athletes: await listInSpace(db.athletes, spaceId),
  };
}

/** Put records into `spaceId` through the repo helpers (queued as puts), dependency order first. */
export async function putAll(
  tx: Transaction,
  db: SyncDb,
  recs: SpaceRecords,
  spaceId: SpaceId,
): Promise<void> {
  for (const name of WRITE_ORDER) {
    const rows = recs[name] as AnyRecord[];
    if (rows.length > 0) await putRecords(tx, db[name] as unknown as AnyTable, rows, spaceId);
  }
}

/**
 * Copy `rec` (a record of another space) and what it needs into `personal`. The root is named
 * `<display name> (bản của tôi)`; returns that name. Run inside a transaction over the sync tables.
 */
export async function copyToPersonal(
  tx: Transaction,
  db: SyncDb,
  kind: DataKind,
  rec: Stored<AnyRecord>,
  personal: SpaceId,
  ctx: CopyContext,
): Promise<string> {
  const { recs, root } = await planOwnCopy(db, kind, rec, personal, ctx);
  const name = (await displayName(db, kind, rec)) + t.sync.ownCopySuffix;
  (root as { name?: string }).name = name;
  await putAll(tx, db, recs, personal);
  return name;
}

/** New records for the personal space: the record and its closure, new ids, `originId` = source id. */
async function planOwnCopy(
  db: SyncDb,
  kind: DataKind,
  rec: Stored<AnyRecord>,
  personal: SpaceId,
  ctx: CopyContext,
): Promise<{ recs: SpaceRecords; root: AnyRecord }> {
  const src = await loadSpace(db, rec.spaceId);
  const tableName = TABLE_OF_KIND[kind];
  if (kind === 'play' || kind === 'matchup' || kind === 'install') {
    // target loaded now, so a dependency copied by an earlier call in the same transaction is reused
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
      r.createdBy = ctx.userId;
      r.createdAt = ctx.now;
      r.updatedAt = ctx.now;
      delete r.version;
      delete r.syncError;
    }
  }
  const root = (recs[tableName] as AnyRecord[]).find((x) => x.id === idMap[rec.id]) as AnyRecord;
  return { recs, root };
}
