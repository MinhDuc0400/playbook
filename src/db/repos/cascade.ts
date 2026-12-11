/** Cascading deletes (FR-DAT-02), within the active space (FR-SYNC-02; synced spaces queue every write). */
import type { Transaction } from 'dexie';
import type { SpaceId } from '@/domain/spaces';
import type { ID, Install, Matchup } from '@/domain/types';
import { getActiveSpaceId } from '../activeSpace';
import { withDbErrors } from '../errors';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { canWriteWith, LOCAL_WRITE_CONTEXT, readWriteContext } from '../permissions';
import { getDb, type FlagDB } from '../schema';
import { deleteRecord, inSpace, listInSpace, putRecord } from './base';

export interface PlayDeleteImpact {
  matchups: Matchup[];
  /** Installs that lose items, with the ids of the items that would be removed. */
  installs: { install: Install; itemIds: ID[] }[];
}

export class PlayInUseError extends Error {
  /**
   * True when a dependent matchup or install is a record the user may not write (a team member deleting a play
   * that another member's matchup or install uses, FR-TEAM-05): the cascade is refused, only the owner can do it.
   */
  readonly blockedByOthers: boolean;

  constructor(
    public readonly impact: PlayDeleteImpact,
    opts: { blockedByOthers?: boolean } = {},
  ) {
    super(opts.blockedByOthers ? 'play is used by records of other members' : 'play is used by matchups');
    this.name = 'PlayInUseError';
    this.blockedByOthers = opts.blockedByOthers ?? false;
  }
}

/** The record itself may not be changed or deleted by this user (FR-TEAM-05: another member's team record). */
export class ReadOnlyRecordError extends Error {
  constructor(readonly id: ID) {
    super(`record ${id} belongs to another member`);
    this.name = 'ReadOnlyRecordError';
  }
}

/** What a delete of the play would do, and whether this user may do it (FR-DAT-02, FR-TEAM-05). */
export interface PlayDeleteCheck {
  impact: PlayDeleteImpact;
  /** The play itself is writable (false: another member's team play). */
  playWritable: boolean;
  /** Some dependent matchup or install is not writable, so the cascade is refused. */
  blockedByOthers: boolean;
}

/** Must run inside a transaction that includes matchups (and installs when computing install impact). */
async function matchupsUsingPlay(db: FlagDB, playId: ID, spaceId: SpaceId): Promise<Matchup[]> {
  const [asOffense, asDefense] = await Promise.all([
    db.matchups
      .where('offensePlayId')
      .equals(playId)
      .and((m) => m.spaceId === spaceId)
      .toArray(),
    db.matchups
      .where('defensePlayId')
      .equals(playId)
      .and((m) => m.spaceId === spaceId)
      .toArray(),
  ]);
  const byId = new Map<ID, Matchup>();
  for (const m of [...asOffense, ...asDefense]) byId.set(m.id, m);
  return [...byId.values()];
}

async function installImpact(
  db: FlagDB,
  matchupIds: ReadonlySet<ID>,
  spaceId: SpaceId,
): Promise<PlayDeleteImpact['installs']> {
  if (matchupIds.size === 0) return [];
  const out: PlayDeleteImpact['installs'] = [];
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

/** Must run inside a transaction that includes plays, matchups, installs, spaces and syncMeta. */
async function checkInTx(db: FlagDB, playId: ID, spaceId: SpaceId): Promise<PlayDeleteCheck> {
  const play = await db.plays.get(playId);
  const ctx = spaceId === LOCAL_SPACE_ID ? LOCAL_WRITE_CONTEXT : await readWriteContext(spaceId);
  const playWritable = !play || play.spaceId !== spaceId || canWriteWith(ctx, play, 'play');
  const matchups = await matchupsUsingPlay(db, playId, spaceId);
  const installs = await installImpact(db, new Set(matchups.map((m) => m.id)), spaceId);
  const blockedByOthers =
    matchups.some((m) => !canWriteWith(ctx, m, 'matchup')) ||
    installs.some(({ install }) => !canWriteWith(ctx, install, 'install'));
  return { impact: { matchups, installs }, playWritable, blockedByOthers };
}

/** Impact of deleting the play plus the user's rights over it and its dependents (for the delete dialog). */
export async function checkPlayDelete(playId: ID): Promise<PlayDeleteCheck> {
  return withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    return db.transaction('r', [db.plays, db.matchups, db.installs, db.spaces, db.syncMeta], () =>
      checkInTx(db, playId, spaceId),
    );
  });
}

export async function getPlayDeleteImpact(playId: ID): Promise<PlayDeleteImpact> {
  return withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    return db.transaction('r', db.matchups, db.installs, async () => {
      const matchups = await matchupsUsingPlay(db, playId, spaceId);
      const installs = await installImpact(db, new Set(matchups.map((m) => m.id)), spaceId);
      return { matchups, installs };
    });
  });
}

/**
 * Delete a play in one rw transaction over plays/matchups/installs.
 * The play is another member's team record → throws ReadOnlyRecordError, nothing written.
 * A dependent matchup or install is not writable (team member) → throws PlayInUseError with
 * `blockedByOthers: true` whatever `cascade` is, nothing written (FR-TEAM-05).
 * cascade=false and impact non-empty → throws PlayInUseError, nothing written.
 * cascade=true → also deletes dependent matchups and removes their items from installs (orders re-packed 0..n-1).
 */
export async function deletePlay(playId: ID, opts: { cascade: boolean }): Promise<void> {
  const refused = await withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    const scope = [db.plays, db.matchups, db.installs, db.outbox, db.spaces, db.syncMeta];
    return db.transaction('rw', scope, async (tx) => {
      const check = await checkInTx(db, playId, spaceId);
      if (!check.playWritable) return new ReadOnlyRecordError(playId);
      const { matchups } = check.impact;
      if (check.blockedByOthers) return new PlayInUseError(check.impact, { blockedByOthers: true });
      if (matchups.length > 0 && !opts.cascade) return new PlayInUseError(check.impact);
      const ids = new Set(matchups.map((m) => m.id));
      await removeFromInstalls(db, tx, ids, spaceId);
      for (const id of ids) await deleteRecord(tx, db.matchups, id, spaceId);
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
