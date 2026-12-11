/**
 * Sign-out (FR-ACC-02, FR-SYNC-02; spec "First sign-in on a device", last paragraph): push first; with changes
 * still unpushed, ask (`has-unpushed`) unless the user already agreed to drop them; then remove this user's synced
 * data from the device and return to `local`. Other accounts' data and the `local` space are never touched, and
 * the device row keeps `seedVersion`, so nothing is seeded again.
 */
import { getDb } from '@/db/schema';
import { isSyncedSpace } from '@/db/activeSpace';
import type { SpaceId } from '@/domain/spaces';
import type { ApiClient } from './apiClient';
import { deleteSpaces, personalSpaceId, readSnapshot, userSpaceIds, writeTx, type SyncDb } from './local';
import { cancelPendingRefresh, endSession, getSession } from './session';
import { syncOnce, withSyncLock } from './syncOnce';

async function currentUserId(): Promise<string | undefined> {
  const snap = await readSnapshot(getDb());
  if (snap) return snap.user.id;
  const s = getSession();
  return s.status === 'signed-in' ? s.user.id : undefined;
}

/** This user's synced spaces on the device: snapshot spaces, cursor spaces and the personal space. */
async function mySpaces(db: SyncDb, userId: string): Promise<SpaceId[]> {
  const ids = await userSpaceIds(db, userId);
  const personal = await personalSpaceId(db, userId);
  if (personal) ids.add(personal);
  return [...ids].filter(isSyncedSpace);
}

async function countFor(db: SyncDb, userId: string): Promise<number> {
  const spaces = await mySpaces(db, userId);
  return spaces.length === 0 ? 0 : db.outbox.where('spaceId').anyOf(spaces).count();
}

/** Outbox rows of the signed-in user's spaces that a sign-out now would drop (shown in the confirm dialog). */
export async function countUnpushed(): Promise<number> {
  const userId = await currentUserId();
  if (!userId) return 0;
  return countFor(getDb(), userId);
}

export async function signOut(a: {
  api: ApiClient;
  dropUnpushed: boolean;
}): Promise<'done' | 'has-unpushed'> {
  const db = getDb();
  const userId = await currentUserId();
  if (userId) {
    const outcome = await withSyncLock(async () => {
      await syncOnce(a.api);
      if (!a.dropUnpushed && (await countUnpushed()) > 0) return 'has-unpushed' as const;
      cancelPendingRefresh();
      await writeTx(db, async (tdb) => {
        await deleteSpaces(tdb, await mySpaces(tdb, userId));
        await tdb.syncMeta.bulkDelete(['session', `cursors:${userId}`, `migrated:${userId}`]);
      });
      return 'done' as const;
    });
    if (outcome === 'has-unpushed') return outcome;
  }
  await endSession();
  return 'done';
}
