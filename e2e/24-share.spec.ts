import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createMatchup, enableAdvanced, waitSavedAfterEdit } from './fixtures';

// FR-SHR-01..04: share links against the real local API (preview server, in-memory PGlite). A member shares an
// install of a team whose matchup uses a lineup of named athletes; a fresh browser (no cookies, no storage) opens
// the link: slides play, nothing local is opened or registered, and no athlete name reaches the page or the
// response. The owner revokes; the link is gone. The owner also shares plays from the playbook (Simple mode,
// D-26 amendment) and revokes that link from Settings. Each run uses its own user ids: the database is shared by
// every spec and project for as long as the preview server lives.
//
// SHARE_SCREENSHOT_DIR=<dir> saves one screenshot of each viewer (plays, install) per browser project.

// A long flow: a wrong step should fail at that step, not at the test timeout.
test.use({ actionTimeout: 20_000 });

/** Uncaught errors of every page in the run. */
const pageErrors: string[] = [];

// Distinctive names: if any of them shows up in a public page or response, it is a leak.
const ATHLETES = ['Quentin Zarkovsky', 'Ximena Thornbury'];
const LINEUP = 'Vexillum Lineup';
const GONE = 'Link không còn hiệu lực';

interface User {
  id: string;
  name: string;
  email: string;
}

function user(role: string, name: string): User {
  const id = `e2e-share-${role}-${crypto.randomUUID()}`;
  return { id, name, email: `${id}@example.com` };
}

async function signIn(context: BrowserContext, u: User): Promise<void> {
  const res = await context.request.post('/api/test/sign-in', { data: u });
  expect(res.status()).toBe(200);
}

function status(page: Page) {
  return page.getByTestId('sync-status');
}

async function waitSynced(page: Page): Promise<void> {
  await expect(status(page)).toHaveText('Đã đồng bộ', { timeout: 20_000 });
  await expect(status(page)).toHaveAttribute('data-pending', '0', { timeout: 20_000 });
}

/** The play card whose title is exactly `name`. */
function card(page: Page, name: string) {
  return page.locator('article[data-testid^="card-"]', {
    has: page.getByRole('heading', { name, exact: true }),
  });
}

async function cardId(page: Page, name: string): Promise<string> {
  const id = await card(page, name).getAttribute('data-testid');
  if (!id) throw new Error(`no card ${name}`);
  return id.slice('card-'.length);
}

function switcher(page: Page) {
  return page.getByTestId('space-switcher');
}

async function chooseSpace(page: Page, label: string): Promise<void> {
  await switcher(page).selectOption({ label });
  await expect(page.getByTestId('filter-side')).toBeVisible();
}

async function personalSpaceOf(context: BrowserContext): Promise<string> {
  const me = (await (await context.request.get('/api/me')).json()) as {
    spaces: { id: string; kind: string }[];
  };
  const id = me.spaces.find((s) => s.kind === 'personal')?.id;
  if (!id) throw new Error('no personal space');
  return id;
}

/** First load after sign-in: the samples move into "Của tôi" (re-keyed) and are pushed. */
async function firstLoad(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));
  await page.goto('/');
  await expect(page.getByTestId('account-menu')).toBeVisible();
  const personal = await personalSpaceOf(context);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('flagbook.space'))).toBe(personal);
  await expect(card(page, 'Mesh')).toBeVisible();
  await waitSynced(page);
  return page;
}

/** Every lineup id on the device (to check none reaches the link). */
async function deviceLineupIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('flagbook');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('lineups', 'readonly').objectStore('lineups').getAllKeys();
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result.map(String));
          };
        };
      }),
  );
}

/** "Tạo link" in the open share dialog; returns the `/s/<id>` path. */
async function createLinkInDialog(page: Page, title: string): Promise<string> {
  const dialog = page.getByRole('dialog', { name: 'Chia sẻ link' });
  await expect(dialog.getByText('Ghi chú sẽ hiện trong link')).toBeVisible();
  await expect(dialog.getByLabel('Tên link')).toHaveValue(title);
  await dialog.getByRole('button', { name: 'Tạo link' }).click();
  const url = dialog.getByLabel('Link chia sẻ');
  await expect(url).toHaveValue(/\/s\/[A-Za-z0-9_-]{21}$/, { timeout: 20_000 });
  const path = new URL(await url.inputValue()).pathname;
  await dialog.getByText('Đóng', { exact: true }).click(); // the footer button, not the × (same label)
  return path;
}

/** No app around the viewer: no sign-in prompt, account, space switcher, nav or sync status. */
async function expectNoAppChrome(page: Page): Promise<void> {
  for (const id of ['account-sign-in', 'account-menu', 'space-switcher', 'nav-playbook', 'sync-status']) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  await expect(page.getByText('Đăng nhập', { exact: false })).toHaveCount(0);
}

