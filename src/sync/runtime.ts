/** Real wiring of the sync engine + scheduler + status store (FR-SYNC-08). Returns a stop function. */
import { nanoid } from 'nanoid';
import { onLocalWrite } from '@/db/outbox';
import { countPending, refreshPending, useSyncStore } from '@/store/syncStore';
import { createApiClient, type ApiClient } from './apiClient';
import { createSyncEngine, type SyncEngine } from './engine';
import { startSyncScheduler } from './scheduler';

/** "Đang đồng bộ" only shows when a run lasts longer than this, so quick polls do not flicker the label. */
export const SYNCING_LABEL_DELAY_MS = 500;

/** Mirrors every run into the status store; a throwing run ends in `error`, never a stuck "syncing". */
export function trackSyncEngine(inner: SyncEngine): SyncEngine {
  const store = useSyncStore.getState;
  return {
    async syncNow() {
      const timer = setTimeout(() => store().setSyncing(), SYNCING_LABEL_DELAY_MS);
      try {
        const outcome = await inner.syncNow();
        let pending = store().pending;
        try {
          pending = await countPending();
        } catch (e) {
          console.warn('countPending failed', e);
        }
        store().applyOutcome(outcome, pending, Date.now());
        return outcome;
      } catch (e) {
        store().setError();
        throw e;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function startSyncRuntime(api: ApiClient = createApiClient()): () => void {
  const store = useSyncStore.getState;
  const inner = createSyncEngine({
    api,
    now: Date.now,
    newId: () => nanoid(),
    notify: (n) => store().pushNotice(n),
  });
  const engine = trackSyncEngine(inner);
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
