/** Real wiring of the sync engine + scheduler + status store (FR-SYNC-08). Returns a stop function. */
import { nanoid } from 'nanoid';
import { onLocalWrite } from '@/db/outbox';
import { countPending, refreshPending, useSyncStore } from '@/store/syncStore';
import { createApiClient, type ApiClient } from './apiClient';
import { createSyncEngine, type SyncEngine } from './engine';
import { startSyncScheduler } from './scheduler';
import { getSession, refreshSession } from './session';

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

/**
 * A session restored from the snapshot at an offline start stays `offline` (share links off, "Ngoại tuyến" in the
 * menu) until /api/me answers. Asks again, only while that flag is set; a failure keeps the snapshot as it is.
 */
async function refreshIfOffline(api: ApiClient): Promise<void> {
  const s = getSession();
  if (s.status !== 'signed-in' || !s.offline) return;
  try {
    await refreshSession(api);
  } catch (e) {
    console.warn('refreshSession after reconnect failed', e);
  }
}

/** After a successful run the server is reachable: an offline session is refreshed. */
export function withSessionRecovery(inner: SyncEngine, api: ApiClient): SyncEngine {
  return {
    async syncNow() {
      const outcome = await inner.syncNow();
      if (outcome.ok) await refreshIfOffline(api);
      return outcome;
    },
  };
}

/** The browser's `online` event refreshes an offline session. Returns a stop function. */
export function startSessionRecovery(
  api: ApiClient,
  win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): () => void {
  const onOnline = (): void => void refreshIfOffline(api);
  win.addEventListener('online', onOnline);
  return () => win.removeEventListener('online', onOnline);
}

export function startSyncRuntime(api: ApiClient = createApiClient()): () => void {
  const store = useSyncStore.getState;
  const inner = createSyncEngine({
    api,
    now: Date.now,
    newId: () => nanoid(),
    notify: (n) => store().pushNotice(n),
  });
  const engine = trackSyncEngine(withSessionRecovery(inner, api));
  const stopRecovery = startSessionRecovery(api, window);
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
    stopRecovery();
  };
}
