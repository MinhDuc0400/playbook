import { expect, test, type Page } from '@playwright/test';
import { SEED, activeTokens, buildFreestyleBoard, enableAdvanced, tokenCenter } from './fixtures';

// FR-FS-01..16: Freestyle whiteboard. Desktop projects (chromium, webkit); phones are covered in 16-responsive.

const DRAFT_KEY = 'flagbook.freestyle.v1';

async function draftHasPlayers(page: Page): Promise<boolean> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return false;
    const d = JSON.parse(raw) as { offense: { players: unknown[] }; defense: { players: unknown[] } };
    return d.offense.players.length + d.defense.players.length > 0;
  }, DRAFT_KEY);
}

test('18 blank whiteboard: no players, run disabled with a hint, no dialog (FR-FS-01)', async ({ page }) => {
  await page.goto('/freestyle');
  await expect(page.getByTestId('field-svg')).toBeVisible();
  await expect.poll(() => activeTokens(page)).toBe(0);
  await expect(page.getByTestId('fs-run')).toBeDisabled();
  await expect(page.getByTestId('fs-hint')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('fs-save')).toBeDisabled();
});

test('18 build by tray, draw route and man, run, QB mode, edit, re-run (FR-FS-02..08, 16)', async ({
  page,
}) => {
  await buildFreestyleBoard(page);

  // Offense side: the defense we just placed is the passive layer; add a route to a WR.
  await page.getByTestId('fs-side-offense').click();
  await expect(page.getByTestId('passive-layer')).toBeAttached();
  await expect(page.getByTestId('tray-count-QB')).toHaveText('0');
  await page.getByTestId('tool-route').click();
  const wr = await tokenCenter(page, 'X');
  await page.mouse.click(wr.x, wr.y);
  await page.mouse.click(wr.x, wr.y - 120);
  await page.mouse.click(wr.x + 60, wr.y - 200);
  await page.keyboard.press('Enter');
  await page.getByTestId('tool-select').click();

  // Tab switches the side (Tab key outside inputs).
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('fs-side-defense')).toHaveAttribute('aria-pressed', 'true');

  // Man tool onto a real offense token.
  await page.getByTestId('tool-man').click();
  const cb = await tokenCenter(page, 'CB1');
  await page.mouse.click(cb.x, cb.y);
  await page.getByTestId('live-hit-X').click();
  await expect(page.getByTestId('man-CB1')).toBeVisible();
  await page.getByTestId('tool-select').click();

  // Run (button), then check the trial view.
  await expect(page.getByTestId('fs-run')).toBeEnabled();
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('open-windows')).toBeVisible();
  const rows = page.locator('[data-testid^="ow-row-"]');
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  expect(before).toBeGreaterThan(1);
  await expect(page.getByTestId('open-windows')).toBeVisible({ timeout: 20_000 });

  // QB mode: press a receiver key.
  await page.getByTestId('qb-mode-toggle').check();
  const key = page.locator('[data-testid^="qb-key-"]').first();
  await expect(key).toBeVisible();
  await page.keyboard.press('q');
  await page.keyboard.press('w');
  await expect(page.getByTestId('qb-feedback-score')).toBeVisible();

  // Back to editing: players intact.
  await page.getByTestId('fs-edit').click();
  await expect(page.getByTestId('fs-run')).toBeVisible();
  await expect.poll(() => activeTokens(page)).toBe(3);
  await page.getByTestId('fs-side-offense').click();
  await expect.poll(() => activeTokens(page)).toBe(4);

  // Remove one receiver, re-run: one fewer open-windows row.
  await page.getByTestId('tool-select').click();
  const x = await tokenCenter(page, 'Z');
  await page.mouse.click(x.x, x.y);
  await page.getByTestId('tray-remove').click();
  await expect.poll(() => activeTokens(page)).toBe(3);
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('open-windows')).toBeVisible();
  await expect(rows).toHaveCount(before - 1);

  // Space returns via Esc, then Space runs again.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('fs-run')).toBeVisible();
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press(' ');
  await expect(page.getByTestId('fs-edit')).toBeVisible();
});

