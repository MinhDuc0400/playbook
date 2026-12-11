import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { waitSavedAfterEdit } from './fixtures';

// FR-TEAM-01..06: an owner and a member (two browser contexts, two test users) against the real local API
// (preview server, in-memory PGlite). Each run uses its own user ids: the database is shared by every spec and
// project for as long as the preview server lives.

/** Uncaught errors of every page in the run. */
const pageErrors: string[] = [];

interface User {
  id: string;
  name: string;
  email: string;
}

function user(role: string, name: string): User {
  const id = `e2e-team-${role}-${crypto.randomUUID()}`;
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

/** Pick a space in the header switcher (client-side: the playbook opens, no reload). */
async function chooseSpace(page: Page, label: string): Promise<void> {
  await switcher(page).selectOption({ label });
  await expect(page.getByTestId('filter-side')).toBeVisible();
}

async function toPlaybook(page: Page): Promise<void> {
  await page.getByTestId('nav-playbook').click();
  await expect(page.getByTestId('filter-side')).toBeVisible();
}

/** A pull through the device's own `online` event (no reload). */
async function nudge(context: BrowserContext): Promise<void> {
  await context.setOffline(true);
  await context.setOffline(false);
}

async function personalSpaceOf(context: BrowserContext): Promise<string> {
  const me = (await (await context.request.get('/api/me')).json()) as {
    spaces: { id: string; kind: string }[];
  };
  const id = me.spaces.find((s) => s.kind === 'personal')?.id;
  if (!id) throw new Error('no personal space');
  return id;
}

/** First load after sign-in: the samples move into "Của tôi" (empty account, no merge question) and are pushed. */
async function firstLoad(context: BrowserContext): Promise<{ page: Page; personal: string }> {
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));
  await page.goto('/');
  await expect(page.getByTestId('account-menu')).toBeVisible();
  const personal = await personalSpaceOf(context);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('flagbook.space'))).toBe(personal);
  await expect(card(page, 'Mesh')).toBeVisible();
  await waitSynced(page);
  return { page, personal };
}

interface PulledRecord {
  id: string;
  kind: string;
  spaceId: string;
  version: number;
  createdBy: string;
  originId: string | null;
  deleted: boolean;
  data: (Record<string, unknown> & { name?: string }) | null;
}

type Stored = Record<string, unknown> & { id: string; spaceId?: string; version?: number };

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

async function schemaVersionOf(page: Page): Promise<number> {
  const v = (await devicePlays(page)).find((p) => typeof p.schemaVersion === 'number')?.schemaVersion;
  if (typeof v !== 'number') throw new Error('no schemaVersion on the device');
  return v;
}

/** Every play the server holds for the signed-in user (a pull from no cursors). */
async function serverPlays(context: BrowserContext, schemaVersion: number): Promise<PulledRecord[]> {
  const res = await context.request.post('/api/sync/pull', { data: { schemaVersion, cursors: {} } });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { records: PulledRecord[] }).records.filter(
    (r) => r.kind === 'play' && !r.deleted,
  );
}

const META_KEYS = ['spaceId', 'createdBy', 'originId', 'version', 'syncError'];

