/** Real wiring of the sync engine + scheduler + status store (FR-SYNC-08). Returns a stop function. */
import { nanoid } from 'nanoid';
import { onLocalWrite } from '@/db/outbox';
import { countPending, refreshPending, useSyncStore } from '@/store/syncStore';
import { createApiClient, type ApiClient } from './apiClient';
import { createSyncEngine, type SyncEngine } from './engine';
import { startSyncScheduler } from './scheduler';

export function startSyncRuntime(api: ApiClient = createApiClient()): () => void {
  const store = useSyncStore.getState;
  const inner = createSyncEngine({
    api,
    now: Date.now,
    newId: () => nanoid(),
    notify: (n) => store().pushNotice(n),
  });
  const engine: SyncEngine = {
    async syncNow() {
      store().setSyncing();
      const outcome = await inner.syncNow();
      let pending = store().pending;
      try {
        pending = await countPending();
      } catch (e) {
        console.warn('countPending failed', e);
      }
      store().applyOutcome(outcome, pending, Date.now());
      return outcome;
    },
  };
  const stopWrites = onLocalWrite(() => void refreshPending());
  void refreshPending();
  const stop = startSyncScheduler(engine, {
    now: Date.now,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    document,
    window,
    locks: typeof navigator !== 'undefined' ? navigator.locks : undefined,
  });
  return () => {
    stop();
    stopWrites();
  };
}
