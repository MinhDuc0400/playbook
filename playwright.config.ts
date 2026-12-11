import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
    // D-25 responsive checks: only the responsive spec runs on these devices.
    { name: 'mobile', testMatch: /16-responsive\.spec\.ts/, use: { ...devices['iPhone 14 Pro Max'] } },
    { name: 'tablet', testMatch: /16-responsive\.spec\.ts/, use: { ...devices['iPad Mini'] } },
  ],
  webServer: {
    // `vite preview` defaults NODE_ENV to production, which (correctly) turns test sign-in off. Only the
    // preview step runs as `test`; the build must stay a production build (PWA registers only in PROD).
    command: 'pnpm build && NODE_ENV=test pnpm preview --port 4173 --strictPort',
    // Local API (server/dev/vitePlugin.ts): test sign-in, fresh in-memory PGlite per server start.
    env: { FLAGBOOK_TEST_AUTH: '1', FLAGBOOK_PGLITE: 'memory' },
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
