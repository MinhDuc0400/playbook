/**
 * First sign-in on a device (FR-ACC-02, FR-SYNC-02; spec "First sign-in on a device (migration)"): the `local`
 * playbook moves into the account once per user and device, and synced data another account left on the device
 * is cleared. Network calls (the engine) never run inside a Dexie transaction; each multi-table change is one
 * transaction with its tables bound to it.
 */
import type { Table, Transaction } from 'dexie';
import { nanoid } from 'nanoid';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { getActiveSpaceId, isSyncedSpace, setActiveSpaceId } from '@/db/activeSpace';
import { putRecords } from '@/db/repos/base';
import { SPACE_SETTING_KEYS } from '@/db/repos/settings';
import { queueChange } from '@/db/outbox';
import { isUnchangedSample } from '@/db/seed/seed';
import { getDb, type SpaceSettingsRow } from '@/db/schema';
import { collectClosure, rekeyRecords, type SpaceRecords } from '@/domain/copy';
import type { SpaceId, SpaceTableName, Stored } from '@/domain/spaces';
import type { ID } from '@/domain/types';
import type { ApiClient } from './apiClient';
import {
  WRITE_ORDER,
  deleteSpaces,
  personalSpaceId as storedPersonalSpaceId,
  readSnapshot,
  settingsRecordId,
  userSpaceIds,
  writeTx,
  type AnyRecord,
  type SyncDb,
} from './local';
import { syncOnce, withSyncLock } from './syncOnce';

export type MigrationResult = 'moved' | 'needs-choice' | 'merged' | 'dropped' | 'nothing';

/** The engine could not pull the personal space (offline, signed out, server error): nothing was changed. */
export class MigrationSyncError extends Error {
  constructor(readonly reason: string) {
    super(`first sign-in migration needs a sync: ${reason}`);
    this.name = 'MigrationSyncError';
  }
}

function migratedKey(userId: string): string {
  return `migrated:${userId}`;
}

export async function isMigrated(userId: string): Promise<boolean> {
  return (await getDb().syncMeta.get(migratedKey(userId))) !== undefined;
}

async function markMigrated(db: SyncDb, userId: string, result: MigrationResult): Promise<void> {
  await db.syncMeta.put({ key: migratedKey(userId), value: { at: Date.now(), result } });
}

async function readSpace(db: SyncDb, spaceId: SpaceId): Promise<SpaceRecords> {
  const get = <T extends SpaceTableName>(t: T) => db[t].where('spaceId').equals(spaceId).toArray();
  return {
    plays: await get('plays'),
    matchups: await get('matchups'),
    installs: await get('installs'),
    lineups: await get('lineups'),
    athletes: await get('athletes'),
  } as SpaceRecords;
}

async function countSpace(db: SyncDb, spaceId: SpaceId): Promise<number> {
  let n = 0;
  for (const t of WRITE_ORDER) n += await db[t].where('spaceId').equals(spaceId).count();
  return n;
}

function filterRecords(recs: SpaceRecords, keep: (id: ID) => boolean): SpaceRecords {
  return {
    plays: recs.plays.filter((r) => keep(r.id)),
    matchups: recs.matchups.filter((r) => keep(r.id)),
    installs: recs.installs.filter((r) => keep(r.id)),
    lineups: recs.lineups.filter((r) => keep(r.id)),
    athletes: recs.athletes.filter((r) => keep(r.id)),
  };
}

function allRecords(recs: SpaceRecords): { id: ID }[] {
  return WRITE_ORDER.flatMap((t) => recs[t] as { id: ID }[]);
}

/** `ids` and every record of `recs` they reference, transitively (install → matchups → plays, lineups → athletes). */
function withReferences(recs: SpaceRecords, ids: ReadonlySet<ID>): Set<ID> {
  const out = new Set(ids);
  const add = (c: SpaceRecords): void => allRecords(c).forEach((r) => out.add(r.id));
  for (const i of recs.installs) if (ids.has(i.id)) add(collectClosure({ kind: 'install', id: i.id }, recs));
  for (const m of recs.matchups) if (ids.has(m.id)) add(collectClosure({ kind: 'matchup', id: m.id }, recs));
  for (const l of recs.lineups) {
    if (!ids.has(l.id)) continue;
    for (const s of l.slots) if (s.athleteId !== undefined) out.add(s.athleteId);
  }
  return out;
}

/** Write `recs` into a synced space through putRecords: each record is stamped and queued as a new record. */
async function putIntoSpace(
  tx: Transaction,
  db: SyncDb,
  recs: SpaceRecords,
  spaceId: SpaceId,
  userId: string,
): Promise<void> {
  for (const t of WRITE_ORDER) {
    const table = db[t] as unknown as Table<Stored<AnyRecord>, ID>;
    const rows = (recs[t] as Stored<AnyRecord>[]).map((r) => ({ ...r, spaceId, createdBy: userId }));
    await putRecords(tx, table, rows, spaceId);
  }
}

