/** Session state (FR-ACC-01, FR-ACC-03): signed-in user, spaces, and the offline-start snapshot. */
import { createAuthClient } from 'better-auth/client';
import { create } from 'zustand';
import { LOCAL_SPACE_ID, type SessionUser, type SpaceInfo } from '@/api/contract';
import { setActiveSpaceId } from '@/db/activeSpace';
import { getDb } from '@/db/schema';
import { ApiHttpError, OfflineError, type ApiClient } from './apiClient';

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

/** Bumped by signOut so a refresh started earlier cannot undo it. */
let generation = 0;

async function fallbackToSnapshot(): Promise<SessionState> {
  const snap = await readSnapshot();
  return snap
    ? { status: 'signed-in', user: snap.user, spaces: snap.spaces, offline: true }
    : { status: 'signed-out' };
}

/**
 * Asks the server who we are. Never deletes records or outbox rows. Only a 401 signs the user out (and clears the
 * user's `migrated:<userId>` flag, so the next sign-in migrates `local` again); offline,
 * 5xx, other 4xx and unparseable bodies fall back to the saved snapshot (T-ACC-12). `spaces` rows are upserted
 * when the server answered signed-in, never deleted.
 */
export async function refreshSession(api: ApiClient): Promise<SessionState> {
  const db = getDb();
  const gen = generation;
  let me;
  try {
    me = await api.me();
  } catch (e) {
    const quiet = e instanceof OfflineError || (e instanceof ApiHttpError && e.status >= 500);
    if (!quiet) console.warn('refreshSession: unexpected /me failure, using saved session', e);
    const fallback = await fallbackToSnapshot();
    return gen === generation ? setSession(fallback) : getSession();
  }
  if (gen !== generation) return getSession();
  if (!me) {
    // The server ended the session. Also forget that this user's `local` playbook was migrated: what was drawn in
    // `local` while signed out is offered to the account again on the next sign-in (firstSignIn.ts).
    await db.transaction('rw', db.syncMeta, async () => {
      const snap = await readSnapshot();
      await db.syncMeta.delete(SESSION_KEY);
      if (snap) await db.syncMeta.delete(`migrated:${snap.user.id}`);
    });
    setActiveSpaceId(LOCAL_SPACE_ID);
    return setSession({ status: 'signed-out' });
  }
  await db.transaction('rw', db.syncMeta, db.spaces, async () => {
    if (gen !== generation) return;
    await db.syncMeta.put({
      key: SESSION_KEY,
      value: { user: me.user, spaces: me.spaces } satisfies Snapshot,
    });
    // Rows are only added or updated here. Removing a space (row, records, outbox) is the sync engine's job:
    // it first saves pending work and only drops spaces this user has pulled (T-SYNC-79, T-SYNC-82).
    await db.spaces.bulkPut(me.spaces);
  });
  if (gen !== generation) return getSession();
  return setSession({ status: 'signed-in', user: me.user, spaces: me.spaces, offline: false });
}

let auth: ReturnType<typeof createAuthClient> | null = null;
function authClient(): ReturnType<typeof createAuthClient> {
  auth ??= createAuthClient();
  return auth;
}

export async function signIn(): Promise<void> {
  try {
    await authClient().signIn.social({ provider: 'google', callbackURL: window.location.href });
  } catch (e) {
    console.warn('signIn failed', e);
  }
}

/** Make every refreshSession already in flight a no-op (sign-out has started deleting the session's data). */
export function cancelPendingRefresh(): void {
  generation++;
}

/**
 * Last step of a sign-out (the data handling is in signOut.ts): better-auth sign-out (a failure only warns),
 * snapshot cleared, state signed-out, active space `local`. Cancels refreshes in flight before and after the
 * server call, so none of them can bring the session back.
 */
export async function endSession(): Promise<void> {
  generation++;
  try {
    await authClient().signOut();
  } catch (e) {
    console.warn('signOut: server call failed, clearing the local session anyway', e);
  }
  generation++;
  await getDb().syncMeta.delete(SESSION_KEY);
  setSession({ status: 'signed-out' });
  setActiveSpaceId(LOCAL_SPACE_ID);
}
