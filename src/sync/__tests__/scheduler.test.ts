import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emitLocalWrite } from '@/db/outbox';
import type { SyncEngine, SyncOutcome } from '../engine';
import { startSyncScheduler, type SchedulerEnv } from '../scheduler';

const OK: SyncOutcome = { ok: true, pushed: 0, pulled: 0, conflicts: 0 };

function fakeTarget(): EventTarget & { visibilityState: 'visible' | 'hidden' } {
  const t = new EventTarget() as EventTarget & { visibilityState: 'visible' | 'hidden' };
  t.visibilityState = 'visible';
  return t;
}

/** Fake LockManager: a FIFO mutex per name, shared between "tabs". */
function fakeLocks(): LockManager {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request: (async (_name: string, _opts: unknown, cb: () => Promise<unknown>) => {
      const run = tail.then(() => cb());
      tail = run.catch(() => undefined);
      return run;
    }) as unknown as LockManager['request'],
    query: async () => ({}),
  } as LockManager;
}

function countingEngine(duration = 0): SyncEngine & { runs: number; active: number; maxActive: number } {
  const e = {
    runs: 0,
    active: 0,
    maxActive: 0,
    async syncNow(): Promise<SyncOutcome> {
      e.runs++;
      e.active++;
      e.maxActive = Math.max(e.maxActive, e.active);
      if (duration) await new Promise((r) => setTimeout(r, duration));
      e.active--;
      return OK;
    },
  };
  return e;
}

function makeEnv(
  locks?: LockManager,
): SchedulerEnv & { doc: ReturnType<typeof fakeTarget>; win: EventTarget } {
  const doc = fakeTarget();
  const win = new EventTarget();
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    document: doc,
    window: win,
    locks,
    doc,
    win,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('sync scheduler', () => {
  it('T-SYNC-85 start, online and sign-in trigger', async () => {
    const engine = countingEngine();
    const env = makeEnv();
    const stop = startSyncScheduler(engine, env);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(1); // app start / sign-in (scheduler starts when signed in)
    env.win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(2);
    stop();
    env.win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(2);
  });

  it('T-SYNC-86 focus triggers only after 60 s', async () => {
    const engine = countingEngine();
    const env = makeEnv();
    const stop = startSyncScheduler(engine, env);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    env.win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(31_000);
    env.win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(2);
    // a focus right after that run is again too soon
    env.win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(2);
    stop();
  });

  it('T-SYNC-86 focus twice within 60 s after a failed run gives one run', async () => {
    const engine = countingEngine();
    let runs = 0;
    const failing: SyncEngine = {
      async syncNow() {
        runs++;
        return { ok: false, reason: 'offline' };
      },
    };
    const env = makeEnv();
    const stop = startSyncScheduler(failing, env);
    await vi.advanceTimersByTimeAsync(0);
    expect(runs).toBe(1);
    await vi.advanceTimersByTimeAsync(61_000);
    env.win.dispatchEvent(new Event('focus'));
    env.win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(runs).toBe(2);
    await vi.advanceTimersByTimeAsync(30_000);
    env.win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(runs).toBe(2);
    expect(engine.runs).toBe(0);
    stop();
  });

  it('T-SYNC-86 focus during a run adds no follow-up', async () => {
    const engine = countingEngine(100);
    const env = makeEnv();
    const stop = startSyncScheduler(engine, env);
    await vi.advanceTimersByTimeAsync(10);
    env.win.dispatchEvent(new Event('focus'));
    env.win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(engine.runs).toBe(1);
    stop();
  });

  it('T-SYNC-87 writes debounce to one run 3 s after the last', async () => {
    const engine = countingEngine();
    const env = makeEnv();
    const stop = startSyncScheduler(engine, env);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(1);
    emitLocalWrite();
    await vi.advanceTimersByTimeAsync(2_000);
    emitLocalWrite();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(engine.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(engine.runs).toBe(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.runs).toBe(2);
    stop();
    emitLocalWrite();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.runs).toBe(2);
  });

  it('T-SYNC-88 every 5 min while visible, never while hidden', async () => {
    const engine = countingEngine();
    const env = makeEnv();
    const stop = startSyncScheduler(engine, env);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.runs).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(engine.runs).toBe(2);
    env.doc.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(engine.runs).toBe(2);
    // returning does not run just because timers fired while hidden (no focus event here)
    env.doc.visibilityState = 'visible';
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.runs).toBe(2);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(engine.runs).toBe(3);
    stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(engine.runs).toBe(3);
  });

  it('T-SYNC-89 concurrent triggers run once plus one follow-up', async () => {
    // Chosen meaning: with one lock shared by two schedulers, engine runs never overlap, and a scheduler that is
    // triggered N times while its run is in flight does exactly one follow-up run (2 runs, not N+1).
    const locks = fakeLocks();
    const a = countingEngine(100);
    const b = countingEngine(100);
    const envA = makeEnv(locks);
    const envB = makeEnv(locks);
    let active = 0;
    let maxActive = 0;
    for (const e of [a, b]) {
      const orig = e.syncNow.bind(e);
      e.syncNow = async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        try {
          return await orig();
        } finally {
          active--;
        }
      };
    }
    const stopA = startSyncScheduler(a, envA);
    const stopB = startSyncScheduler(b, envB);
    await vi.advanceTimersByTimeAsync(10);
    for (let i = 0; i < 5; i++) {
      envA.win.dispatchEvent(new Event('online'));
      envB.win.dispatchEvent(new Event('online'));
    }
    await vi.advanceTimersByTimeAsync(5_000);
    expect(maxActive).toBe(1);
    expect(a.runs).toBe(2);
    expect(b.runs).toBe(2);
    stopA();
    stopB();
  });

  it('T-SYNC-89 without locks, an in-tab promise gives the same single flight', async () => {
    const engine = countingEngine(100);
    const env = makeEnv();
    const stop = startSyncScheduler(engine, env);
    await vi.advanceTimersByTimeAsync(10);
    for (let i = 0; i < 4; i++) env.win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(engine.maxActive).toBe(1);
    expect(engine.runs).toBe(2);
    stop();
  });
});