/**
 * Local wristband picks into the personal space's entry, through `map` (old play id → id in the personal space);
 * ids not in the map are dropped. With `keepExisting`, an entry the personal space already has stays as it is.
 */
async function movePicks(
  db: SyncDb,
  personal: SpaceId,
  map: ReadonlyMap<ID, ID>,
  keepExisting: boolean,
): Promise<void> {
  const app = await db.settings.get('app');
  if (!app) return;
  const from = app.ui.wristbandBySpace?.[LOCAL_SPACE_ID] ?? app.ui.wristband;
  if (!from) return;
  if (keepExisting && app.ui.wristbandBySpace?.[personal]) return;
  const playIds = from.playIds.flatMap((id) => {
    const to = map.get(id);
    return to === undefined ? [] : [to];
  });
  const wristbandBySpace = { ...app.ui.wristbandBySpace, [personal]: { ...from, playIds } };
  await db.settings.put({ ...app, ui: { ...app.ui, wristbandBySpace } });
}

/** Old play id → new play id (rekeyRecords keeps the order of each table). */
function playMap(before: SpaceRecords, after: SpaceRecords): Map<ID, ID> {
  return new Map(before.plays.map((p, i) => [p.id, after.plays[i]!.id]));
}

/**
 * Empty account: every local record moves (samples included); ids that are not portable get new ones, references
 * rewritten. The local space settings are copied (queued as `settings:<personal>`); wristband picks follow.
 */
async function moveAll(tx: Transaction, db: SyncDb, personal: SpaceId, userId: string): Promise<void> {
  const recs = await readSpace(db, LOCAL_SPACE_ID);
  const { recs: out } = rekeyRecords(recs, () => nanoid());
  // kept (portable) ids change space: the local rows go first, so putRecords sees new records
  for (const t of WRITE_ORDER) await db[t].bulkDelete(recs[t].map((r) => r.id));
  await putIntoSpace(tx, db, out, personal, userId);
  await movePicks(db, personal, playMap(recs, out), false);
  await copySettings(tx, db, personal);
}

/**
 * The local space settings become the personal space's, queued as `settings:<personal>` like a settingsRepo
 * update (base: the pulled version, if any). Written here with the transaction's bound tables: writeSettings
 * reaches the tables through getDb(), which lost this transaction ("Transaction has already completed").
 */
async function copySettings(tx: Transaction, db: SyncDb, personal: SpaceId): Promise<void> {
  const local = await db.spaceSettings.get(LOCAL_SPACE_ID);
  if (!local) return;
  const row: SpaceSettingsRow = { spaceId: personal };
  for (const k of SPACE_SETTING_KEYS) if (local[k] !== undefined) Object.assign(row, { [k]: local[k] });
  if (Object.keys(row).length === 1) return;
  const prev = await db.spaceSettings.get(personal);
  if (prev?.version !== undefined) row.version = prev.version;
  await db.spaceSettings.put(row);
  await queueChange(tx, {
    recordId: settingsRecordId(personal),
    kind: 'settings',
    spaceId: personal,
    op: 'put',
    baseVersion: prev?.version ?? null,
  });
}

/**
 * Account with data: unchanged samples are skipped, except those a moved record needs (copied too, so its
 * references stay valid). Everything moved gets a new id. Unchanged samples, and whatever they reference, stay in
 * `local`; the other moved records leave it. The account's settings and existing wristband picks are kept.
 */
async function mergeInto(tx: Transaction, db: SyncDb, personal: SpaceId, userId: string): Promise<void> {
  const recs = await readSpace(db, LOCAL_SPACE_ID);
  const all = allRecords(recs);
  const samples = new Set(all.filter((r) => isUnchangedSample(r)).map((r) => r.id));
  const movers = new Set(all.filter((r) => !samples.has(r.id)).map((r) => r.id));
  const moving = withReferences(recs, movers);
  const keepLocal = withReferences(recs, samples);
  const subset = filterRecords(recs, (id) => moving.has(id));
  const { recs: out } = rekeyRecords(
    subset,
    () => nanoid(),
    () => false,
  );
  for (const t of WRITE_ORDER) {
    await db[t].bulkDelete(subset[t].map((r) => r.id).filter((id) => !keepLocal.has(id)));
  }
  await putIntoSpace(tx, db, out, personal, userId);
  await movePicks(db, personal, playMap(subset, out), true);
}

/**
 * Move the `local` playbook into the personal space (once per user and device; completion is `migrated:<userId>`).
 * - `local` empty → `nothing`; `drop` → `dropped` (account and `local` untouched);
 * - otherwise the personal space is pulled first (throws MigrationSyncError if that fails, changing nothing);
 *   empty → `moved`; has data and no choice → `needs-choice` (nothing changes); `merge` → `merged`.
 * After every result but `needs-choice` the active space is the personal space and a sync pushes the moved
 * records (a failed push stays queued for the scheduler). Called again once done, it returns `nothing`.
 */