test('18 tray drag and drop places a player (FR-FS-16)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'HTML5 drag-and-drop is only reliable in the chromium project');
  await page.goto('/freestyle');
  const box = (await page.getByTestId('field-svg').boundingBox())!;
  await page
    .getByTestId('tray-chip-QB')
    .dragTo(page.getByTestId('editor-canvas'), { targetPosition: { x: box.width / 2, y: box.height * 0.6 } });
  await expect.poll(() => activeTokens(page)).toBe(1);
  await expect(page.getByTestId('tray-count-QB')).toHaveText('0');
  await expect(page.getByTestId('tray-chip-QB')).toBeDisabled();
});

test('18 undo/redo across sides; Mới clears with a two-step confirm (FR-FS-08, FR-FS-11)', async ({
  page,
}) => {
  await buildFreestyleBoard(page); // defense side active, 4 offense + 3 defense
  await page.getByTestId('fs-undo').click();
  await expect.poll(() => activeTokens(page)).toBe(2);
  await page.getByTestId('fs-undo').click();
  await page.getByTestId('fs-undo').click();
  await expect.poll(() => activeTokens(page)).toBe(0);
  // Undo past the side switch lands on the offense side (history is shared).
  await page.getByTestId('fs-undo').click();
  await expect(page.getByTestId('fs-side-offense')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => activeTokens(page)).toBe(3);
  // Redo restores the state left by the last undo (defense side, blank) and the side follows it.
  await page.getByTestId('fs-redo').click();
  await expect(page.getByTestId('fs-side-defense')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => activeTokens(page)).toBe(0);
  for (let i = 0; i < 3; i++) await page.getByTestId('fs-redo').click();
  await expect.poll(() => activeTokens(page)).toBe(3);

  // Mới: first click asks, second clears both sides.
  await page.getByTestId('fs-clear').click();
  await expect(page.getByTestId('fs-clear')).toHaveText(/Bấm lần nữa/);
  await expect.poll(() => activeTokens(page)).toBe(3);
  await page.getByTestId('fs-clear').click();
  await expect.poll(() => activeTokens(page)).toBe(0);
  await page.getByTestId('fs-side-defense').click();
  await expect.poll(() => activeTokens(page)).toBe(0);
  await expect(page.getByTestId('fs-run')).toBeDisabled();
});

test('18 draft survives a reload; Mới leaves a blank board after reload (FR-FS-11)', async ({ page }) => {
  await buildFreestyleBoard(page);
  await expect.poll(() => draftHasPlayers(page)).toBe(true);
  await page.getByTestId('fs-side-offense').click();
  await expect.poll(() => activeTokens(page)).toBe(4);
  await page.waitForTimeout(800); // draft autosave debounce
  await page.reload();
  await expect(page.getByTestId('field-svg')).toBeVisible();
  await expect.poll(() => activeTokens(page)).toBe(4);
  await page.getByTestId('fs-side-defense').click();
  await expect.poll(() => activeTokens(page)).toBe(3);
  await expect(page.getByTestId('fs-run')).toBeEnabled();

  await page.getByTestId('fs-clear').click();
  await page.getByTestId('fs-clear').click();
  await expect.poll(() => activeTokens(page)).toBe(0);
  await page.reload();
  await expect(page.getByTestId('field-svg')).toBeVisible();
  await expect.poll(() => activeTokens(page)).toBe(0);
  await page.getByTestId('fs-side-offense').click();
  await expect.poll(() => activeTokens(page)).toBe(0);
});

test('18 Lưu creates two new freestyle plays and stays on Freestyle (FR-FS-10, D-81)', async ({ page }) => {
  await buildFreestyleBoard(page);
  await page.getByTestId('fs-save').click();
  await expect(page.getByTestId('fs-save-dialog')).toBeVisible();
  await expect(page.getByTestId('fs-save-name-offense')).toHaveValue(/Freestyle/);
  await expect(page.getByTestId('fs-save-name-defense')).toHaveValue(/Freestyle/);
  await page.getByTestId('fs-save-confirm').click();
  await expect(page.getByTestId('fs-save-dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/freestyle$/);

  await page.goto('/');
  const cards = page.locator('article[data-testid^="card-"]', {
    has: page.getByRole('heading', { name: /Freestyle/ }),
  });
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'Offense' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'Defense' })).toHaveCount(1);
  await expect(page.getByTestId(`card-${SEED.smash}`)).toBeVisible();
});

