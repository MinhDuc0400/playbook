import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { waitSavedAfterEdit } from './fixtures';

// FR-SYNC-05..08, FR-ACC-02: two devices of one account (two browser contexts, same test user) against the real
// local API (preview server, in-memory PGlite). Each run uses its own user id: the database is shared by every
// spec and project for as long as the preview server lives.

const FOCUS_STALE_MS = 60_000; // src/sync/scheduler.ts: focus syncs only when the last attempt is older

interface Device {
  context: BrowserContext;
  page: Page;
}

async function signIn(context: BrowserContext, user: { id: string; name: string; email: string }) {
  const res = await context.request.post('/api/test/sign-in', { data: user });
  expect(res.status()).toBe(200);
}

function status(page: Page) {
  return page.getByTestId('sync-status');
}

/** The header status settles on "Đã đồng bộ" with an empty outbox. */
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

/** Back to the playbook through the nav (client-side: no reload, so no app-start sync). */
async function toPlaybook(page: Page): Promise<void> {
  await page.getByTestId('nav-playbook').click();
  await expect(page.getByTestId('filter-side')).toBeVisible();
}

/** Open a play from its card (client-side) and rename it; waits for the editor's auto-save. */
async function rename(page: Page, playId: string, name: string): Promise<void> {
  await page.getByTestId(`card-open-${playId}`).click();
  await expect(page.getByTestId('editor-page')).toBeVisible();
  await page.getByTestId('play-name').fill(name);
  await waitSavedAfterEdit(page);
  await toPlaybook(page);
}

async function names(page: Page): Promise<string[]> {
  return page.locator('article[data-testid^="card-"] h3').allTextContents();
}

test('22 sync: two devices of one account', async ({ browser }) => {
  test.setTimeout(180_000);
  const id = `e2e-sync-${crypto.randomUUID()}`;
  const user = { id, name: 'Sync Coach', email: `${id}@example.com` };

  const a: Device = { context: await browser.newContext(), page: undefined as unknown as Page };
  const b: Device = { context: await browser.newContext(), page: undefined as unknown as Page };
  try {
    // --- First sign-in on A: the sample plays move into the personal space ("Của tôi") and are pushed.
    await signIn(a.context, user);
    a.page = await a.context.newPage();
    await a.page.goto('/');
    await expect(a.page.getByTestId('account-menu')).toBeVisible();
    const me = (await (await a.context.request.get('/api/me')).json()) as {
      spaces: { id: string; kind: string }[];
    };
    const personal = me.spaces.find((s) => s.kind === 'personal')?.id;
    expect(personal).toBeTruthy();
    await expect.poll(() => a.page.evaluate(() => localStorage.getItem('flagbook.space'))).toBe(personal);
    await expect(card(a.page, 'Mesh')).toBeVisible();
    await waitSynced(a.page);
    const meshId = await cardId(a.page, 'Mesh');
    expect(meshId.startsWith('seed-')).toBe(false); // sample ids are re-keyed for the account
    const serverPlays = (await pullAll(a)).filter((r) => r.kind === 'play' && r.spaceId === personal);
    expect(serverPlays.map((r) => r.data?.name)).toEqual(
      expect.arrayContaining(['Mesh', 'Smash', 'Cover 2']),
    );
    expect(serverPlays.map((r) => r.id)).toContain(meshId);

    // --- B signs in (second device, own sample plays): the merge question; B leaves its samples out.
    await signIn(b.context, user);
    b.page = await b.context.newPage();
    await b.page.clock.install(); // real timers keep running; lets the test age the last sync attempt
    await b.page.goto('/');
    await b.page.getByRole('button', { name: 'Bỏ dữ liệu trên máy này' }).click();
    await expect.poll(() => b.page.evaluate(() => localStorage.getItem('flagbook.space'))).toBe(personal);
    await expect(b.page.getByTestId(`card-${meshId}`)).toBeVisible();
    await expect(b.page.getByTestId('card-seed-off-mesh')).toHaveCount(0);
    await waitSynced(b.page);
    expect((await names(b.page)).sort()).toEqual((await names(a.page)).sort());
    // B edits offline later without having opened the editor online: the service worker serves it (NFR-OFF-01)
    await expect
      .poll(() => b.page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 15_000 })
      .toBe(true);

    // --- A renames a play; B shows the new name after a window focus (last attempt over 60 s ago).
    await rename(a.page, meshId, 'Mesh Rename');
    await waitSynced(a.page);
    await b.page.clock.fastForward(FOCUS_STALE_MS + 5_000);
    await b.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(card(b.page, 'Mesh Rename')).toBeVisible({ timeout: 20_000 });
    await expect(card(b.page, 'Mesh')).toHaveCount(0);

    // --- A goes offline and edits: the change waits; back online, it is pushed and B gets it.
    await a.context.setOffline(true);
    await rename(a.page, meshId, 'Mesh Offline');
    await expect(status(a.page)).toHaveText('Offline · 1 thay đổi chờ', { timeout: 20_000 });
    await a.context.setOffline(false);
    await waitSynced(a.page);
    await b.context.setOffline(true); // B's own `online` event pulls
    await b.context.setOffline(false);
    await expect(card(b.page, 'Mesh Offline')).toBeVisible({ timeout: 20_000 });

    // --- Both edit the same play offline, then come online: one side keeps its edit as a "(xung đột)" copy.
    await a.context.setOffline(true);
    await b.context.setOffline(true);
    await rename(a.page, meshId, 'Mesh A');
    await rename(b.page, meshId, 'Mesh B');
    await a.context.setOffline(false);
    await waitSynced(a.page);
    await b.context.setOffline(false);
    await waitSynced(b.page);
    // A pulls what B pushed (its conflict copy) on its next `online` event
    await a.context.setOffline(true);
    await a.context.setOffline(false);
    for (const page of [a.page, b.page]) {
      await expect(card(page, 'Mesh A')).toBeVisible({ timeout: 20_000 });
      await expect(card(page, 'Mesh B (xung đột)')).toBeVisible({ timeout: 20_000 });
      expect(await cardId(page, 'Mesh A')).toBe(meshId);
    }
    expect((await names(a.page)).sort()).toEqual((await names(b.page)).sort());

    // Lost-response dedupe relies on this: each synced play reads back from the server exactly as the device
    // holds it (editor-saved, conflict copy and pulled records alike), up to key order.
    const server = new Map((await pullAll(a)).map((r) => [r.id, r]));
    for (const device of [a, b]) {
      const mine = (await devicePlays(device.page)).filter((p) => p.spaceId === personal);
      expect(mine.length).toBeGreaterThan(5);
      for (const p of mine) {
        const r = server.get(p.id);
        expect(r?.version, p.id).toBe(p.version);
        expect(canonical(r?.data), p.id).toBe(canonical(withoutMeta(p)));
      }
    }
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

type Stored = Record<string, unknown> & { id: string; spaceId?: string; version?: number };
interface PulledRecord {
  id: string;
  kind: string;
  spaceId: string;
  version: number;
  data: (Record<string, unknown> & { name?: string }) | null;
}

/** Every play stored on the device (IndexedDB `flagbook`, all spaces). */
async function devicePlays(page: Page): Promise<Stored[]> {
  return page.evaluate(
    () =>
      new Promise<Stored[]>((resolve, reject) => {
        const open = indexedDB.open('flagbook');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('plays', 'readonly').objectStore('plays').getAll();
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result as Stored[]);
          };
        };
      }),
  );
}

