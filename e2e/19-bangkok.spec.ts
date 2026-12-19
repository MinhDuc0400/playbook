import { expect, test } from '@playwright/test';
import { playToEnd, tokenCenter } from './fixtures';

// D-40..D-42: the Bunch Killer (Bangkok) plays ship ready-made and runs.
const OFFENSE = 'seed-off-bunch-tight';
const RUSH = 'seed-def-bangkok-rush';

test('19 Bunch Killer plays are seeded, run in Freestyle, the editor shows the Bunch Killer lanes and template', async ({
  page,
}) => {
  // Install hidden (D-81): the seeded Bangkok install is not shown; its plays are reached through Freestyle.
  await page.goto(`/freestyle?offense=${OFFENSE}&defense=${RUSH}`);
  await expect(page.getByTestId('fs-side-offense')).toContainText('Bunch');
  await expect(page.getByTestId('fs-side-defense')).toContainText('Bunch Killer (Bangkok) Rush');
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('matchup-field')).toBeVisible();
  await expect(page.getByTestId('open-windows')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('matchup-sim-error')).toHaveCount(0);
  await playToEnd(page);

  await page.goto('/play/seed-def-bangkok-rush');
  await expect(page.getByTestId('editor-page')).toBeVisible();
  await expect(page.getByTestId('play-name')).toHaveValue('Zone: Bunch Killer (Bangkok) Rush');
  // D-51: LB and S have zones (their areas), so only the two lines beside the zone-less corners are drawn.
  await expect(page.getByTestId('area-lane-boundary')).toHaveCount(2);
  const cb1 = await tokenCenter(page, 'CB1');
  await page.mouse.click(cb1.x, cb1.y);
  await expect(page.getByTestId('rule-template')).toHaveValue('corner');
});
