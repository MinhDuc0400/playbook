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