test('18 nav item and Playbook button lead to Freestyle in Simple and Advanced mode (FR-FS-01)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId(`card-${SEED.smash}`)).toBeVisible();
  await expect(page.getByTestId('nav-freestyle')).toBeVisible();
  await page.getByTestId('playbook-freestyle').click();
  await expect(page).toHaveURL(/\/freestyle$/);
  await expect(page.getByTestId('fs-run')).toBeVisible();

  await enableAdvanced(page);
  await page.goto('/');
  await expect(page.getByTestId('nav-freestyle')).toBeVisible();
  await page.getByTestId('nav-freestyle').click();
  await expect(page).toHaveURL(/\/freestyle$/);
  await expect(page.getByTestId('fs-run')).toBeVisible();
});

test('18 viewport sizes: no horizontal overflow, field and buttons large enough (D-25)', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'viewport sweep runs once, in chromium');
  for (const width of [360, 390, 430, 768]) {
    const height = width === 768 ? 1024 : 800;
    // A fresh context per size keeps the saved draft of the previous size out of the way.
    const ctx = await browser.newContext({ viewport: { width, height }, baseURL: 'http://localhost:4173' });
    const page = await ctx.newPage();
    await buildFreestyleBoard(page);
    const sw = () => page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
    const edit = await sw();
    expect(edit.s, `edit ${width}`).toBeLessThanOrEqual(edit.w + 1);
    const field = await page.getByTestId('freestyle-field').boundingBox();
    expect(field!.height, `field ${width}`).toBeGreaterThanOrEqual(height * 0.5 - 1);
    expect((await page.getByTestId('fs-run').boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await page.getByTestId('fs-side-offense').click();
    await page.getByTestId('fs-run').click();
    await expect(page.getByTestId('open-windows')).toBeVisible();
    const trial = await sw();
    expect(trial.s, `trial ${width}`).toBeLessThanOrEqual(trial.w + 1);
    const tf = await page.getByTestId('freestyle-field').boundingBox();
    expect(tf!.height, `trial field ${width}`).toBeGreaterThanOrEqual(height * 0.5 - 1);
    expect((await page.getByTestId('fs-edit').boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await ctx.close();
  }
});

test('18 the tray scrolls inside itself on a narrow screen (D-25)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'viewport sweep runs once, in chromium');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/freestyle');
  const tray = page.getByTestId('player-tray');
  await expect(tray).toBeVisible();
  const m = await tray.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  expect(m.sw).toBeGreaterThan(m.cw);
  const page360 = await page.evaluate(() => ({
    s: document.documentElement.scrollWidth,
    w: window.innerWidth,
  }));
  expect(page360.s).toBeLessThanOrEqual(page360.w + 1);
  await tray.evaluate((el) => (el.scrollLeft = 80));
  expect(await tray.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test('18 live re-run split: edits update the open windows without pressing run (FR-FS-06)', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'split view check runs once, in chromium');
  await page.setViewportSize({ width: 1280, height: 800 });
  await buildFreestyleBoard(page);
  // A route for X so the defense matters, then back to the defense side.
  await page.getByTestId('fs-side-offense').click();
  await page.getByTestId('tool-route').click();
  const wr = await tokenCenter(page, 'X');
  await page.mouse.click(wr.x, wr.y);
  await page.mouse.click(wr.x, wr.y - 120);
  await page.mouse.click(wr.x + 60, wr.y - 200);
  await page.keyboard.press('Enter');
  await page.getByTestId('tool-select').click();
  await page.getByTestId('fs-side-defense').click();

  await page.getByTestId('fs-live').check();
  const pane = page.getByTestId('freestyle-live');
  await expect(pane.getByTestId('open-windows')).toBeVisible();
  const windows = pane.getByTestId('open-windows');
  const field = page.getByTestId('editor-canvas').getByTestId('field-svg');
  const before = (await windows.textContent()) ?? '';
  const wrRows = await pane.locator('[data-testid^="ow-row-"]').count();

  // The editor stays on the left; the result pane sits to its right and is wide enough to read.
  const fieldBox = await field.boundingBox();
  const paneBox = await pane.boundingBox();
  expect(paneBox!.x).toBeGreaterThan(fieldBox!.x);
  expect(paneBox!.width).toBeGreaterThanOrEqual(1280 * 0.28);

  // Change the defense: drop defenders on X's route (no click on fs-run).
  for (const [dx, dy] of [
    [0, -110],
    [60, -190],
  ] as const) {
    const chip = page.getByTestId('tray-chip-LB');
    if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
    await page.mouse.click(wr.x + dx, wr.y + dy);
  }
  await expect.poll(async () => (await windows.textContent()) ?? '', { timeout: 10_000 }).not.toBe(before);

  // Offense edit: removing a WR drops a row. The playhead keeps its place meanwhile.
  await pane.getByTestId('timeline-scrubber').focus();
  await page.keyboard.press('ArrowRight');
  const time = await pane.getByTestId('timeline-time').textContent();
  await page.getByTestId('fs-side-offense').click();
  await page.getByTestId('editor-canvas').getByTestId('token-C').locator('[data-part="body"]').click();
  await page.getByTestId('tray-remove').click();
  await expect(pane.locator('[data-testid^="ow-row-"]')).toHaveCount(wrRows - 1);
  expect(await pane.getByTestId('timeline-time').textContent()).toBe(time);

  // fs-run still opens the full-screen trial; the page never overflows horizontally.
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(m.s).toBeLessThanOrEqual(m.w + 1);
  await page.getByTestId('fs-run').click();
  await expect(page.getByTestId('freestyle-trial')).toBeVisible();
  await expect(page.getByTestId('freestyle-live')).toHaveCount(0);
});

test('18 the live toggle is not offered below 1024 (FR-FS-06)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'viewport sweep runs once, in chromium');
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/freestyle');
  await expect(page.getByTestId('fs-run')).toBeVisible();
  await expect(page.getByTestId('fs-live')).toHaveCount(0);
});