/** Everything the server holds for the signed-in user (a pull from no cursors, at the device's schemaVersion). */
async function pullAll(device: Device): Promise<PulledRecord[]> {
  const schemaVersion = (await devicePlays(device.page)).find(
    (p) => typeof p.schemaVersion === 'number',
  )?.schemaVersion;
  const res = await device.context.request.post('/api/sync/pull', { data: { schemaVersion, cursors: {} } });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { records: PulledRecord[] }).records;
}

/** JSON with sorted keys and undefined members dropped: key order is not data (jsonb reorders keys). */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : x,
  );
}

const META_KEYS = ['spaceId', 'createdBy', 'originId', 'version', 'syncError'];
function withoutMeta(rec: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !META_KEYS.includes(k)));
}

test.describe('routed API answers', () => {
  // Playwright's request routing misses fetches of a page a service worker controls (seen in WebKit); its docs
  // advise blocking service workers when routing.
  test.use({ serviceWorkers: 'block' });

  test('22 sync: an outdated app asks for a reload and keeps its changes', async ({ page, context }) => {
    const id = `e2e-sync-${crypto.randomUUID()}`;
    await signIn(context, { id, name: 'Old App', email: `${id}@example.com` });
    await page.goto('/');
    // first sign-in done: the samples are in the personal space (re-keyed) and pushed
    const me = (await (await context.request.get('/api/me')).json()) as {
      spaces: { id: string; kind: string }[];
    };
    const personal = me.spaces.find((s) => s.kind === 'personal')?.id;
    await expect.poll(() => page.evaluate(() => localStorage.getItem('flagbook.space'))).toBe(personal);
    await expect(page.getByTestId('card-seed-off-mesh')).toHaveCount(0);
    await expect(card(page, 'Mesh')).toBeVisible();
    await waitSynced(page);
    const meshId = await cardId(page, 'Mesh');

    // the deployment moved to a newer schema: every sync call answers 426
    const refuse = (status: number, body: object) => (route: import('@playwright/test').Route) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await context.route('**/api/sync/*', refuse(426, { error: 'update-required' }));
    await rename(page, meshId, 'Mesh Later');
    await expect(status(page)).toHaveText('Cần tải lại', { timeout: 20_000 });
    await expect(status(page)).toHaveAttribute('data-pending', '1');
    await expect(page.getByTestId('sync-notice')).toHaveText(/Có bản mới, tải lại để đồng bộ/);

    // the server is older than the app (409 server-outdated): a sync error with a server hint, change still kept
    await context.unroute('**/api/sync/*');
    await context.route('**/api/sync/*', refuse(409, { error: 'conflict', message: 'server-outdated' }));
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(status(page)).toHaveText('Lỗi đồng bộ (máy chủ cũ)', { timeout: 20_000 });
    await expect(status(page)).toHaveAttribute('data-pending', '1');

    // fixed server: the kept change goes up
    await context.unroute('**/api/sync/*');
    await context.setOffline(true);
    await context.setOffline(false);
    await waitSynced(page);
    const server = (await pullAll({ context, page })).find((r) => r.id === meshId);
    expect(server?.data?.name).toBe('Mesh Later');
  });
});
