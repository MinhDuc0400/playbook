import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// FR-SHR-01..04: share links against the real local API (preview server, in-memory PGlite). The owner shares two plays
// from the playbook (Simple mode, D-26 amendment); a fresh browser (no cookies, no storage) opens the link: the plays
// show, nothing local is opened or registered. The owner revokes in Settings; the link is gone. Install sharing is
// gone with Install (D-81). Each run uses its own user ids: the database is shared by every spec and project for as
// long as the preview server lives.
//
// SHARE_SCREENSHOT_DIR=<dir> saves one screenshot of the viewer per browser project.

// A long flow: a wrong step should fail at that step, not at the test timeout.
test.use({ actionTimeout: 20_000 });

/** Uncaught errors of every page in the run. */
const pageErrors: string[] = [];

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

async function screenshot(page: Page, name: string, project: string): Promise<void> {
  const dir = process.env.SHARE_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/share-${name}-${project}.png`, fullPage: true });
}

test('24 share: plays link opens for anyone, owner revokes', async ({ browser }, info) => {
  test.setTimeout(300_000);
  pageErrors.length = 0;
  const ownerUser = user('owner', 'Owner Coach');

  const ownerContext = await browser.newContext();
  const viewerContext = await browser.newContext(); // a stranger: no cookies, no storage
  try {
    await signIn(ownerContext, ownerUser);
    const owner = await firstLoad(ownerContext);
    const viewer = await viewerContext.newPage();
    viewer.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));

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
    await ownerContext.close();
  }
});