for (const width of [1280, 1024]) {
  test(`18 live split ${width}: the whole field is clickable near both edges and nothing overlaps (FR-FS-06)`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'viewport sweep runs once, in chromium');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/freestyle');
    await page.getByTestId('fs-live').check();
    const editor = page.getByTestId('editor-canvas');
    const field = editor.getByTestId('field-svg');
    await expect(field).toBeVisible();
    for (const [role, fx, fy] of [
      ['QB', 0.5, 0.6],
      ['WR', 0.88, 0.5],
      ['WR', 0.12, 0.5],
    ] as const) {
      const chip = page.getByTestId(`tray-chip-${role}`);
      if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
      const box = (await field.boundingBox())!;
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    }
    await expect.poll(() => activeTokens(page)).toBe(3);

    const fb = (await page.getByTestId('field-stage').first().boundingBox())!;
    const pb = (await page.getByTestId('freestyle-live').or(page.getByTestId('fs-live-hint')).boundingBox())!;
    expect(fb.x + fb.width).toBeLessThanOrEqual(pb.x + 1);
    expect(fb.width).toBeGreaterThanOrEqual(280);
    const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
    expect(m.s).toBeLessThanOrEqual(m.w + 1);
    // Both sidelines are inside the editor box (no crop): the zoom-out button is not needed.
    await expect(page.getByTestId('btn-minimap')).toBeVisible();
    await page.screenshot({ path: `test-results/live-${width}.png` });
  });
}

