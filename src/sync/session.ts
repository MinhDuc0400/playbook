/** Session state (FR-ACC-01, FR-ACC-03): signed-in user, spaces, and the offline-start snapshot. */
import { createAuthClient } from 'better-auth/client';
import { create } from 'zustand';
import { LOCAL_SPACE_ID, type SessionUser, type SpaceInfo } from '@/api/contract';
import { setActiveSpaceId } from '@/db/activeSpace';
import { getDb } from '@/db/schema';
import { OfflineError, type ApiClient } from './apiClient';

export type SessionState =
  | { status: 'unknown' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: SessionUser; spaces: SpaceInfo[]; offline: boolean };

const SESSION_KEY = 'session';

interface Snapshot {
  user: SessionUser;
  spaces: SpaceInfo[];
}

const useStore = create<{ session: SessionState }>(() => ({ session: { status: 'unknown' } }));

export function useSession(): SessionState {
  return useStore((s) => s.session);
}

export function getSession(): SessionState {
  return useStore.getState().session;
}

function setSession(session: SessionState): SessionState {
  useStore.setState({ session });
  return session;
}

/** Test helper: back to the initial state. */
export function resetSession(): void {
  setSession({ status: 'unknown' });
}

async function readSnapshot(): Promise<Snapshot | null> {
  const row = await getDb().syncMeta.get(SESSION_KEY);
  const v = row?.value as Snapshot | undefined;
  return v && v.user && Array.isArray(v.spaces) ? v : null;
}

/**
 * Asks the server who we are. Never deletes records or outbox rows. Stale `spaces` rows are removed only when
 * the server answered (online and signed in); offline start keeps everything (T-ACC-12).
 */
export async function refreshSession(api: ApiClient): Promise<SessionState> {
  const db = getDb();
  let me;
  try {
    me = await api.me();
  } catch (e) {
    if (!(e instanceof OfflineError)) throw e;
    const snap = await readSnapshot();
    return setSession(
      snap
        ? { status: 'signed-in', user: snap.user, spaces: snap.spaces, offline: true }
        : { status: 'signed-out' },
    );
  }
  if (!me) {
    await db.syncMeta.delete(SESSION_KEY);
    return setSession({ status: 'signed-out' });
  }
  await db.transaction('rw', db.syncMeta, db.spaces, async () => {
    await db.syncMeta.put({
      key: SESSION_KEY,
      value: { user: me.user, spaces: me.spaces } satisfies Snapshot,
    });
    const keep = new Set(me.spaces.map((s) => s.id));
    const stale = (await db.spaces.toCollection().primaryKeys()).filter((id) => !keep.has(id));
    await db.spaces.bulkDelete(stale);
    await db.spaces.bulkPut(me.spaces);
  });
  return setSession({ status: 'signed-in', user: me.user, spaces: me.spaces, offline: false });
}

let auth: ReturnType<typeof createAuthClient> | null = null;
function authClient(): ReturnType<typeof createAuthClient> {
  auth ??= createAuthClient();
  return auth;
}

export async function signIn(): Promise<void> {
  await authClient().signIn.social({ provider: 'google', callbackURL: window.location.href });
}

export async function signOut(): Promise<void> {
  await authClient().signOut();
  await getDb().syncMeta.delete(SESSION_KEY);
  setSession({ status: 'signed-out' });
  setActiveSpaceId(LOCAL_SPACE_ID);
  // TODO(spec "First sign-in on a device (migration)", last paragraph): push the outbox, then delete synced spaces locally.
}
