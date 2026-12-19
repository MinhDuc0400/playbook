import { expect, test, type Page } from '@playwright/test';
import { SEED, tokenCenter } from './fixtures';

// FR-FS-10, FR-FS-13, FR-FS-17 (D-81): load a saved play into Freestyle, try it, save over the original or as new.

/** Drags a token of the active side by (dx, dy) screen pixels. */
async function dragToken(page: Page, label: string, dx: number, dy: number): Promise<void> {
  await page.getByTestId('tool-select').click();
  const c = await tokenCenter(page, label);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + dx, c.y + dy, { steps: 6 });
  await page.mouse.up();
}

test('25 load Smash, pick Cover 2, run, save over Smash, save Cover 2 as new', async ({ page }) => {
  // 1. Playbook -> "Thử trong Freestyle" on Smash: the offense side shows Smash.
  await page.goto('/');
  await page.getByTestId(`card-freestyle-${SEED.smash}`).click();
  await expect(page).toHaveURL(/\/freestyle\?offense=seed-off-smash$/);
  await expect(page.getByTestId('fs-side-offense')).toHaveText('Tấn công · Smash');
  await expect(page.getByTestId('fs-side-defense')).toHaveText('Phòng thủ');

  // 2. Pick Cover 2 on the defense side, then run the trial.
  await page.getByTestId('fs-side-defense').click();
  await page.getByTestId('fs-pick').click();
  await page.getByTestId('fs-pick-search').fill('Cover 2');
  await page.getByTestId(`fs-pick-item-${SEED.cover2}`).click();
  await expect(page.getByTestId('fs-pick-dialog')).toHaveCount(0);
  await expect(page.getByTestId('fs-side-defense')).toHaveText('Phòng thủ · Cover 2');
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('freestyle-trial')).toBeVisible();
  await expect(page.getByTestId('open-windows')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('fs-edit').click();
  await expect(page.getByTestId('fs-run')).toBeVisible();

  // The editor's position of Smash's Y before any edit (the same layout is used again at step 4).
  const editor = await page.context().newPage();
  await editor.goto(`/play/${SEED.smash}`);
  await expect(editor.getByTestId('field-svg')).toBeVisible();
  const before = await tokenCenter(editor, 'Y');
  await editor.close();

  // 3. Edit a player of the offense and save with overwrite.
  await page.getByTestId('fs-side-offense').click();
  await dragToken(page, 'Y', 70, 50);
  await expect(page.getByTestId('fs-side-offense')).toHaveText('Tấn công · Smash •');
  await page.getByTestId('fs-save').click();
  await expect(page.getByTestId('fs-save-dialog')).toBeVisible();
  await page.getByTestId('fs-save-overwrite-offense').check();
  await page.getByTestId('fs-save-confirm').click();
  await expect(page.getByTestId('fs-save-dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/freestyle/);
  await expect(page.getByTestId('fs-side-offense')).toHaveText('Tấn công · Smash');

  // 4. Reopen Smash in the editor: the moved player is saved there.
  const check = await page.context().newPage();
  await check.goto(`/play/${SEED.smash}`);
  await expect(check.getByTestId('field-svg')).toBeVisible();
  await expect(check.getByTestId('play-name')).toHaveValue('Smash');
  const after = await tokenCenter(check, 'Y');
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(20);
  await check.close();

  // 5. Back in Freestyle, change Cover 2 and save the defense as a new play; it shows up in the Playbook.
  await page.getByTestId('fs-side-defense').click();
  await dragToken(page, 'S1', 0, -40);
  await expect(page.getByTestId('fs-side-defense')).toHaveText('Phòng thủ · Cover 2 •');
  await page.getByTestId('fs-save').click();
  await expect(page.getByTestId('fs-save-dialog')).toBeVisible();
  await page.getByTestId('fs-save-new-defense').check();
  await page.getByTestId('fs-save-name-defense').fill('E2E Cover 2 copy');
  await page.getByTestId('fs-save-confirm').click();
  await expect(page.getByTestId('fs-save-dialog')).toHaveCount(0);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'E2E Cover 2 copy', exact: true })).toBeVisible();
  // The original Cover 2 stays as it was.
  await expect(page.getByRole('heading', { name: 'Cover 2', exact: true })).toBeVisible();
});
