import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDb } from '@/db/schema';
import { useSyncStore } from '@/store/syncStore';
import type { SyncEngine } from '../engine';
import { trackSyncEngine } from '../runtime';

beforeEach(async () => {
  await resetDb();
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
