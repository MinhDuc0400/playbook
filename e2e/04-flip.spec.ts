import { expect, test, type Page } from '@playwright/test';
import { SEED, manTarget } from './fixtures';

async function tokenX(page: Page, label: string): Promise<number> {
  const box = await page.getByTestId('matchup-field').getByTestId(`token-${label}`).boundingBox();
  return box?.x ?? NaN;
}

// Scenario 4 (D-81: through Freestyle): flipping both sides keeps the man assignment on the same receiver.
test('04 flipping offense and defense in Freestyle keeps man assignments on the same receiver', async ({
  page,
}) => {
  await page.goto(`/freestyle?offense=${SEED.flood}&defense=${SEED.cover1}`);
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('matchup-field')).toBeVisible();
  await expect(page.getByTestId('open-windows')).toBeVisible({ timeout: 20_000 });

  const before = await manTarget(page);
  expect(before.label).not.toBe('');
  expect(before.dist).toBeLessThan(4);
  const xBefore = await tokenX(page, before.label);

  await page.getByTestId('fs-edit').click();
  await page.getByTestId('fs-side-defense').click();
  await page.getByTestId('fs-flip').click();
  await page.getByTestId('fs-side-offense').click();
  await page.getByTestId('fs-flip').click();
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('matchup-field')).toBeVisible();

  await expect.poll(() => tokenX(page, before.label)).not.toBeCloseTo(xBefore, 0);
  await expect.poll(async () => (await manTarget(page)).label).toBe(before.label);
  expect((await manTarget(page)).dist).toBeLessThan(4);
});
