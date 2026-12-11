/** Sync status and notice toasts (FR-SYNC-08). The scheduler/runtime writes; SyncStatus and SyncNotices read. */
import { create } from 'zustand';
import { countOutbox } from '@/db/outbox';
import type { SyncNotice, SyncOutcome } from '@/sync/engine';

export type SyncState = 'synced' | 'syncing' | 'offline' | 'error';

export interface ToastNotice extends SyncNotice {
  id: number;
}

interface SyncStore {
  state: SyncState;
  /** Outbox rows still waiting (includes rows that carry a syncError). */
  pending: number;
  /** Time of the last successful run. */
  lastSyncAt?: number;
  notices: ToastNotice[];
  setSyncing(): void;
  setError(): void;
  setPending(n: number): void;
  /** After a run: `ok` gives `synced` even when pending > 0 (rows with a syncError); the count stays in `pending`. */
  applyOutcome(outcome: SyncOutcome, pending: number, at: number): void;
  pushNotice(n: SyncNotice): void;
  dismissNotice(id: number): void;
  reset(): void;
}

let nextNoticeId = 1;

export const useSyncStore = create<SyncStore>((set) => ({
  state: 'synced',
  pending: 0,
  lastSyncAt: undefined,
  notices: [],
  setSyncing: () => set({ state: 'syncing' }),
  setError: () => set({ state: 'error' }),
  setPending: (pending) => set({ pending }),
  applyOutcome: (outcome, pending, at) =>
    set(
      outcome.ok
        ? { state: 'synced', pending, lastSyncAt: at }
        : { state: outcome.reason === 'offline' ? 'offline' : 'error', pending },
    ),
  pushNotice: (n) => set((s) => ({ notices: [...s.notices, { ...n, id: nextNoticeId++ }] })),
  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((x) => x.id !== id) })),
  reset: () => set({ state: 'synced', pending: 0, lastSyncAt: undefined, notices: [] }),
}));

export const countPending = countOutbox;

/** Re-read the outbox count into the store. */
export async function refreshPending(): Promise<void> {
  try {
    useSyncStore.getState().setPending(await countPending());
  } catch (e) {
    console.warn('refreshPending failed', e);
  }
}

export function useSyncStatus(): { state: SyncState; pending: number; lastSyncAt?: number } {
  const state = useSyncStore((s) => s.state);
  const pending = useSyncStore((s) => s.pending);
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt);
  return { state, pending, lastSyncAt };
}
