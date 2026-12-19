/** Deletes (FR-DAT-02), within the active space (FR-SYNC-02; synced spaces queue every write). */
import type { Transaction } from 'dexie';
import type { SpaceId } from '@/domain/spaces';
import type { ID, Install } from '@/domain/types';
import { getActiveSpaceId } from '../activeSpace';
import { withDbErrors } from '../errors';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { canWriteWith, LOCAL_WRITE_CONTEXT, readWriteContext } from '../permissions';
import { getDb, type FlagDB } from '../schema';
import { deleteRecord, inSpace, listInSpace, putRecord } from './base';

/** The record itself may not be changed or deleted by this user (FR-TEAM-05: another member's team record). */
export class ReadOnlyRecordError extends Error {
  constructor(readonly id: ID) {
    super(`record ${id} belongs to another member`);
    this.name = 'ReadOnlyRecordError';
  }
}

/** Must run inside a transaction that includes installs. */
async function installImpact(
  db: FlagDB,
  matchupIds: ReadonlySet<ID>,
  spaceId: SpaceId,
): Promise<{ install: Install; itemIds: ID[] }[]> {
  if (matchupIds.size === 0) return [];
  const out: { install: Install; itemIds: ID[] }[] = [];
  const installs = await listInSpace(db.installs, spaceId);
  for (const install of installs) {
    const itemIds = install.items.filter((it) => matchupIds.has(it.matchupId)).map((it) => it.id);
    if (itemIds.length > 0) out.push({ install, itemIds });
  }
  return out;
}

/** Drop install items of the given matchups and re-pack `order` to 0..n-1 (sorted by old order). */
async function removeFromInstalls(
  db: FlagDB,
  tx: Transaction,
  matchupIds: ReadonlySet<ID>,
  spaceId: SpaceId,
): Promise<void> {
  const now = Date.now();
  for (const { install } of await installImpact(db, matchupIds, spaceId)) {
    const kept = install.items
      .filter((it) => !matchupIds.has(it.matchupId))
      .sort((a, b) => a.order - b.order)
      .map((it, i) => ({ ...it, order: i }));
    await putRecord(tx, db.installs, { ...install, items: kept, updatedAt: now }, spaceId);
  }
}

/** Whether this user may delete the play (false: another member's team play, FR-TEAM-05), for the delete dialog. */
export async function checkPlayDelete(playId: ID): Promise<{ playWritable: boolean }> {
  return withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    return db.transaction('r', [db.plays, db.spaces, db.syncMeta], async () => ({
      playWritable: await playWritableInTx(db, playId, spaceId),
    }));
  });
}

/** Must run inside a transaction that includes plays, spaces and syncMeta. */
async function playWritableInTx(db: FlagDB, playId: ID, spaceId: SpaceId): Promise<boolean> {
  const play = await db.plays.get(playId);
  if (!play || play.spaceId !== spaceId) return true;
  const ctx = spaceId === LOCAL_SPACE_ID ? LOCAL_WRITE_CONTEXT : await readWriteContext(spaceId);
  return canWriteWith(ctx, play, 'play');
}

/**
 * Delete only the play (FR-DAT-02). Matchups and installs that reference it are left untouched; they are hidden
 * from the UI and resolve a missing play as `missing-play` (FR-DAT-03).
 * The play is another member's team record → throws ReadOnlyRecordError, nothing written (FR-TEAM-05).
 */
export async function deletePlay(playId: ID): Promise<void> {
  const refused = await withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    const scope = [db.plays, db.outbox, db.spaces, db.syncMeta];
    return db.transaction('rw', scope, async (tx) => {
      if (!(await playWritableInTx(db, playId, spaceId))) return new ReadOnlyRecordError(playId);
      await deleteRecord(tx, db.plays, playId, spaceId);
      return null;
    });
  });
  // thrown outside withDbErrors: a refused delete is a domain outcome, not a storage failure
  if (refused) throw refused;
}

/**
 * Delete a matchup and remove its items from every install (one transaction). In a team, the matchup or an
 * install it sits in being another member's record → throws ReadOnlyRecordError (that record's id), nothing
 * written (FR-TEAM-05).
 */
export async function deleteMatchup(matchupId: ID): Promise<void> {
  const refused = await withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    const scope = [db.matchups, db.installs, db.outbox, db.spaces, db.syncMeta];
    return db.transaction('rw', scope, async (tx) => {
      const matchup = inSpace(await db.matchups.get(matchupId), spaceId);
      if (spaceId !== LOCAL_SPACE_ID && matchup) {
        const ctx = await readWriteContext(spaceId);
        if (!canWriteWith(ctx, matchup, 'matchup')) return new ReadOnlyRecordError(matchupId);
        for (const { install } of await installImpact(db, new Set([matchupId]), spaceId)) {
          if (!canWriteWith(ctx, install, 'install')) return new ReadOnlyRecordError(install.id);
        }
      }
      await removeFromInstalls(db, tx, new Set([matchupId]), spaceId);
      await deleteRecord(tx, db.matchups, matchupId, spaceId);
      return null;
    });
  });
  if (refused) throw refused;
}
