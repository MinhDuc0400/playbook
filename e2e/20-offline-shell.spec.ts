import { expect, test } from '@playwright/test';
import { SEED } from './fixtures';

// NFR-OFF-01: after one online visit the service worker serves the app shell offline,
// and the sample plays come from IndexedDB.
test.use({ serviceWorkers: 'allow' });

test('20 offline shell: /wristband renders offline with the sample plays', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByTestId('nav-wristband')).toBeVisible();
  // `ready` resolves once a worker is active, i.e. after the precache install finished.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await context.setOffline(true);
  try {
    await page.goto('/wristband');
    await expect(page).toHaveURL(/\/wristband$/);
    await expect(page.getByTestId(`wb-pick-${SEED.mesh}`)).toBeVisible();
    await expect(page.getByTestId(`wb-pick-${SEED.smash}`)).toBeVisible();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  } finally {
    await context.setOffline(false);
  }
});

// NFR-OFF-01 on a fresh device: the first visit's page is controlled by the service worker as soon as it is active
// (clientsClaim), so a lazy screen never opened online (the editor) still loads offline, with no reload in between.
test('20 offline shell: first visit, then offline, opens the editor', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByTestId(`card-open-${SEED.mesh}`)).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 15_000 })
    .toBe(true);

  await context.setOffline(true);
  try {
    await page.getByTestId(`card-open-${SEED.mesh}`).click();
    await expect(page.getByTestId('editor-page')).toBeVisible();
    await expect(page.getByTestId('play-name')).toHaveValue('Mesh');
  } finally {
    await context.setOffline(false);
  }
});
