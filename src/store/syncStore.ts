/** Sync status and notice toasts (FR-SYNC-08). The scheduler/runtime writes; SyncStatus and SyncNotices read. */
import { create } from 'zustand';
import { countOutbox } from '@/db/outbox';
import type { SyncNotice, SyncOutcome } from '@/sync/engine';

/**
 * `update-required`: the server refused this (older) app version, 426; `server-outdated`: the server is older than
 * the app, 409. In both the outbox is kept and retried by later runs.
 */
export type SyncState = 'synced' | 'syncing' | 'offline' | 'error' | 'update-required' | 'server-outdated';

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

function failedState(reason: Extract<SyncOutcome, { ok: false }>['reason']): SyncState {
  switch (reason) {
    case 'offline':
    case 'update-required':
    case 'server-outdated':
      return reason;
    default:
      return 'error';
  }
}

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
        : { state: failedState(outcome.reason), pending },
    ),
  pushNotice: (n) =>
    set((s) => {
      // one update prompt at a time: later ones (every run while outdated) merge into the one shown
      const shown = n.kind === 'update-required' ? s.notices.find((x) => x.kind === n.kind) : undefined;
      if (!shown) return { notices: [...s.notices, { ...n, id: nextNoticeId++ }] };
      const names = [...shown.names, ...n.names.filter((x) => !shown.names.includes(x))];
      return { notices: s.notices.map((x) => (x === shown ? { ...x, names } : x)) };
    }),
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
