/** Hand-rolled SW update flow (NFR-OFF-01). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerPwa } from '../pwa';

type Listener = () => void;
class Emitter {
  private l = new Map<string, Listener[]>();
  addEventListener(type: string, fn: Listener): void {
    this.l.set(type, [...(this.l.get(type) ?? []), fn]);
  }
  emit(type: string): void {
    const fns = this.l.get(type) ?? [];
    this.l.delete(type); // covers { once: true } listeners; tests emit each event once
    fns.forEach((f) => f());
  }
}
class FakeWorker extends Emitter {
  state = 'installing';
  postMessage = vi.fn();
}
class FakeReg extends Emitter {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  update = vi.fn(() => Promise.resolve());
}

let container: Emitter & { controller: object | null; register: ReturnType<typeof vi.fn> };
let reg: FakeReg;

function setVisibility(v: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}
const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  reg = new FakeReg();
  container = Object.assign(new Emitter(), {
    controller: {} as object | null,
    register: vi.fn(() => Promise.resolve(reg)),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  setVisibility('visible');
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('registerPwa flow', () => {
  it('does not register when prod is false', async () => {
    const cb = vi.fn();
    registerPwa(cb, { prod: false });
    await flush();
    expect(container.register).not.toHaveBeenCalled();
  });

  it('does not flag when there is no controller (first install)', async () => {
    container.controller = null;
    reg.waiting = new FakeWorker();
    const cb = vi.fn();
    registerPwa(cb, { prod: true });
    await flush();
    reg.installing = new FakeWorker();
    reg.emit('updatefound');
    reg.installing.state = 'installed';
    reg.installing.emit('statechange');
    expect(cb).not.toHaveBeenCalled();
  });

  it('flags an already waiting worker at load', async () => {
    reg.waiting = new FakeWorker();
    const cb = vi.fn();
    registerPwa(cb, { prod: true });
    await flush();
    expect(container.register).toHaveBeenCalledWith('/sw.js');
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('flags on statechange to installed after updatefound', async () => {
    const cb = vi.fn();
    registerPwa(cb, { prod: true });
    await flush();
    const w = new FakeWorker();
    reg.installing = w;
    reg.emit('updatefound');
    expect(cb).not.toHaveBeenCalled();
    w.state = 'installed';
    w.emit('statechange');
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('reload(true) posts SKIP_WAITING and one controllerchange reloads once', async () => {
    const waiting = new FakeWorker();
    reg.waiting = waiting;
    const reloadPage = vi.fn();
    const reload = registerPwa(vi.fn(), { prod: true, reloadPage });
    await flush();
    reload(true);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reloadPage).not.toHaveBeenCalled();
    container.emit('controllerchange');
    container.emit('controllerchange');
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('calls update() on becoming visible, throttled to 30 minutes, and hourly while visible', async () => {
    registerPwa(vi.fn(), { prod: true });
    await flush();
    setVisibility('hidden');
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    setVisibility('visible');
    expect(reg.update).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    setVisibility('hidden');
    setVisibility('visible');
    expect(reg.update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(reg.update).toHaveBeenCalledTimes(2);
  });
});