/** The viewer opened nothing local: no `flagbook` IndexedDB and no service worker registration. */
async function expectNothingLocal(page: Page): Promise<void> {
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs).not.toContain('flagbook');
  const workers = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  expect(workers).toBe(0);
}

function expectNoNames(text: string, what: string): void {
  for (const name of [...ATHLETES, LINEUP]) expect(text, `${what} holds "${name}"`).not.toContain(name);
}

async function screenshot(page: Page, name: string, project: string): Promise<void> {
  const dir = process.env.SHARE_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/share-${name}-${project}.png`, fullPage: true });
}

test('24 share: install link opens for anyone without names, owner revokes', async ({ browser }, info) => {
  test.setTimeout(300_000);
  pageErrors.length = 0;
  const ownerUser = user('owner', 'Owner Coach');
  const memberUser = user('member', 'Member Coach');
  const teamName = `Đội Share ${ownerUser.id.slice(-6)}`;

  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const viewerContext = await browser.newContext(); // a stranger: no cookies, no storage
  try {
    // --- Owner: first sign-in, a team and an invite (API: the team flow itself is spec 23).
    await signIn(ownerContext, ownerUser);
    const owner = await firstLoad(ownerContext);
    const teamRes = await ownerContext.request.post('/api/teams', { data: { name: teamName } });
    expect(teamRes.status()).toBe(201);
    const teamId = ((await teamRes.json()) as { id: string }).id;
    const inviteRes = await ownerContext.request.post(`/api/teams/${encodeURIComponent(teamId)}/invites`, {
      data: {},
    });
    expect(inviteRes.status()).toBe(201);
    const invitePath = new URL(((await inviteRes.json()) as { url: string }).url).pathname;

    // --- Member: first sign-in, joins the team through the invite page.
    await signIn(memberContext, memberUser);
    const member = await firstLoad(memberContext);
    await member.goto(invitePath);
    await member.getByRole('button', { name: `Tham gia ${teamName}` }).click();
    await expect(switcher(member)).toHaveValue(teamId);

    // --- Member copies two sample plays into the team (the team starts empty).
    await chooseSpace(member, 'Của tôi');
    const floodId = await cardId(member, 'Trips Flood');
    const cover1Id = await cardId(member, 'Cover 1');
    expect(floodId).not.toMatch(/^seed-/); // re-keyed on the first sign-in
    for (const id of [floodId, cover1Id]) {
      await member.getByTestId(`card-copy-in-${id}`).click();
      await member.getByTestId(`copy-team-${teamId}`).click();
      await expect(member.getByTestId('copy-done')).toContainText(`Đã đưa vào đội ${teamName}.`);
      await member.getByTestId('copy-close').click();
    }
    await chooseSpace(member, teamName);
    await expect(card(member, 'Trips Flood')).toBeVisible();
    await expect(card(member, 'Cover 1')).toBeVisible();
    const teamFlood = await cardId(member, 'Trips Flood');
    const teamCover1 = await cardId(member, 'Cover 1');

    // --- Member, in the team: named athletes in a lineup (Advanced mode for the roster).
    await enableAdvanced(member);
    await expect(switcher(member)).toHaveValue(teamId);
    await member.goto('/roster');
    await member.getByTestId('tab-athletes').click();
    for (const name of ATHLETES) {
      await member.getByTestId('athlete-new').click();
      await member.getByTestId('athlete-name').fill(name);
      await member.getByTestId('athlete-preset').selectOption({ label: 'Hay' });
      await member.getByTestId('athlete-save').click();
      await expect(member.getByText(name)).toBeVisible();
    }
    await member.getByTestId('tab-lineups').click();
    await member.getByTestId('lineup-new-name').fill(LINEUP);
    await member.getByTestId('lineup-new-side').selectOption('offense');
    await member.getByTestId('lineup-new-format').selectOption('5v5');
    await member.getByTestId('lineup-new-formation').selectOption({ label: 'Trips' });
    await member.getByTestId('lineup-create').click();
    await member.getByTestId('lineup-assign-Z').selectOption({ label: ATHLETES[0]! });
    await member.getByTestId('lineup-assign-Y').selectOption({ label: ATHLETES[1]! });
    await member.getByTestId('lineup-save').click();
    await expect(member.locator('[data-testid^="lineup-row-"]')).toHaveCount(1);
    const lineupIds = await deviceLineupIds(member);
    expect(lineupIds.length).toBeGreaterThan(0);

    // --- A matchup that uses the lineup, in an install.
    const matchupId = await createMatchup(member, teamFlood, teamCover1);
    await member.getByTestId('ctl-lineup-offense').selectOption({ label: LINEUP });
    await waitSavedAfterEdit(member, 'matchup-save-status');
    await member.goto('/install');
    await member.getByTestId('install-new-name').fill('Share Install');
    await member.getByTestId('install-create').click();
    await member.waitForURL(/\/install\/[^/]+$/);
    await member.getByTestId('install-add').click();
    await member.getByTestId(`picker-${matchupId}`).check();
    await member.getByTestId('picker-confirm').click();
    await expect(member.locator('[data-testid^="install-item-"]')).toHaveCount(1);
    await waitSavedAfterEdit(member, 'install-save-status');

    // --- Member shares the install (the dialog syncs and retries if the install is not pushed yet).
    await member.getByTestId('install-share').click();
    const installPath = await createLinkInDialog(member, 'Share Install');
    const shareId = installPath.slice('/s/'.length);

    // --- A stranger opens the link: slides play, no app, nothing local, no names.
    const viewer = await viewerContext.newPage();
    viewer.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));
    const apiResponse = viewer.waitForResponse((r) => new URL(r.url()).pathname === `/api/shares/${shareId}`);
    await viewer.goto(installPath);
    const res = await apiResponse;
    expect(res.status()).toBe(200);
    const body = await res.text();
    expectNoNames(body, 'the public response');
    for (const id of lineupIds) expect(body).not.toContain(id);
    expect(body).not.toContain('LineupId');
    expect(body).not.toContain('"overrides"');
    expect(body).not.toContain('"stats"');

    await expect(viewer.getByTestId('share-slides')).toBeVisible({ timeout: 20_000 });
    await expect(viewer.getByTestId('share-title')).toHaveText('Share Install');
    await expect(viewer.getByTestId('share-index')).toHaveText('1 / 1');
    await expect(viewer.getByTestId('matchup-field')).toBeVisible({ timeout: 20_000 });
    await expect(viewer.getByTestId('present-sim-error')).toHaveCount(0);
    const time = viewer.getByTestId('timeline-time');
    await expect(time).toBeVisible();
    const t0 = await time.textContent();
    await expect.poll(() => time.textContent(), { timeout: 10_000 }).not.toBe(t0); // autoplay runs
    await expectNoAppChrome(viewer);
    expectNoNames(await viewer.content(), 'the viewer page');
    await expectNothingLocal(viewer);
    await screenshot(viewer, 'install', info.project.name);

    // --- The owner revokes the member's link. The owner's link list shows only their own links (D-75 known
    // gap), so this goes through the API the list uses; the server allows it because they own the team.
    const revoke = await ownerContext.request.delete(`/api/shares/${shareId}`, {
      headers: { 'content-type': 'application/json' }, // CSRF guard: mutating calls are JSON
    });
    expect(revoke.status()).toBe(204);
    await viewer.reload();
    await expect(viewer.getByTestId('share-gone')).toHaveText(GONE);
    await expectNoAppChrome(viewer);
    await expectNothingLocal(viewer);
    expect((await viewerContext.request.get(`/api/shares/${shareId}`)).status()).toBe(404);

    // --- `/s/` and `/s/a/b` show the same message.
    for (const path of ['/s/', '/s/a/b']) {
      await viewer.goto(path);
      await expect(viewer.getByTestId('share-gone')).toHaveText(GONE);
      await expectNoAppChrome(viewer);
    }
    await expectNothingLocal(viewer);

    // --- Owner shares two plays from the playbook in Simple mode (D-26 amendment), then revokes in Settings.
    await owner.goto('/');
    await expect(switcher(owner)).toHaveValue(/.+/);
    await expect(owner.getByTestId('nav-roster')).toHaveCount(0); // still Simple mode
    const meshId = await cardId(owner, 'Mesh');
    const smashId = await cardId(owner, 'Smash');
    await owner.getByTestId('pb-select-mode').click();
    await expect(owner.getByTestId('pb-export-selected')).toHaveCount(0); // export stays Advanced-only
    await owner.getByTestId(`pb-select-${meshId}`).check();
    await owner.getByTestId(`pb-select-${smashId}`).check();
    await owner.getByTestId('pb-share-selected').click();
    const playsPath = await createLinkInDialog(owner, '2 play');
    const playsId = playsPath.slice('/s/'.length);

    await viewer.goto(playsPath);
    await expect(viewer.getByTestId('share-title')).toHaveText('2 play');
    await expect(viewer.getByTestId(`share-play-${meshId}`)).toContainText('Mesh');
    await expect(viewer.getByTestId(`share-play-${smashId}`)).toContainText('Smash');
    await expectNoAppChrome(viewer);
    await expectNothingLocal(viewer);
    await screenshot(viewer, 'plays', info.project.name);

    await owner.goto('/settings');
    const row = owner.getByTestId(`share-row-${playsId}`);
    await expect(row).toContainText('2 play');
    await row.getByRole('button', { name: 'Thu hồi' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Thu hồi link' }).click();
    await expect(row).toHaveCount(0);
    await viewer.reload();
    await expect(viewer.getByTestId('share-gone')).toHaveText(GONE);

    expect(pageErrors).toEqual([]);
  } finally {
    await viewerContext.close();
    await memberContext.close();
    await ownerContext.close();
  }
});