export async function migrateLocalToPersonal(a: {
  api: ApiClient;
  personalSpaceId: SpaceId;
  choice?: 'merge' | 'drop';
}): Promise<MigrationResult> {
  const db = getDb();
  const personal = a.personalSpaceId;
  return withSyncLock(async () => {
    const snap = await readSnapshot(db);
    if (!snap) throw new MigrationSyncError('signed-out');
    const userId = snap.user.id;
    if (await isMigrated(userId)) return 'nothing';

    if ((await countSpace(db, LOCAL_SPACE_ID)) === 0 || a.choice === 'drop') {
      const result: MigrationResult = a.choice === 'drop' ? 'dropped' : 'nothing';
      await markMigrated(db, userId, result);
      setActiveSpaceId(personal);
      return result;
    }

    const pulled = await syncOnce(a.api);
    if (!pulled.ok) throw new MigrationSyncError(pulled.reason);

    const result = await writeTx(db, async (tdb, tx): Promise<MigrationResult> => {
      if ((await countSpace(tdb, personal)) > 0) {
        if (a.choice !== 'merge') return 'needs-choice';
        await mergeInto(tx, tdb, personal, userId);
        await markMigrated(tdb, userId, 'merged');
        return 'merged';
      }
      await moveAll(tx, tdb, personal, userId);
      await markMigrated(tdb, userId, 'moved');
      return 'moved';
    });
    if (result === 'needs-choice') return result;
    setActiveSpaceId(personal);
    await syncOnce(a.api);
    return result;
  });
}

/**
 * Synced data of other accounts on this device (spaces this session does not know: not in the snapshot, not in
 * this user's cursors). A space with outbox rows is kept untouched (the engine never syncs it, the UI never lists
 * it); the others are deleted. Another account's cursors lose the deleted spaces; an account left with none is
 * forgotten (cursors and migration flag), so it migrates again on its next sign-in here.
 */
export async function forgetOtherAccounts(userId: string): Promise<void> {
  const db = getDb();
  await writeTx(db, async (tdb) => {
    const snap = await readSnapshot(tdb);
    if (snap?.user.id !== userId) return;
    const mine = await userSpaceIds(tdb, userId);
    const seen = new Set<SpaceId>((await tdb.spaces.toArray()).map((s) => s.id));
    for (const t of WRITE_ORDER) {
      for (const k of await tdb[t].orderBy('spaceId').uniqueKeys()) seen.add(String(k));
    }
    for (const k of await tdb.spaceSettings.toCollection().primaryKeys()) seen.add(k);
    const others = (await tdb.syncMeta.toArray()).filter(
      (r) => r.key.startsWith('cursors:') && r.key !== `cursors:${userId}`,
    );
    for (const r of others) for (const id of Object.keys((r.value ?? {}) as object)) seen.add(id);

    const gone: SpaceId[] = [];
    for (const id of seen) {
      if (!isSyncedSpace(id) || mine.has(id)) continue;
      if ((await tdb.outbox.where('spaceId').equals(id).count()) > 0) continue;
      gone.push(id);
    }
    await deleteSpaces(tdb, gone);
    for (const r of others) {
      const rest = Object.fromEntries(
        Object.entries((r.value ?? {}) as Record<SpaceId, number>).filter(([id]) => !gone.includes(id)),
      );
      if (Object.keys(rest).length > 0) {
        await tdb.syncMeta.put({ key: r.key, value: rest });
        continue;
      }
      await tdb.syncMeta.delete(r.key);
      await tdb.syncMeta.delete(migratedKey(r.key.slice('cursors:'.length)));
    }
  });
}

/**
 * What App runs when the session is signed in (online): clear other accounts' leftovers, then migrate if this user
 * has not on this device; if it already has, an active `local` space switches to the personal space. Returns null
 * when signed out or no personal space is known yet.
 */
export async function afterSignIn(
  api: ApiClient,
): Promise<{ personalSpaceId: SpaceId; result: MigrationResult | 'already' } | null> {
  const db = getDb();
  const snap = await readSnapshot(db);
  if (!snap) return null;
  const userId = snap.user.id;
  await withSyncLock(() => forgetOtherAccounts(userId));
  const personal =
    snap.spaces.find((s) => s.kind === 'personal' && s.ownerId === userId)?.id ??
    (await storedPersonalSpaceId(db, userId));
  if (!personal) return null;
  if (await isMigrated(userId)) {
    // signed in again on a device that already migrated: `local` is never the place to work while signed in
    if (getActiveSpaceId() === LOCAL_SPACE_ID) setActiveSpaceId(personal);
    return { personalSpaceId: personal, result: 'already' };
  }
  return {
    personalSpaceId: personal,
    result: await migrateLocalToPersonal({ api, personalSpaceId: personal }),
  };
}
