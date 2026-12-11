/** Share dialog and share lists (FR-SHR-01, FR-SHR-03) against the fake server through the real API client. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { setFeatureOverride } from '@/config/features';
import { makeInstall, makePlay } from '@/db/__tests__/fixtures';
import { freshDb, putStored, setSessionSnapshot } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { playsRepo } from '@/db/repos/plays';
import InstallDetailPage from '@/features/install/InstallDetailPage';
import PlaybookPage from '@/features/playbook/PlaybookPage';
import SettingsPage from '@/features/settings/SettingsPage';
import TeamPage from '@/features/team/TeamPage';
import { t } from '@/i18n/vi';
import { useSyncStore } from '@/store/syncStore';
import { settleTeamActions } from '@/features/team/teamActions';
import { ApiHttpError, createApiClient, OfflineError, type AppApi } from '@/sync/apiClient';
import { refreshSession, resetSession } from '@/sync/session';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { ShareDialog } from '../ShareDialog';

vi.mock('@/features/playbook/PlayCard', () => ({
  PlayCard: ({ play }: { play: { id: string } }) => <div data-testid={`card-${play.id}`} />,
}));
vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(async () => undefined), signIn: { social: vi.fn() } }),
}));

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };
const ME = 'sp-u1';
const NOW = Date.parse('2026-12-11T10:00:00Z');
const s = t.share;

type Fake = ReturnType<typeof createFakeApi>;

function setup() {
  const fake = createFakeApi({ user: USER, now: () => NOW });
  return { fake, api: createApiClient(fake.fetch) };
}

async function signIn(fake: Fake, space = ME): Promise<void> {
  await act(async () => {
    await refreshSession(fake);
  });
  setActiveSpaceId(space);
}

/** Plays stored locally (as a pull leaves them) and on the fake server. */
async function seedPlays(fake: Fake, plays: { id: string; name: string }[], spaceId = ME): Promise<void> {
  for (const p of plays) {
    const play = makePlay(p.id, { name: p.name });
    const { version } = fake.seedRecord({ id: p.id, kind: 'play', spaceId, data: play });
    await putStored({ plays: [{ ...play, spaceId, createdBy: 'u1', version }] });
  }
}

function renderPlaybook(api: AppApi) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<PlaybookPage api={api} />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Select mode on, then tick the given plays. */
async function selectPlays(user: ReturnType<typeof userEvent.setup>, ids: string[]): Promise<void> {
  await user.click(await screen.findByTestId('pb-select-mode'));
  for (const id of ids) await user.click(await screen.findByTestId(`pb-select-${id}`));
}

const shareButton = () => screen.getByRole('button', { name: s.button });
const dialog = () => screen.findByRole('dialog', { name: s.dialog.title });

