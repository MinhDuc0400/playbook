import { expect, test } from '@playwright/test';
import { SEED, createPlay, idFromUrl, waitSavedAfterEdit } from './fixtures';

// Scenario 7 (D-81: plays only; Install is hidden): export JSON, open an empty profile, import (replace): the play
// is restored and opens in Freestyle.
test('07 export then import in a fresh profile restores a play', async ({ page, browser }, testInfo) => {
  const id = await createPlay(page, { side: 'offense', formation: 'Trips', name: 'E2E Export Play' });
  await waitSavedAfterEdit(page);
  expect(idFromUrl(page.url(), 'play')).toBe(id);

  await page.goto('/settings');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('btn-export').click(),
  ]);
  const file = testInfo.outputPath('flagbook-export.json');
  await download.saveAs(file);

  // Fresh context = empty IndexedDB, so only the seed data exists.
  const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const p2 = await fresh.newPage();
    await p2.goto(`/freestyle?offense=${id}`);
    await expect(p2.getByTestId('fs-link-notice')).toBeVisible();

    await p2.goto('/settings');
    await p2.getByTestId('import-file').setInputFiles(file);
    await p2.getByTestId('import-mode-replace').check();
    await p2.getByTestId('btn-import').click();
    await p2.getByTestId('import-confirm-yes').click();
    await expect(p2.getByTestId('import-report')).toBeVisible({ timeout: 20_000 });

    await p2.goto(`/freestyle?offense=${id}`);
    await expect(p2.getByTestId('fs-side-offense')).toHaveText('Tấn công · E2E Export Play');
    await p2.getByTestId('fs-side-defense').click();
    await p2.getByTestId('fs-pick').click();
    await p2.getByTestId(`fs-pick-item-${SEED.cover1}`).click();
    await p2.getByTestId('fs-run').click();
    await expect(p2.getByTestId('open-windows')).toBeVisible({ timeout: 20_000 });
  } finally {
    await fresh.close();
  }
});
