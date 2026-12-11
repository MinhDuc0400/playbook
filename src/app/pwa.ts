/**
 * Service worker registration (NFR-OFF-01). No-op where no SW exists (tests, SSR).
 * Hand-rolled instead of `virtual:pwa-register`, which needs the uninstalled peer `workbox-window`.
 * The generated SW (registerType 'prompt') activates on a SKIP_WAITING message.
 */
export function registerPwa(onNeedRefresh: () => void): (reload: boolean) => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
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
        next?.addEventListener('statechange', () => {
          if (next.state === 'installed') flag(next);
        });
      });
    })
    .catch(() => {});
  return (reload: boolean) => {
    if (!reload) return;
    container.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    if (waiting) waiting.postMessage({ type: 'SKIP_WAITING' });
    else window.location.reload();
  };
}
