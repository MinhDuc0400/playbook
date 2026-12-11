/** Space switcher (FR-TEAM-01, FR-SYNC-02): "Máy này" signed out; "Của tôi" + teams signed in; "Tạo đội". */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { playsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { makePlay } from '@/db/__tests__/fixtures';
import PlaybookPage from '@/features/playbook/PlaybookPage';
import { settleTeamActions } from '@/features/team/teamActions';
import { t } from '@/i18n/vi';
import { createApiClient, OfflineError, type AppApi } from '@/sync/apiClient';
import { refreshSession, resetSession } from '@/sync/session';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { SpaceSwitcher } from '../SpaceSwitcher';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(async () => undefined), signIn: { social: vi.fn() } }),
}));
vi.mock('@/features/playbook/PlayCard', () => ({
  PlayCard: ({ play }: { play: { id: string } }) => <div data-testid={`card-${play.id}`} />,
}));
vi.mock('@/features/playbook/MatchupList', () => ({ MatchupList: () => null }));

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };
const ME = 'sp-u1';

function Where(): JSX.Element {
  const l = useLocation();
  return <div data-testid="where">{l.pathname}</div>;
}

function mount(
  fake: ReturnType<typeof createFakeApi>,
  path = '/',
  api: AppApi = createApiClient(fake.fetch),
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SpaceSwitcher api={api} />
      <Where />
      <Routes>
        <Route path="/" element={<PlaybookPage />} />
        <Route path="/play/:id" element={<p>editor</p>} />
        <Route path="/team/:id" element={<p>team page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const cards = () =>
  screen
    .queryAllByTestId(/^card-/)
    .map((e) => e.dataset.testid)
    .sort();

const options = () =>
  within(screen.getByRole('combobox', { name: t.team.switcher.label }))
    .getAllByRole('option')
    .map((o) => o.textContent);

beforeEach(async () => {
  await resetDb();
  resetSession();
  setActiveSpaceId('local');
});

// no background sync may outlive its test's database
afterEach(() => settleTeamActions());

describe('SpaceSwitcher', () => {
  it('signed out shows "Máy này" only (no teams, no create)', async () => {
    await act(async () => {
      await refreshSession({
        me: async () => null,
        push: async () => ({ accepted: [], rejected: [] }),
        pull: async () => ({ spaces: [], records: [], cursors: {}, hasMore: false }),
      });
    });
    mount(createFakeApi({ user: USER }));
    expect(await screen.findByTestId('space-switcher')).toHaveTextContent(t.team.switcher.local);
    expect(screen.queryByText(t.team.switcher.personal)).toBeNull();
    expect(screen.queryByText(t.team.switcher.create)).toBeNull();
  });

  it('signed in lists "Của tôi" then teams by name, then "Tạo đội"; no "Máy này"', async () => {
    const fake = createFakeApi({ user: USER });
    fake.seedTeam({ id: 'tz', name: 'Zebras' });
    fake.seedTeam({ id: 'ta', name: 'Ants', role: 'member' });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId(ME);
    mount(fake);
    await waitFor(() =>
      expect(options()).toEqual([t.team.switcher.personal, 'Ants', 'Zebras', t.team.switcher.create]),
    );
    expect(screen.getByRole('combobox', { name: t.team.switcher.label })).toHaveValue(ME);
  });

  it('T-TEAM-50 switching space changes the playbook list', async () => {
    const fake = createFakeApi({ user: USER });
    fake.seedTeam({ id: 'team1', name: 'Ravens' });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId(ME);
    await playsRepo.put(makePlay('p-mine'));
    setActiveSpaceId('team1');
    await playsRepo.put(makePlay('p-team'));
    setActiveSpaceId(ME);

    mount(fake, '/play/p-mine');
    expect(screen.getByTestId('where')).toHaveTextContent('/play/p-mine');
    const user = userEvent.setup();
    const select = await screen.findByRole('combobox', { name: t.team.switcher.label });
    await waitFor(() => expect(options()).toContain('Ravens'));

    await user.selectOptions(select, 'team1');
    expect(getActiveSpaceId()).toBe('team1');
    // switching lands on the playbook list, never on a play id of the old space
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
    await waitFor(() => expect(cards()).toEqual(['card-p-team']));

    await user.selectOptions(select, ME);
    await waitFor(() => expect(cards()).toEqual(['card-p-mine']));
    expect(getActiveSpaceId()).toBe(ME);
  });

  it('T-TEAM-51 create team becomes active', async () => {
    const fake = createFakeApi({ user: USER });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId(ME);
    mount(fake);
    const user = userEvent.setup();
    const select = await screen.findByRole('combobox', { name: t.team.switcher.label });
    await waitFor(() => expect(options()).toContain(t.team.switcher.create));
    await user.selectOptions(select, screen.getByRole('option', { name: t.team.switcher.create }));

    const dialog = await screen.findByRole('dialog', { name: t.team.create.title });
    // the create entry is an action: the select stays on the current space
    expect(select).toHaveValue(ME);
    await user.type(within(dialog).getByLabelText(t.team.create.name), 'Ravens');
    await user.click(within(dialog).getByRole('button', { name: t.team.create.submit }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const created = fake.state.spaces.find((s) => s.kind === 'team')!;
    expect(created).toMatchObject({ name: 'Ravens', role: 'owner' });
    expect(getActiveSpaceId()).toBe(created.id);
    expect(await getDb().spaces.get(created.id)).toMatchObject({ name: 'Ravens', role: 'owner' });
    await waitFor(() => expect(select).toHaveValue(created.id));
    expect(screen.getByTestId('where')).toHaveTextContent(`/team/${created.id}`);
    // the manage link points at the active team's page
    expect(screen.getByRole('link', { name: t.team.switcher.manage })).toHaveAttribute(
      'href',
      `/team/${created.id}`,
    );
  });

  it('create team: an invalid name or a failure shows an error and changes nothing', async () => {
    const fake = createFakeApi({ user: USER });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId(ME);
    mount(fake);
    const user = userEvent.setup();
    const select = await screen.findByRole('combobox', { name: t.team.switcher.label });
    await waitFor(() => expect(options()).toContain(t.team.switcher.create));
    await user.selectOptions(select, screen.getByRole('option', { name: t.team.switcher.create }));
    const dialog = await screen.findByRole('dialog', { name: t.team.create.title });
    const submit = within(dialog).getByRole('button', { name: t.team.create.submit });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByLabelText(t.team.create.name), 'Ravens');

    fake.state.user = null; // the session expired on the server
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await user.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t.team.errors.generic);
    expect(warn).toHaveBeenCalledWith('team action failed', expect.objectContaining({ status: 401 }));
    warn.mockRestore();
    expect(getActiveSpaceId()).toBe(ME);
    expect(fake.state.spaces.some((s) => s.kind === 'team')).toBe(false);
  });

  it('a retry after "not ready" only re-enters the created team, never creates a second one', async () => {
    const fake = createFakeApi({ user: USER });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId(ME);
    const real = createApiClient(fake.fetch);
    let meFails = 1;
    const api: AppApi = {
      ...real,
      me: async () => {
        if (meFails-- > 0) throw new OfflineError(); // the refresh right after create falls back offline
        return real.me();
      },
    };
    mount(fake, '/', api);
    const user = userEvent.setup();
    const select = await screen.findByRole('combobox', { name: t.team.switcher.label });
    await waitFor(() => expect(options()).toContain(t.team.switcher.create));
    await user.selectOptions(select, screen.getByRole('option', { name: t.team.switcher.create }));
    const dialog = await screen.findByRole('dialog', { name: t.team.create.title });
    await user.type(within(dialog).getByLabelText(t.team.create.name), 'Ravens');
    const submit = within(dialog).getByRole('button', { name: t.team.create.submit });

    await user.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t.team.errors.notReady);
    expect(getActiveSpaceId()).toBe(ME);
    expect(fake.state.spaces.filter((s) => s.kind === 'team')).toHaveLength(1);

    await user.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const teams = fake.state.spaces.filter((s) => s.kind === 'team');
    expect(teams).toHaveLength(1);
    expect(getActiveSpaceId()).toBe(teams[0]!.id);
    expect(screen.getByTestId('where')).toHaveTextContent(`/team/${teams[0]!.id}`);
  });
});
