/**
 * When sync runs (FR-SYNC-08). Triggers, and nothing else: start (= sign-in, the scheduler is started when the
 * session is signed-in), `online`, window focus / tab visible when the last successful run is over 60 s old,
 * 3 s after the last local write, every 5 min while the tab is visible. Nothing runs from a hidden tab.
 * Single flight: one run at a time per tab (promise) and across tabs (Web Lock); triggers that arrive during a run
 * collapse into exactly one follow-up run.
 */
import { onLocalWrite } from '@/db/outbox';
import type { SyncEngine } from './engine';

export const LOCK_NAME = 'flagbook-sync';
export const FOCUS_STALE_MS = 60_000;
export const WRITE_DEBOUNCE_MS = 3_000;
export const INTERVAL_MS = 5 * 60_000;

type Timer = ReturnType<typeof setTimeout>;

export interface SchedulerEnv {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => Timer;
  clearTimeout: (id: Timer) => void;
  document: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  locks?: LockManager;
}

export function startSyncScheduler(engine: SyncEngine, env: SchedulerEnv): () => void {
  let stopped = false;
  let running = false;
  let followUp = false;
  let lastPullAt: number | null = null;
  let debounce: Timer | null = null;
  let interval: Timer | null = null;

  const exec = async (): Promise<void> => {
    const { locks } = env;
    const out = locks
      ? await locks.request(LOCK_NAME, { ifAvailable: false }, async () => engine.syncNow())
      : await engine.syncNow();
    if (out && out.ok) lastPullAt = env.now();
  };

  const trigger = async (): Promise<void> => {
    if (stopped) return;
    if (running) {
      followUp = true;
      return;
    }
    running = true;
    try {
      do {
        followUp = false;
        try {
          await exec();
        } catch (e) {
          console.warn('sync run failed', e);
        }
      } while (followUp && !stopped);
    } finally {
      running = false;
    }
  };

  const onOnline = (): void => void trigger();
  const onFocusLike = (): void => {
    if (env.document.visibilityState !== 'visible') return;
    if (lastPullAt === null || env.now() - lastPullAt > FOCUS_STALE_MS) void trigger();
  };
  const onVisibility = (): void => onFocusLike();

  const unsubscribeWrites = onLocalWrite(() => {
    if (debounce !== null) env.clearTimeout(debounce);
    debounce = env.setTimeout(() => {
      debounce = null;
      void trigger();
    }, WRITE_DEBOUNCE_MS);
  });

  const tick = (): void => {
    if (stopped) return;
    if (env.document.visibilityState === 'visible') void trigger();
    interval = env.setTimeout(tick, INTERVAL_MS);
  };
  interval = env.setTimeout(tick, INTERVAL_MS);

  env.window.addEventListener('online', onOnline);
  env.window.addEventListener('focus', onFocusLike);
  env.document.addEventListener('visibilitychange', onVisibility);

  void trigger(); // app start / sign-in

  return () => {
    stopped = true;
    followUp = false;
    unsubscribeWrites();
    if (debounce !== null) env.clearTimeout(debounce);
    if (interval !== null) env.clearTimeout(interval);
    debounce = null;
    interval = null;
    env.window.removeEventListener('online', onOnline);
    env.window.removeEventListener('focus', onFocusLike);
    env.document.removeEventListener('visibilitychange', onVisibility);
  };
}
