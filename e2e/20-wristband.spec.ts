import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SEED } from './fixtures';

// FR-IO-09: pick two offense plays, see the preview, export the wristband PDF.
test('20 wristband: pick two plays and export a PDF', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByTestId('nav-wristband').click();
  await expect(page).toHaveURL(/\/wristband$/);
  await page.getByTestId(`wb-pick-${SEED.mesh}`).check();
  await page.getByTestId(`wb-pick-${SEED.smash}`).check();
  await expect(page.getByTestId('wb-number')).toHaveText(['1', '2']);
  await expect(page.getByTestId('wb-page')).toHaveCount(1);
  await expect(page.locator(`[data-testid="wb-pick-${SEED.cover1}"]`)).toHaveCount(0);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('wb-export').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^wristband-\d{4}-\d{2}-\d{2}\.pdf$/);
  const file = testInfo.outputPath('wristband.pdf');
  await download.saveAs(file);
  const bytes = readFileSync(file);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(10_000);

  // Picks are remembered.
  await page.reload();
  await expect(page.getByTestId('wb-number')).toHaveText(['1', '2']);
});
