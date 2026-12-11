import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/api/contract';
import { resetDb } from '@/db/schema';
import { useSyncStore } from '@/store/syncStore';
import { OfflineError, type ApiClient } from '../apiClient';
import type { SyncEngine, SyncOutcome } from '../engine';
import { startSessionRecovery, trackSyncEngine, withSessionRecovery } from '../runtime';
import { getSession, refreshSession, resetSession } from '../session';
import { createFakeApi } from './fakeApi';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(), signIn: { social: vi.fn() } }),
}));

const USER: SessionUser = { id: 'u1', name: 'Coach', email: 'c@x.io' };

beforeEach(async () => {
  await resetDb();
  resetSession();
  useSyncStore.getState().reset();
});
afterEach(() => vi.useRealTimers());

describe('trackSyncEngine', () => {
  it('a throwing run ends in error, not a stuck syncing', async () => {
    const engine = trackSyncEngine({
      syncNow: async () => {
        throw new Error('boom');
      },
    });
    await expect(engine.syncNow()).rejects.toThrow('boom');
    expect(useSyncStore.getState().state).toBe('error');
  });

  it('426 update-required: status "Cần tải lại" state and one update prompt across runs', async () => {
    const engine = trackSyncEngine({
      syncNow: async () => {
        useSyncStore.getState().pushNotice({ kind: 'update-required', names: [] });
        return { ok: false, reason: 'update-required' };
      },
    });
    await engine.syncNow();
    await engine.syncNow();
    const s = useSyncStore.getState();
    expect(s.state).toBe('update-required');
    expect(s.notices.map((n) => n.kind)).toEqual(['update-required']);
  });

  it('409 server-outdated: its own error state, no update prompt', async () => {
    const engine = trackSyncEngine({ syncNow: async () => ({ ok: false, reason: 'server-outdated' }) });
    await engine.syncNow();
    expect(useSyncStore.getState()).toMatchObject({ state: 'server-outdated', notices: [] });
  });

  it('shows syncing only when a run lasts over 500 ms', async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const inner: SyncEngine = {
      syncNow: () =>
        new Promise((r) => {
          release = () => r({ ok: true, pushed: 0, pulled: 0, conflicts: 0 });
        }),
    };
    const p = trackSyncEngine(inner).syncNow();
    await vi.advanceTimersByTimeAsync(400);
    expect(useSyncStore.getState().state).toBe('synced');
    await vi.advanceTimersByTimeAsync(200);
    expect(useSyncStore.getState().state).toBe('syncing');
    release();
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(useSyncStore.getState().state).toBe('synced');
  });
});

/** Signed in from the saved snapshot because /api/me could not be reached at start (T-ACC-12). */
async function startedOffline(): Promise<ApiClient> {
  const api = createFakeApi({ user: USER });
  await refreshSession(api);
  await refreshSession({
    ...api,
    me: async () => {
      throw new OfflineError();
    },
  });
  expect(getSession()).toMatchObject({ status: 'signed-in', offline: true });
  return api;
}

describe('session recovery after an offline start', () => {
  it('T-ACC-18 the `online` event refreshes an offline session', async () => {
    const api = await startedOffline();
    const win = new EventTarget();
    const stop = startSessionRecovery(api, win);
    win.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(getSession()).toMatchObject({ status: 'signed-in', offline: false }));
    stop();
  });

  it('T-ACC-18 a successful sync run refreshes an offline session; a failed one does not', async () => {
    const api = await startedOffline();
    const me = vi.spyOn(api, 'me');
    let outcome: SyncOutcome = { ok: false, reason: 'offline' };
    const engine = withSessionRecovery({ syncNow: async () => outcome }, api);

    await engine.syncNow();
    expect(me).not.toHaveBeenCalled();
    expect(getSession()).toMatchObject({ offline: true });

    outcome = { ok: true, pushed: 0, pulled: 0, conflicts: 0 };
    expect(await engine.syncNow()).toEqual(outcome);
    expect(getSession()).toMatchObject({ status: 'signed-in', offline: false });

    // online already: no extra /api/me per run
    me.mockClear();
    await engine.syncNow();
    expect(me).not.toHaveBeenCalled();
  });
});