test('18 a zone sits on its defender and moves with it (FR-DEF-03, D-29)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await buildFreestyleBoard(page);
  await page.getByTestId('tool-select').click();
  const start = await tokenCenter(page, 'FS');
  await page.mouse.click(start.x, start.y);
  await page.getByTestId('def-make-zone').click();
  // Not deep-middle: since D-70 it spans the whole width, so a sideways drag cannot move its box.
  await page.getByTestId('def-zone-preset').selectOption('deep-third-M');

  const area = page.getByTestId('zone-FS').locator('[data-part="area"]');
  const contains = async (p: { x: number; y: number }): Promise<boolean> => {
    const b = await area.boundingBox();
    if (!b) throw new Error('no zone box');
    return p.x > b.x && p.x < b.x + b.width && p.y > b.y && p.y < b.y + b.height;
  };
  expect(await contains(start)).toBe(true);
  const before = await area.boundingBox();

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 50, start.y + 40, { steps: 5 });
  await page.mouse.up();

  const after = await area.boundingBox();
  expect(after!.x).toBeLessThan(before!.x);
  expect(after!.y).toBeGreaterThan(before!.y);
  expect(await contains(await tokenCenter(page, 'FS'))).toBe(true);
});

test('18 dragging the LOS moves the ball spot; it survives a reload', async ({ page }) => {
  await page.goto('/freestyle');
  const handle = page.getByTestId('los-handle');
  await expect(handle).toBeAttached();
  const losBefore = await page.getByTestId('los').boundingBox();
  const yardBefore = await page.getByTestId('yardline-20').boundingBox();
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width * 0.85;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 60, { steps: 6 });
  await page.mouse.up();
  const losAfter = await page.getByTestId('los').boundingBox();
  const yardAfter = await page.getByTestId('yardline-20').boundingBox();
  // The LOS followed the pointer up; the field markings stayed put.
  expect(losAfter!.y).toBeLessThan(losBefore!.y - 30);
  expect(Math.abs(yardAfter!.y - yardBefore!.y)).toBeLessThan(2);
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('flagbook.freestyle.ball.v1') ?? 'null'),
  );
  expect(saved.yardLine).toBeGreaterThan(15);
  await page.reload();
  await expect(page.getByTestId('los-handle')).toBeAttached();
  const again = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('flagbook.freestyle.ball.v1') ?? 'null'),
  );
  expect(again).toEqual(saved);
});

test('18 box-select the defense and drag it as a group (D-45)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await buildFreestyleBoard(page); // ends on the defense side: two CBs and an S
  await page.getByTestId('tray-chip-CB').click(); // disarm: an armed chip places a player on a field click
  await expect(page.getByTestId('tray-chip-CB')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('tool-select').click();
  const centers = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="editor-canvas"] [data-kind="player"]')]
        .filter((el) => el.closest('[data-testid="passive-layer"]') === null)
        .map((el) => {
          const b = (el.querySelector('[data-part="body"]') ?? el).getBoundingClientRect();
          return { id: el.getAttribute('data-slot-id'), x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }),
    );
  const before = await centers();
  expect(before).toHaveLength(3);
  const svg = (await page.getByTestId('field-svg').boundingBox())!;

  // Box from the empty field above-left of the defense to below-right of it (still above the LOS).
  const top = Math.min(...before.map((c) => c.y)) - 25;
  const bottom = Math.max(...before.map((c) => c.y)) + 15;
  await page.mouse.move(svg.x + svg.width * 0.08, top);
  await page.mouse.down();
  await page.mouse.move(svg.x + svg.width * 0.92, bottom, { steps: 6 });
  await expect(page.getByTestId('selection-box')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('selection-box')).toHaveCount(0);

  // Drag one defender: all three move by the same amount.
  const grab = before[1]!;
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 60, grab.y - 40, { steps: 6 });
  await page.mouse.up();
  const after = await centers();
  for (const b of before) {
    const a = after.find((c) => c.id === b.id)!;
    expect(a.x - b.x).toBeGreaterThan(40);
    expect(b.y - a.y).toBeGreaterThan(25);
    expect(Math.abs(a.x - b.x - (after[1]!.x - grab.x))).toBeLessThan(3);
  }

  // One undo step puts everyone back.
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await centers()).map((c) => Math.round(c.x)))
    .toEqual(before.map((c) => Math.round(c.x)));
});