test('23 teams: owner and member', async ({ browser }) => {
  test.setTimeout(240_000);
  pageErrors.length = 0;
  const ownerUser = user('owner', 'Owner Coach');
  const memberUser = user('member', 'Member Coach');
  const teamName = `Đội E2E ${ownerUser.id.slice(-6)}`;

  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  try {
    // --- Owner: first sign-in, then "+ Tạo đội" in the switcher; the new team becomes the active space.
    await signIn(ownerContext, ownerUser);
    const { page: owner, personal: ownerPersonal } = await firstLoad(ownerContext);
    const schemaVersion = await schemaVersionOf(owner);
    const ownerMeshId = await cardId(owner, 'Mesh');
    await switcher(owner).selectOption({ label: '+ Tạo đội' });
    const create = owner.getByRole('dialog');
    await create.getByLabel('Tên đội').fill(teamName);
    await create.getByRole('button', { name: 'Tạo đội' }).click();
    await owner.waitForURL(/\/team\/[^/]+$/);
    await expect(owner.getByTestId('team-page')).toBeVisible();
    const teamId = decodeURIComponent(new URL(owner.url()).pathname.split('/').pop() ?? '');
    await expect(switcher(owner)).toHaveValue(teamId);
    await expect(owner.getByRole('heading', { name: teamName, level: 1 })).toBeVisible();

    // --- Owner creates an invite link: the URL is shown once, the list shows the link without it.
    await owner.getByRole('button', { name: 'Tạo link mời' }).click();
    const urlInput = owner.getByLabel('Link mời mới');
    await expect(urlInput).toHaveValue(/\/join\/[A-Za-z0-9_-]{43}$/);
    const inviteUrl = await urlInput.inputValue();
    const invitePath = new URL(inviteUrl).pathname;
    await expect(owner.getByRole('list', { name: 'Link đang hoạt động' }).getByRole('listitem')).toHaveCount(
      1,
    );

    // --- Member: first sign-in (own samples into "Của tôi"), then opens the link and joins.
    await signIn(memberContext, memberUser);
    const { page: member, personal: memberPersonal } = await firstLoad(memberContext);
    // the member edits offline later: the service worker must control the page by then (NFR-OFF-01)
    await expect
      .poll(() => member.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 15_000 })
      .toBe(true);
    await member.goto(invitePath);
    await expect(member.getByTestId('join-page')).toBeVisible();
    await expect(member.getByText(`Bạn được mời vào đội ${teamName}.`)).toBeVisible();
    await member.getByRole('button', { name: `Tham gia ${teamName}` }).click();
    await expect(member.getByTestId('filter-side')).toBeVisible();
    await expect(switcher(member)).toHaveValue(teamId);
    await expect.poll(() => member.evaluate(() => localStorage.getItem('flagbook.space'))).toBe(teamId);
    await expect(member.locator('article[data-testid^="card-"]')).toHaveCount(0); // the team is empty
    // a member sees "Rời đội", not the owner's invite and delete controls
    await member.getByRole('link', { name: 'Quản lý đội' }).click();
    await expect(member.getByTestId('team-page')).toBeVisible();
    await expect(member.getByRole('button', { name: 'Rời đội' })).toBeVisible();
    await expect(member.getByRole('button', { name: 'Tạo link mời' })).toHaveCount(0);
    await expect(member.getByRole('button', { name: 'Xóa đội' })).toHaveCount(0);
    const memberList = member.getByRole('list', { name: 'Thành viên' });
    await expect(memberList.getByRole('listitem')).toHaveCount(2);
    await expect(memberList).toContainText('Owner Coach');
    await expect(memberList).toContainText('Member Coach (bạn)');
    await toPlaybook(member);

    // --- Owner copies a personal play into the team ("Đưa vào đội" shows only in "Của tôi").
    await chooseSpace(owner, 'Của tôi');
    await expect(switcher(owner)).toHaveValue(ownerPersonal);
    await owner.getByTestId(`card-copy-in-${ownerMeshId}`).click();
    await owner.getByTestId(`copy-team-${teamId}`).click();
    await expect(owner.getByTestId('copy-done')).toContainText(`Đã đưa vào đội ${teamName}.`);
    await owner.getByTestId('copy-close').click();
    await expect(switcher(owner)).toHaveValue(ownerPersonal); // the owner stays in "Của tôi"
    await expect
      .poll(async () =>
        (await serverPlays(ownerContext, schemaVersion))
          .filter((r) => r.spaceId === teamId)
          .map((r) => ({ name: r.data?.name, createdBy: r.createdBy, originId: r.originId })),
      )
      .toEqual([{ name: 'Mesh', createdBy: ownerUser.id, originId: ownerMeshId }]);

    // --- Member pulls it and sees it read-only, with the banner and "Nhân bản về của tôi".
    await nudge(memberContext);
    await expect(card(member, 'Mesh')).toBeVisible({ timeout: 20_000 });
    const teamMeshId = await cardId(member, 'Mesh');
    await expect(member.getByTestId(`card-copy-in-${teamMeshId}`)).toHaveCount(0);
    await expect(member.getByTestId(`card-copy-out-${teamMeshId}`)).toBeVisible();
    await member.getByTestId(`card-delete-${teamMeshId}`).click();
    await expect(member.getByTestId('delete-blocked')).toContainText('Play này do thành viên khác tạo.');
    await expect(member.getByTestId('delete-confirm')).toHaveCount(0);
    await member.getByTestId('delete-cancel').click();
    await member.getByTestId(`card-open-${teamMeshId}`).click();
    await expect(member.getByTestId('editor-page')).toBeVisible();
    const banner = member.getByTestId('readonly-banner');
    await expect(banner).toContainText('Play của Owner Coach — Nhân bản về của tôi để sửa');
    await expect(member.getByTestId('play-name')).toBeDisabled();
    await expect(member.getByTestId('btn-copy-in')).toHaveCount(0);

    // --- The server enforces it too: the member's direct push editing the owner's play is refused (HTTP 200).
    const teamMesh = (await devicePlays(member)).find((p) => p.id === teamMeshId);
    expect(teamMesh?.spaceId).toBe(teamId);
    expect(teamMesh?.createdBy).toBe(ownerUser.id);
    const data = Object.fromEntries(
      Object.entries({ ...teamMesh, name: 'Mesh Hacked' }).filter(([k]) => !META_KEYS.includes(k)),
    );
    const direct = await member.evaluate(
      async (body) => {
        const res = await fetch('/api/sync/push', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        });
        return { status: res.status, body: (await res.json()) as unknown };
      },
      {
        schemaVersion,
        changes: [
          {
            id: teamMeshId,
            kind: 'play',
            spaceId: teamId,
            op: 'put',
            baseVersion: teamMesh?.version ?? null,
            data,
          },
        ],
      },
    );
    expect(direct.status).toBe(200);
    expect(direct.body).toMatchObject({
      accepted: [],
      rejected: [
        {
          id: teamMeshId,
          reason: 'forbidden',
          current: { id: teamMeshId, spaceId: teamId, createdBy: ownerUser.id, data: { name: 'Mesh' } },
        },
      ],
    });

    // --- Member copies it out ("Nhân bản về của tôi"), edits the copy, and copies it back in as a new play.
    await banner.getByTestId('btn-copy-out').click();
    await member.waitForURL((u) => /^\/play\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith(teamMeshId));
    await expect(switcher(member)).toHaveValue(memberPersonal);
    await expect(member.getByTestId('readonly-banner')).toHaveCount(0);
    const memberCopyId = decodeURIComponent(new URL(member.url()).pathname.split('/').pop() ?? '');
    await expect(member.getByTestId('play-name')).toHaveValue('Mesh');
    await member.getByTestId('play-name').fill('Mesh Member');
    await waitSavedAfterEdit(member);
    await member.getByTestId('btn-copy-in').click();
    await member.getByTestId(`copy-team-${teamId}`).click();
    // the team copy it came from is the owner's: no "update" question, a new play with a notice
    await expect(member.getByTestId('copy-done')).toContainText(`Đã đưa vào đội ${teamName}.`);
    await expect(member.getByTestId('copy-not-writable')).toBeVisible();
    await member.getByTestId('copy-close').click();
    await expect
      .poll(async () =>
        (await serverPlays(memberContext, schemaVersion))
          .filter((r) => r.spaceId === teamId)
          .map((r) => ({ name: r.data?.name, createdBy: r.createdBy, originId: r.originId }))
          .sort((a, b) => String(a.name).localeCompare(String(b.name))),
      )
      .toEqual([
        { name: 'Mesh', createdBy: ownerUser.id, originId: ownerMeshId }, // the refused push changed nothing
        { name: 'Mesh Member', createdBy: memberUser.id, originId: memberCopyId }, // createdBy from the server
      ]);
    await toPlaybook(member);
    await waitSynced(member);

    // --- The owner pulls the member's play into the team list.
    await chooseSpace(owner, teamName);
    await nudge(ownerContext);
    await expect(card(owner, 'Mesh Member')).toBeVisible({ timeout: 20_000 });

    // --- Member edits their own team play offline: one pending change when the removal lands.
    await chooseSpace(member, teamName);
    await expect(card(member, 'Mesh Member')).toBeVisible({ timeout: 20_000 });
    const memberTeamId = await cardId(member, 'Mesh Member');
    await memberContext.setOffline(true);
    await member.getByTestId(`card-open-${memberTeamId}`).click();
    await expect(member.getByTestId('editor-page')).toBeVisible();
    await expect(member.getByTestId('readonly-banner')).toHaveCount(0); // their own team play is writable
    await member.getByTestId('play-name').fill('Mesh Pending');
    await waitSavedAfterEdit(member);
    await toPlaybook(member);
    await expect(status(member)).toHaveText('Offline · 1 thay đổi chờ', { timeout: 20_000 });

    // --- Owner removes the member on the team page.
    await owner.goto(`/team/${encodeURIComponent(teamId)}`);
    const ownerList = owner.getByRole('list', { name: 'Thành viên' });
    const memberRow = ownerList.getByRole('listitem').filter({ hasText: 'Member Coach' });
    await expect(memberRow).toBeVisible({ timeout: 20_000 });
    await expect(owner.getByRole('list', { name: 'Link đang hoạt động' })).toContainText('1 lượt dùng');
    await memberRow.getByRole('button', { name: 'Xóa khỏi đội' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Xóa khỏi đội' }).click();
    await expect(ownerList.getByRole('listitem')).toHaveCount(1);
    await expect(ownerList).not.toContainText('Member Coach');

    // --- Member comes back online: the next sync drops the team with a notice; the pending edit is kept.
    await memberContext.setOffline(false);
    await expect(member.getByTestId('sync-notice').filter({ hasText: 'Đã rời không gian' })).toHaveText(
      new RegExp(`Đã rời không gian: ${teamName}`),
      { timeout: 20_000 },
    );
    await expect(member.getByTestId('sync-notice').filter({ hasText: 'Đã lưu bản của bạn' })).toContainText(
      'Mesh Pending (bản của tôi)',
    );
    await expect(switcher(member)).toHaveValue(memberPersonal);
    await expect(switcher(member).locator('option', { hasText: teamName })).toHaveCount(0);
    await expect(card(member, 'Mesh Pending (bản của tôi)')).toBeVisible();
    expect((await devicePlays(member)).filter((p) => p.spaceId === teamId)).toEqual([]);
    // the copy goes up on the next run; the team play itself was never changed on the server
    await nudge(memberContext);
    await waitSynced(member);
    const memberServer = await serverPlays(memberContext, schemaVersion);
    expect(memberServer.some((r) => r.spaceId === teamId)).toBe(false);
    expect(
      memberServer.filter(
        (r) => r.spaceId === memberPersonal && r.data?.name === 'Mesh Pending (bản của tôi)',
      ),
    ).toHaveLength(1);
    const teamNow = (await serverPlays(ownerContext, schemaVersion)).filter((r) => r.spaceId === teamId);
    expect(teamNow.map((r) => r.data?.name).sort()).toEqual(['Mesh', 'Mesh Member']);
    expect(pageErrors).toEqual([]);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
