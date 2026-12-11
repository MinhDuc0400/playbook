/** PWA options (NFR-OFF-01): offline app shell, prompt-based updates, API never cached. */
import type { VitePWAOptions } from 'vite-plugin-pwa';

export const pwaOptions: Partial<VitePWAOptions> = {
  registerType: 'prompt',
  injectRegister: false,
  includeAssets: ['icon.svg'],
  manifest: {
    name: 'Flagbook',
    short_name: 'Flagbook',
    description: 'Flag football playbook',
    lang: 'vi',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#14532d',
    background_color: '#14532d',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    // A new worker takes the open pages it activates over (D-73): the very first install controls the first visit,
    // so lazy screens load offline without a reload. No skipWaiting: updates still wait for the user's prompt.
    clientsClaim: true,
    navigateFallback: '/index.html',
    navigateFallbackDenylist: [/^\/api\//],
    globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
  },
};
