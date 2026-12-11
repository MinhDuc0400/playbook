/**
 * One sync run outside the scheduler (first sign-in migration, sign-out), through the same engine. Callers run it
 * inside `withSyncLock`, the Web Lock the scheduler takes for every run, so no scheduled run (this tab or another)
 * overlaps the account data work.
 */
import { nanoid } from 'nanoid';
import { useSyncStore } from '@/store/syncStore';
import type { ApiClient } from './apiClient';
import { createSyncEngine, type SyncOutcome } from './engine';
import { trackSyncEngine } from './runtime';
import { LOCK_NAME } from './scheduler';

export function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? (locks.request(LOCK_NAME, fn) as Promise<T>) : fn();
}

/** Push the outbox, then pull every space of the signed-in user. Never throws (failures are outcomes). */
export async function syncOnce(api: ApiClient): Promise<SyncOutcome> {
  const engine = trackSyncEngine(
    createSyncEngine({
      api,
      now: Date.now,
      newId: () => nanoid(),
      notify: (n) => useSyncStore.getState().pushNotice(n),
    }),
  );
  try {
    return await engine.syncNow();
  } catch (e) {
    return { ok: false, reason: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}