beforeEach(async () => {
  await freshDb();
  resetSession();
  useSyncStore.getState().reset();
  setActiveSpaceId(LOCAL_SPACE_ID);
});
afterEach(async () => {
  await settleTeamActions(); // no background sync may outlive its test's database
  vi.restoreAllMocks();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('ShareDialog (FR-SHR-01)', () => {
  it('T-SHR-10 create from selected plays shows a copyable URL', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    await seedPlays(fake, [
      { id: 'p1', name: 'Mesh' },
      { id: 'p2', name: 'Smash' },
      { id: 'p3', name: 'Flood' },
    ]);
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderPlaybook(api);
    await selectPlays(user, ['p1', 'p3']);
    await user.click(shareButton());
    const d = await dialog();
    // default title for several plays
    expect(within(d).getByLabelText(s.dialog.name)).toHaveValue(s.nPlays(2));
    await user.click(within(d).getByRole('button', { name: s.dialog.create }));
    const url = (await within(d).findByLabelText(s.dialog.url)) as HTMLInputElement;
    expect(fake.state.shares).toHaveLength(1);
    const made = fake.state.shares[0]!;
    expect(made).toMatchObject({ spaceId: ME, kind: 'plays', title: '2 play', createdBy: 'u1' });
    expect([...made.recordIds].sort()).toEqual(['p1', 'p3']);
    expect(url.value).toBe(`https://flagbook.test/s/${made.id}`);
    // the title can no longer be submitted again: one link per create
    expect(within(d).queryByRole('button', { name: s.dialog.create })).toBeNull();
    await user.click(within(d).getByRole('button', { name: s.dialog.copy }));
    expect(writeText).toHaveBeenCalledWith(url.value);
    expect(await within(d).findByText(s.dialog.copied)).toBeInTheDocument();
  });

  it('T-SHR-11 dialog shows the notes warning', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    await seedPlays(fake, [{ id: 'p1', name: 'Mesh' }]);
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    await user.click(shareButton());
    const d = await dialog();
    expect(within(d).getByText(s.dialog.notesWarning)).toBeInTheDocument();
    expect(s.dialog.notesWarning).toBe('Ghi chú sẽ hiện trong link');
  });

  it('T-SHR-12 hidden in the local space', async () => {
    // signed out = local; the action is not available there: disabled, with the reason, and no dialog
    await putStored({ plays: [{ ...makePlay('p1'), spaceId: LOCAL_SPACE_ID }] });
    const { api } = setup();
    const create = vi.spyOn(api, 'createShare');
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    expect(shareButton()).toBeDisabled();
    expect(screen.getByText(s.needOnline)).toBeInTheDocument();
    expect(s.needOnline).toBe('Cần đăng nhập và có mạng');
    await user.click(shareButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('T-SHR-12 also not available in the local space while signed in', async () => {
    const { fake, api } = setup();
    await signIn(fake, LOCAL_SPACE_ID);
    await putStored({ plays: [{ ...makePlay('p1'), spaceId: LOCAL_SPACE_ID }] });
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    expect(shareButton()).toBeDisabled();
    expect(screen.getByText(s.needOnline)).toBeInTheDocument();
  });

  it('Simple mode: no select toggle where sharing is not possible (local while signed in, offline)', async () => {
    setFeatureOverride(false);
    const { fake, api } = setup();
    await signIn(fake, LOCAL_SPACE_ID);
    await putStored({ plays: [{ ...makePlay('p1'), spaceId: LOCAL_SPACE_ID }] });
    const view = renderPlaybook(api);
    expect(await screen.findByTestId('card-p1')).toBeInTheDocument();
    expect(screen.queryByTestId('pb-select-mode')).toBeNull();
    view.unmount();
    setActiveSpaceId(ME);
    act(() => useSyncStore.setState({ state: 'offline' }));
    await seedPlays(fake, [{ id: 'p2', name: 'Smash' }]);
    renderPlaybook(api);
    expect(await screen.findByTestId('card-p2')).toBeInTheDocument();
    expect(screen.queryByTestId('pb-select-mode')).toBeNull();
  });

  it('Simple mode: signed in, select mode offers share but not export', async () => {
    setFeatureOverride(false);
    const { fake, api } = setup();
    await signIn(fake);
    await seedPlays(fake, [{ id: 'p1', name: 'Mesh' }]);
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    expect(shareButton()).toBeEnabled();
    expect(screen.queryByTestId('pb-export-selected')).toBeNull();
  });

  it('disabled when offline (session from the saved snapshot, or the sync run found no network)', async () => {
    const { fake, api } = setup();
    await setSessionSnapshot(USER, [...fake.state.spaces]);
    await act(async () => {
      await refreshSession({
        ...api,
        me: async () => {
          throw new OfflineError();
        },
      });
    });
    setActiveSpaceId(ME);
    await seedPlays(fake, [{ id: 'p1', name: 'Mesh' }]);
    const user = userEvent.setup();
    const view = renderPlaybook(api);
    await selectPlays(user, ['p1']);
    expect(shareButton()).toBeDisabled();
    expect(screen.getByText(s.needOnline)).toBeInTheDocument();
    view.unmount();

    // online session, but the last sync run was offline
    await signIn(fake);
    act(() => useSyncStore.setState({ state: 'offline' }));
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    expect(shareButton()).toBeDisabled();
    act(() => useSyncStore.setState({ state: 'synced' }));
    expect(shareButton()).toBeEnabled();
    expect(screen.queryByText(s.needOnline)).toBeNull();
  });

  it('default titles: one play is its name, an install is the install name', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    await seedPlays(fake, [
      { id: 'p1', name: 'Mesh' },
      { id: 'p2', name: 'Smash' },
    ]);
    const user = userEvent.setup();
    const view = renderPlaybook(api);
    expect(await screen.findByTestId('pb-select-mode')).toBeInTheDocument();
    await selectPlays(user, ['p2']);
    // nothing selected → nothing to share
    await user.click(screen.getByTestId('pb-select-p2'));
    expect(shareButton()).toBeDisabled();
    await user.click(screen.getByTestId('pb-select-p2'));
    await user.click(shareButton());
    expect(within(await dialog()).getByLabelText(s.dialog.name)).toHaveValue('Smash');
    view.unmount();

    await putStored({
      installs: [{ ...makeInstall('i1', [], { name: 'Week 3' }), spaceId: ME, createdBy: 'u1', version: 1 }],
    });
    fake.seedRecord({
      id: 'i1',
      kind: 'install',
      spaceId: ME,
      data: makeInstall('i1', [], { name: 'Week 3' }),
    });
    render(
      <MemoryRouter initialEntries={['/install/i1']}>
        <Routes>
          <Route path="/install/:id" element={<InstallDetailPage api={api} />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(shareButton()).toBeEnabled());
    await user.click(shareButton());
    const d = await dialog();
    expect(within(d).getByLabelText(s.dialog.name)).toHaveValue('Week 3');
    await user.clear(within(d).getByLabelText(s.dialog.name));
    await user.type(within(d).getByLabelText(s.dialog.name), 'Tuần 3');
    await user.click(within(d).getByRole('button', { name: s.dialog.create }));
    await within(d).findByLabelText(s.dialog.url);
    expect(fake.state.shares[0]).toMatchObject({ kind: 'install', recordIds: ['i1'], title: 'Tuần 3' });
  });

  it('a title over 100 characters is blocked before any request', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    await seedPlays(fake, [{ id: 'p1', name: 'Mesh' }]);
    const create = vi.spyOn(api, 'createShare');
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    await user.click(shareButton());
    const d = await dialog();
    const input = within(d).getByLabelText(s.dialog.name);
    fireEvent.change(input, { target: { value: 'x'.repeat(101) } });
    expect(within(d).getByText(s.dialog.nameInvalid)).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: s.dialog.create })).toBeDisabled();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(within(d).getByRole('button', { name: s.dialog.create })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'x'.repeat(100) } });
    expect(within(d).queryByText(s.dialog.nameInvalid)).toBeNull();
    expect(within(d).getByRole('button', { name: s.dialog.create })).toBeEnabled();
    expect(create).not.toHaveBeenCalled();
  });

  it('more than 500 records is blocked before any request; a 400 for it from the server is shown', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    const create = vi.spyOn(api, 'createShare');
    const ids = Array.from({ length: 501 }, (_, i) => `p${i}`);
    const view = render(
      <ShareDialog
        api={api}
        spaceId={ME}
        kind="plays"
        recordIds={ids}
        defaultTitle="Many"
        onClose={() => {}}
      />,
    );
    const d = await dialog();
    expect(within(d).getByText(s.dialog.tooMany)).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: s.dialog.create })).toBeDisabled();
    fireEvent.submit(within(d).getByRole('button', { name: s.dialog.create }).closest('form')!);
    expect(create).not.toHaveBeenCalled();
    view.unmount();

    // exactly 500 may be sent; the server's 400 shows visibly
    const user = userEvent.setup();
    render(
      <ShareDialog
        api={api}
        spaceId={ME}
        kind="plays"
        recordIds={ids.slice(0, 500)}
        defaultTitle="Many"
        onClose={() => {}}
      />,
    );
    const d2 = await dialog();
    expect(within(d2).queryByText(s.dialog.tooMany)).toBeNull();
    await user.click(within(d2).getByRole('button', { name: s.dialog.create }));
    expect(await within(d2).findByRole('alert')).toHaveTextContent(s.errors.notSynced);
    expect(create).toHaveBeenCalledTimes(2); // the 400 is retried once after a sync
  });

  it('a play drawn but not pushed yet: the 400 runs a sync, which pushes it, and the retry succeeds', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    await playsRepo.put(makePlay('fresh', { name: 'Fresh' })); // drawn locally, still in the outbox
    expect(fake.state.records.has('fresh')).toBe(false);
    const create = vi.spyOn(api, 'createShare');
    const push = vi.spyOn(api, 'push');
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['fresh']);
    await user.click(shareButton());
    const d = await dialog();
    await user.click(within(d).getByRole('button', { name: s.dialog.create }));
    const url = (await within(d).findByLabelText(s.dialog.url)) as HTMLInputElement;
    expect(create).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenCalled();
    expect(fake.state.records.get('fresh')).toMatchObject({ kind: 'play', spaceId: ME, deleted: false });
    expect(fake.state.shares).toHaveLength(1);
    expect(fake.state.shares[0]!.recordIds).toEqual(['fresh']);
    expect(url.value).toBe(`https://flagbook.test/s/${fake.state.shares[0]!.id}`);
    expect(within(d).queryByRole('alert')).toBeNull();
  });

  it('a failed create shows the error (still 400 after the sync, offline)', async () => {
    const { fake, api } = setup();
    await signIn(fake);
    await seedPlays(fake, [{ id: 'p1', name: 'Mesh' }]);
    const create = vi.spyOn(api, 'createShare');
    create.mockRejectedValue(new ApiHttpError(400, 'bad-request'));
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    await user.click(shareButton());
    const d = await dialog();
    await user.click(within(d).getByRole('button', { name: s.dialog.create }));
    expect(await within(d).findByRole('alert')).toHaveTextContent(s.errors.notSynced);
    expect(create).toHaveBeenCalledTimes(2); // one retry, then the error stays
    expect(within(d).queryByLabelText(s.dialog.url)).toBeNull();
    create.mockReset();

    create.mockRejectedValueOnce(new OfflineError());
    await user.click(within(d).getByRole('button', { name: s.dialog.create }));
    await waitFor(() => expect(within(d).getByRole('alert')).toHaveTextContent(s.errors.offline));
    expect(create).toHaveBeenCalledTimes(1); // offline is not retried
    expect(fake.state.shares).toHaveLength(0);
  });

  it('the dialog keeps the selection it opened with and closes on a space switch', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'team', name: 'Ravens' });
    await signIn(fake);
    await seedPlays(fake, [
      { id: 'p1', name: 'Mesh' },
      { id: 'p2', name: 'Smash' },
    ]);
    await seedPlays(fake, [{ id: 't1', name: 'Team play' }], 'team');
    const create = vi.spyOn(api, 'createShare');
    const user = userEvent.setup();
    renderPlaybook(api);
    await selectPlays(user, ['p1']);
    await user.click(shareButton());
    let d = await dialog();
    // the selection behind the dialog changes: the dialog still shares what it opened with
    fireEvent.click(screen.getByTestId('pb-select-p2'));
    await user.click(within(d).getByRole('button', { name: s.dialog.create }));
    await within(d).findByLabelText(s.dialog.url);
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ spaceId: ME, recordIds: ['p1'] }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(shareButton());
    d = await dialog();
    expect(within(d).getByLabelText(s.dialog.name)).toHaveValue(s.nPlays(2));
    act(() => setActiveSpaceId('team'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // the selection and select mode are cleared in the new space
    expect(await screen.findByTestId('card-t1')).toBeInTheDocument();
    expect(screen.getByTestId('pb-select-mode')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('pb-select-t1')).toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
    act(() => setActiveSpaceId(ME));
    expect(screen.queryByRole('dialog')).toBeNull(); // switching back does not reopen it
  });
});

