/**
 * Service worker registration (NFR-OFF-01). No-op where no SW exists (tests, SSR) or outside prod builds.
 * Hand-rolled instead of `virtual:pwa-register`, which needs the uninstalled peer `workbox-window`.
 * The generated SW (registerType 'prompt') activates on a SKIP_WAITING message.
 */
const MIN_CHECK_MS = 30 * 60 * 1000;
const INTERVAL_MS = 60 * 60 * 1000;

export interface PwaOptions {
  /** Defaults to `import.meta.env.PROD`. */
  prod?: boolean;
  /** Defaults to `window.location.reload()`. */
  reloadPage?: () => void;
}

export function registerPwa(onNeedRefresh: () => void, opts: PwaOptions = {}): (reload: boolean) => void {
  const prod = opts.prod ?? import.meta.env.PROD;
  if (!prod || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  const reloadPage = opts.reloadPage ?? ((): void => window.location.reload());
  const container = navigator.serviceWorker;
  let waiting: ServiceWorker | null = null;
  const flag = (w: ServiceWorker | null): void => {
    if (w && container.controller) {
      waiting = w;
      onNeedRefresh();
    }
  };
  void container
    .register('/sw.js')
    .then((reg) => {
      flag(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener('statechange', () => {
          if (next.state === 'installed') flag(next);
        });
      });
      let lastCheck = Date.now();
      const check = (): void => {
        lastCheck = Date.now();
        void reg.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastCheck >= MIN_CHECK_MS) check();
      });
      setInterval(() => {
        if (document.visibilityState === 'visible') check();
      }, INTERVAL_MS);
    })
    .catch(() => {});
  return (reload: boolean) => {
    if (!reload) return;
    container.addEventListener('controllerchange', reloadPage, { once: true });
    if (waiting) waiting.postMessage({ type: 'SKIP_WAITING' });
    else reloadPage();
  };
}