describe('MySharesList (FR-SHR-01)', () => {
  /** Two of my shares (personal + team), plus one by someone else in the team. */
  async function seedShares(fake: Fake) {
    fake.seedTeam({ id: 'team', name: 'Ravens' });
    await signIn(fake);
    const mine = fake.seedShare({
      spaceId: ME,
      createdBy: 'u1',
      title: 'Personal link',
      recordIds: ['a', 'b'],
      createdAt: '2026-12-01T09:00:00.000Z',
    });
    const team = fake.seedShare({
      spaceId: 'team',
      createdBy: 'u1',
      title: 'Team install',
      kind: 'install',
      recordIds: ['i'],
      createdAt: '2026-12-05T09:00:00.000Z',
    });
    fake.seedShare({ spaceId: 'team', createdBy: 'u9', title: 'Not mine' });
    return { mine, team };
  }

  function renderSettings(api: AppApi) {
    return render(
      <MemoryRouter>
        <SettingsPage api={api} />
      </MemoryRouter>,
    );
  }

  it('T-SHR-13 revoke removes it from the list', async () => {
    const { fake, api } = setup();
    const { mine, team } = await seedShares(fake);
    const user = userEvent.setup();
    renderSettings(api);
    const section = await screen.findByTestId('settings-section-shares');
    expect(within(section).getByRole('heading', { name: s.list.title })).toBeInTheDocument();
    const list = await within(section).findByRole('list', { name: s.list.title });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    // newest first, with space, kind and a Vietnamese date
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Team install');
    expect(rows[0]).toHaveTextContent('Ravens');
    expect(rows[0]).toHaveTextContent(s.list.kindInstall);
    expect(rows[0]).toHaveTextContent(new Date(team.createdAt).toLocaleDateString('vi-VN'));
    expect(rows[1]).toHaveTextContent('Personal link');
    expect(rows[1]).toHaveTextContent(t.team.switcher.personal);
    expect(rows[1]).toHaveTextContent(s.nPlays(2));
    expect(list).not.toHaveTextContent('Not mine');

    await user.click(within(rows[1]!).getByRole('button', { name: s.list.revoke }));
    const confirm = await screen.findByRole('dialog', { name: s.revokeConfirm.title });
    // cancel keeps it
    await user.click(within(confirm).getByRole('button', { name: s.revokeConfirm.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.state.shares.find((x) => x.id === mine.id)!.revoked).toBe(false);

    await user.click(within(rows[1]!).getByRole('button', { name: s.list.revoke }));
    const again = await screen.findByRole('dialog', { name: s.revokeConfirm.title });
    expect(again).toHaveTextContent('Personal link');
    await user.click(within(again).getByRole('button', { name: s.revokeConfirm.confirm }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(list).not.toHaveTextContent('Personal link');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.state.shares.find((x) => x.id === mine.id)!.revoked).toBe(true);
  });

  it('a failed revoke shows the error and keeps the row (offline, then 404 after the team is gone)', async () => {
    const { fake, api } = setup();
    await seedShares(fake);
    const user = userEvent.setup();
    renderSettings(api);
    const list = await screen.findByRole('list', { name: s.list.title });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    const row = within(list).getAllByRole('listitem')[0]!;

    vi.spyOn(api, 'revokeShare').mockRejectedValueOnce(new OfflineError());
    await user.click(within(row).getByRole('button', { name: s.list.revoke }));
    let confirm = await screen.findByRole('dialog', { name: s.revokeConfirm.title });
    await user.click(within(confirm).getByRole('button', { name: s.revokeConfirm.confirm }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(s.errors.offline);
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await user.click(within(confirm).getByRole('button', { name: s.revokeConfirm.cancel }));

    fake.state.spaces = fake.state.spaces.filter((x) => x.id !== 'team'); // removed from the team meanwhile
    await user.click(within(row).getByRole('button', { name: s.list.revoke }));
    confirm = await screen.findByRole('dialog', { name: s.revokeConfirm.title });
    await user.click(within(confirm).getByRole('button', { name: s.revokeConfirm.confirm }));
    // 404: the link is gone anyway, so the row goes and the list says why
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(list).not.toHaveTextContent('Team install');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(s.list.goneRemoved);
  });

  it('a failed load is visible; the list is hidden when signed out', async () => {
    const { fake, api } = setup();
    await seedShares(fake);
    vi.spyOn(api, 'myShares').mockRejectedValueOnce(new OfflineError());
    const view = renderSettings(api);
    const section = await screen.findByTestId('settings-section-shares');
    expect(await within(section).findByRole('alert')).toHaveTextContent(s.errors.offline);
    view.unmount();

    await act(async () => {
      fake.state.user = null;
      await refreshSession(fake);
    });
    renderSettings(api);
    expect(await screen.findByTestId('settings-section-data')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-section-shares')).toBeNull();
  });

  it('team page lists my shares in that team only, with revoke', async () => {
    const { fake, api } = setup();
    await seedShares(fake);
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/team/team']}>
        <Routes>
          <Route path="/team/:id" element={<TeamPage api={api} />} />
        </Routes>
      </MemoryRouter>,
    );
    const list = await screen.findByRole('list', { name: s.list.title });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(list).toHaveTextContent('Team install');
    expect(list).not.toHaveTextContent('Not mine');
    expect(screen.getByText(s.list.onlyMine)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: s.list.revoke }));
    const confirm = await screen.findByRole('dialog', { name: s.revokeConfirm.title });
    await user.click(within(confirm).getByRole('button', { name: s.revokeConfirm.confirm }));
    expect(await screen.findByText(s.list.empty)).toBeInTheDocument();
  });
});
