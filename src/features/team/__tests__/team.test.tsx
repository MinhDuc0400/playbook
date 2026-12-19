/** Team page and join page (FR-TEAM-01, FR-TEAM-02) against the fake server through the real API client. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { freshDb, getPlayRow, getSpaceRow } from '@/db/__tests__/spaceFixtures';
import { makePlay } from '@/db/__tests__/fixtures';
import { SCHEMA_VERSION } from '@/domain/types';
import { t } from '@/i18n/vi';
import { createApiClient, OfflineError, type AppApi } from '@/sync/apiClient';
import { refreshSession, resetSession } from '@/sync/session';
import { syncOnce } from '@/sync/syncOnce';
import { createFakeApi, INVITE_TTL_MS } from '@/sync/__tests__/fakeApi';
import JoinPage from '../JoinPage';
import { PENDING_JOIN_KEY, PendingJoinRedirect } from '../pendingJoin';
import { settleTeamActions } from '../teamActions';
import TeamPage from '../TeamPage';

const auth = vi.hoisted(() => ({ social: vi.fn(async () => undefined) }));
const sessionCtl = vi.hoisted(() => ({ failRefresh: false }));
vi.mock('@/sync/session', async (orig) => {
  const real = await orig<typeof import('@/sync/session')>();
  return {
    ...real,
    refreshSession: async (...a: Parameters<typeof real.refreshSession>) => {
      if (sessionCtl.failRefresh) throw new Error('local database failed');
      return real.refreshSession(...a);
    },
  };
});
vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(async () => undefined), signIn: { social: auth.social } }),
}));

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };
const ME = 'sp-u1';
const NOW = Date.parse('2026-12-11T10:00:00Z');

type Fake = ReturnType<typeof createFakeApi>;

function Where(): JSX.Element {
  const l = useLocation();
  return <div data-testid="where">{l.pathname}</div>;
}

function mount(api: AppApi, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <PendingJoinRedirect />
      <Routes>
        <Route path="/" element={<p>playbook</p>} />
        <Route path="/team/:id" element={<TeamPage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function signedIn(fake: Fake): Promise<void> {
  await act(async () => {
    await refreshSession(fake);
  });
}

function setup() {
  const fake = createFakeApi({ user: USER, now: () => NOW });
  return { fake, api: createApiClient(fake.fetch) };
}

const where = () => screen.getByTestId('where').textContent;

beforeEach(async () => {
  // the components read the real clock; pin only Date so invite expiry matches the fake server's NOW
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  sessionCtl.failRefresh = false;
  await freshDb();
  resetSession();
  sessionStorage.clear();
  setActiveSpaceId('local');
});
afterEach(async () => {
  await settleTeamActions(); // no background sync may outlive its test's database
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('TeamPage', () => {
  it('T-TEAM-52 owner sees invite controls, member does not', async () => {
    const { fake, api } = setup();
    fake.seedTeam({
      id: 'mine',
      name: 'Ravens',
      others: [{ userId: 'u2', name: 'Bao', role: 'member', joinedAt: '2026-12-02T00:00:00Z' }],
    });
    fake.seedTeam({ id: 'theirs', name: 'Hawks', role: 'member' });
    await signedIn(fake);
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');

    // owner: members with roles, invite create + copy, active list with revoke, rename / delete, no leave
    const owner = mount(api, '/team/mine');
    expect(await screen.findByRole('heading', { name: 'Ravens' })).toBeInTheDocument();
    const members = await screen.findByRole('list', { name: t.team.page.members });
    await waitFor(() => expect(within(members).getAllByRole('listitem')).toHaveLength(2));
    expect(members).toHaveTextContent(`Coach ${t.team.page.you}`);
    expect(members).toHaveTextContent(t.team.page.roleOwner);
    expect(members).toHaveTextContent('Bao');
    expect(within(members).getAllByRole('button', { name: t.team.page.remove })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: t.team.page.leave })).toBeNull();
    expect(screen.getByRole('button', { name: t.team.page.delete })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.team.page.rename })).toBeInTheDocument();
    expect(screen.getByText(t.team.page.shares)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: t.team.page.createInvite }));
    const url = (await screen.findByLabelText(t.team.page.inviteUrl)) as HTMLInputElement;
    expect(url.value).toMatch(/^https:\/\/flagbook\.test\/join\/tok-\d+$/);
    await user.click(screen.getByRole('button', { name: t.team.page.copy }));
    expect(writeText).toHaveBeenCalledWith(url.value);
    expect(await screen.findByText(t.team.page.copied)).toBeInTheDocument();

    const active = await screen.findByRole('list', { name: t.team.page.activeInvites });
    await waitFor(() => expect(within(active).getAllByRole('listitem')).toHaveLength(1));
    // the list shows expiry and uses, never the URL
    expect(active).toHaveTextContent('0 lượt dùng');
    expect(active).not.toHaveTextContent('tok-');
    await user.click(within(active).getByRole('button', { name: t.team.page.revoke }));
    expect(await screen.findByText(t.team.page.noInvites)).toBeInTheDocument();
    expect(fake.state.invites[0]!.revoked).toBe(true);
    // the one-time URL of the revoked invite is gone too
    expect(screen.queryByLabelText(t.team.page.inviteUrl)).toBeNull();
    expect(screen.queryByRole('button', { name: t.team.page.copy })).toBeNull();
    owner.unmount();

    // member: member list and leave, nothing else
    mount(api, '/team/theirs');
    expect(await screen.findByRole('heading', { name: 'Hawks' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: t.team.page.members });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(screen.getByRole('button', { name: t.team.page.leave })).toBeInTheDocument();
    for (const name of [
      t.team.page.createInvite,
      t.team.page.remove,
      t.team.page.revoke,
      t.team.page.delete,
      t.team.page.rename,
    ])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('copy falls back to selecting the URL when the clipboard is unavailable', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'mine', name: 'Ravens' });
    await signedIn(fake);
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    mount(api, '/team/mine');
    await user.click(await screen.findByRole('button', { name: t.team.page.createInvite }));
    const url = (await screen.findByLabelText(t.team.page.inviteUrl)) as HTMLInputElement;
    await user.click(screen.getByRole('button', { name: t.team.page.copy }));
    expect(await screen.findByText(t.team.page.copyFallback)).toBeInTheDocument();
    expect(document.activeElement).toBe(url);
    expect([url.selectionStart, url.selectionEnd]).toEqual([0, url.value.length]);
  });

  it('copy falls back to selecting the URL when navigator.clipboard is undefined', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'mine', name: 'Ravens' });
    await signedIn(fake);
    const user = userEvent.setup();
    const saved = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    try {
      mount(api, '/team/mine');
      await user.click(await screen.findByRole('button', { name: t.team.page.createInvite }));
      const url = (await screen.findByLabelText(t.team.page.inviteUrl)) as HTMLInputElement;
      await user.click(screen.getByRole('button', { name: t.team.page.copy }));
      expect(await screen.findByText(t.team.page.copyFallback)).toBeInTheDocument();
      expect(document.activeElement).toBe(url);
      expect([url.selectionStart, url.selectionEnd]).toEqual([0, url.value.length]);
    } finally {
      if (saved) Object.defineProperty(navigator, 'clipboard', saved);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('T-TEAM-53 delete asks for the team name', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'mine', name: 'Ravens' });
    await signedIn(fake);
    await syncOnce(api); // this device has pulled the team before
    setActiveSpaceId('mine');
    const user = userEvent.setup();
    mount(api, '/team/mine');

    await user.click(await screen.findByRole('button', { name: t.team.page.delete }));
    const dialog = await screen.findByRole('dialog', { name: t.team.page.deleteConfirm.title });
    const confirm = within(dialog).getByRole('button', { name: t.team.page.deleteConfirm.confirm });
    const input = within(dialog).getByLabelText(t.team.page.deleteConfirm.label);
    expect(confirm).toBeDisabled();
    await user.type(input, 'ravens');
    expect(confirm).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'Ravens');
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() => expect(where()).toBe('/'));
    expect(fake.state.teams.get('mine')!.deleted).toBe(true);
    expect(getActiveSpaceId()).toBe(ME);
    // the session no longer lists the team; the next sync drops its local rows
    await waitFor(async () => expect(await getSpaceRow('mine')).toBeUndefined());
  });

  it('a member leaves: back to "Của tôi"; the owner is never offered leave', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'theirs', name: 'Hawks', role: 'member' });
    await signedIn(fake);
    setActiveSpaceId('theirs');
    const user = userEvent.setup();
    mount(api, '/team/theirs');
    await user.click(await screen.findByRole('button', { name: t.team.page.leave }));
    const dialog = await screen.findByRole('dialog', { name: t.team.page.leaveConfirm.title });
    await user.click(within(dialog).getByRole('button', { name: t.team.page.leaveConfirm.confirm }));
    await waitFor(() => expect(where()).toBe('/'));
    expect(getActiveSpaceId()).toBe(ME);
    expect(fake.state.teams.get('theirs')!.members.some((m) => m.userId === 'u1')).toBe(false);
  });

  it('owner removes a member after confirming', async () => {
    const { fake, api } = setup();
    fake.seedTeam({
      id: 'mine',
      name: 'Ravens',
      others: [{ userId: 'u2', name: 'Bao', role: 'member', joinedAt: '2026-12-02T00:00:00Z' }],
    });
    await signedIn(fake);
    const user = userEvent.setup();
    mount(api, '/team/mine');
    const members = await screen.findByRole('list', { name: t.team.page.members });
    await user.click(await within(members).findByRole('button', { name: t.team.page.remove }));
    const dialog = await screen.findByRole('dialog', { name: t.team.page.removeConfirm.title });
    expect(dialog).toHaveTextContent('Bao');
    await user.click(within(dialog).getByRole('button', { name: t.team.page.removeConfirm.confirm }));
    await waitFor(() => expect(within(members).getAllByRole('listitem')).toHaveLength(1));
    expect(fake.state.teams.get('mine')!.members.map((m) => m.userId)).toEqual(['u1']);
  });

  it('a failed remove shows the error; Cancel clears it for the next attempt', async () => {
    const { fake, api } = setup();
    fake.seedTeam({
      id: 'mine',
      name: 'Ravens',
      others: [{ userId: 'u2', name: 'Bao', role: 'member', joinedAt: '2026-12-02T00:00:00Z' }],
    });
    await signedIn(fake);
    const user = userEvent.setup();
    mount(
      {
        ...api,
        removeMember: async () => {
          throw new OfflineError();
        },
      },
      '/team/mine',
    );
    const members = await screen.findByRole('list', { name: t.team.page.members });
    await user.click(await within(members).findByRole('button', { name: t.team.page.remove }));
    let dialog = await screen.findByRole('dialog', { name: t.team.page.removeConfirm.title });
    await user.click(within(dialog).getByRole('button', { name: t.team.page.removeConfirm.confirm }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t.team.errors.offline);
    await user.click(within(dialog).getByRole('button', { name: t.team.page.removeConfirm.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(within(members).getByRole('button', { name: t.team.page.remove }));
    dialog = await screen.findByRole('dialog', { name: t.team.page.removeConfirm.title });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(fake.state.teams.get('mine')!.members).toHaveLength(2);
  });

  it('owner renames the team; the switcher name follows the session', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'mine', name: 'Ravens' });
    await signedIn(fake);
    const user = userEvent.setup();
    mount(api, '/team/mine');
    const input = await screen.findByLabelText(t.team.page.renameLabel);
    await user.clear(input);
    await user.type(input, 'Ravens B');
    await user.click(screen.getByRole('button', { name: t.team.page.rename }));
    expect(await screen.findByText(t.team.page.renamed)).toBeInTheDocument();
    expect(fake.state.teams.get('mine')!.name).toBe('Ravens B');
    await waitFor(async () => expect((await getSpaceRow('mine'))?.name).toBe('Ravens B'));
    expect(await screen.findByRole('heading', { name: 'Ravens B' })).toBeInTheDocument();
  });

  it('errors are shown and leave no half state (403 rename, offline delete, 409 owner leave)', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'mine', name: 'Ravens' });
    await signedIn(fake);
    setActiveSpaceId('mine');
    const user = userEvent.setup();
    const first = mount(api, '/team/mine');
    await screen.findByRole('heading', { name: 'Ravens' });

    // the server demoted us since the last refresh: rename is refused
    fake.state.spaces = fake.state.spaces.map((s) => (s.id === 'mine' ? { ...s, role: 'member' } : s));
    const input = screen.getByLabelText(t.team.page.renameLabel);
    await user.clear(input);
    await user.type(input, 'Other');
    await user.click(screen.getByRole('button', { name: t.team.page.rename }));
    expect(await screen.findByText(t.team.errors.forbidden)).toBeInTheDocument();
    expect(fake.state.teams.get('mine')!.name).toBe('Ravens');

    // offline delete: nothing changes locally
    const offline: AppApi = {
      ...api,
      deleteTeam: async () => {
        throw new OfflineError();
      },
    };
    fake.state.spaces = fake.state.spaces.map((s) => (s.id === 'mine' ? { ...s, role: 'owner' } : s));
    first.unmount();
    mount(offline, '/team/mine');
    await user.click(await screen.findByRole('button', { name: t.team.page.delete }));
    const dialog = await screen.findByRole('dialog', { name: t.team.page.deleteConfirm.title });
    await user.type(within(dialog).getByLabelText(t.team.page.deleteConfirm.label), 'Ravens');
    await user.click(within(dialog).getByRole('button', { name: t.team.page.deleteConfirm.confirm }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t.team.errors.offline);
    expect(getActiveSpaceId()).toBe('mine');
    expect(await getSpaceRow('mine')).toBeDefined();
    expect(fake.state.teams.get('mine')!.deleted).toBe(false);
  });

  it('a 409 on leave (owner) shows the owner-cannot-leave message', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 't', name: 'Hawks', role: 'member' });
    await signedIn(fake);
    setActiveSpaceId('t');
    // the server says we own it now (the local role is stale)
    fake.state.spaces = fake.state.spaces.map((s) => (s.id === 't' ? { ...s, role: 'owner' } : s));
    const user = userEvent.setup();
    mount(api, '/team/t');
    await user.click(await screen.findByRole('button', { name: t.team.page.leave }));
    const dialog = await screen.findByRole('dialog', { name: t.team.page.leaveConfirm.title });
    await user.click(within(dialog).getByRole('button', { name: t.team.page.leaveConfirm.confirm }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t.team.errors.ownerCannotLeave);
    expect(getActiveSpaceId()).toBe('t');
  });

  it('a team that is not in my spaces shows not-found', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'other', name: 'Other', role: null });
    await signedIn(fake);
    mount(api, '/team/other');
    expect(await screen.findByText(t.team.page.notFound)).toBeInTheDocument();
  });
});

describe('JoinPage', () => {
  function teamWithPlay(fake: Fake) {
    const team = fake.seedTeam({ id: 'team1', name: 'Ravens', role: null });
    const { id: _id, ...data } = makePlay('tp1', { name: 'Team play' });
    fake.state.records.set('tp1', {
      id: 'tp1',
      kind: 'play',
      spaceId: team.id,
      data: { id: 'tp1', ...data },
      schemaVersion: SCHEMA_VERSION,
      originId: null,
      createdBy: 'owner-1',
      version: ++fake.state.counter,
      deleted: false,
    });
    return fake.seedInvite(team.id);
  }

  it('T-TEAM-54 join page accepts and activates the team', async () => {
    const { fake, api } = setup();
    const invite = teamWithPlay(fake);
    await signedIn(fake);
    setActiveSpaceId(ME);
    const user = userEvent.setup();
    mount(api, `/join/${invite.token}`);

    expect(await screen.findByText(t.team.join.invitedTo('Ravens'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t.team.join.accept('Ravens') }));

    await waitFor(() => expect(where()).toBe('/'));
    expect(getActiveSpaceId()).toBe('team1');
    expect(fake.state.spaces.find((s) => s.id === 'team1')).toMatchObject({ role: 'member' });
    expect(await getSpaceRow('team1')).toMatchObject({ role: 'member', name: 'Ravens' });
    // the sync after accept brought the team's records
    expect(await getPlayRow('tp1')).toMatchObject({ spaceId: 'team1', name: 'Team play' });
  });

  it('T-TEAM-55 expired invite shows the gone message', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'team1', name: 'Ravens', role: null });
    const expired = fake.seedInvite('team1', { expiresAt: NOW - 1 });
    const revoked = fake.seedInvite('team1', { revoked: true, expiresAt: NOW + INVITE_TTL_MS });
    await signedIn(fake);
    setActiveSpaceId(ME);
    const first = mount(api, `/join/${expired.token}`);
    expect(await screen.findByText(t.team.join.gone)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.team.join.accept('Ravens') })).toBeNull();
    first.unmount();
    mount(api, `/join/${revoked.token}`);
    expect(await screen.findByText(t.team.join.gone)).toBeInTheDocument();
    expect(getActiveSpaceId()).toBe(ME);
  });

  it('a link that expires between preview and accept shows the gone message and changes nothing', async () => {
    let now = NOW;
    const fake = createFakeApi({ user: USER, now: () => now });
    const api = createApiClient(fake.fetch);
    const invite = teamWithPlay(fake);
    await signedIn(fake);
    setActiveSpaceId(ME);
    mount(api, `/join/${invite.token}`);
    const accept = await screen.findByRole('button', { name: t.team.join.accept('Ravens') });
    now += INVITE_TTL_MS;
    fireEvent.click(accept);
    expect(await screen.findByText(t.team.join.gone)).toBeInTheDocument();
    expect(getActiveSpaceId()).toBe(ME);
    expect(await getSpaceRow('team1')).toBeUndefined();
  });

  it('alreadyMember shows the team with "Mở đội", which activates it', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'team1', name: 'Ravens', role: 'member', ownerId: 'owner-1' });
    const invite = fake.seedInvite('team1');
    await signedIn(fake);
    setActiveSpaceId(ME);
    const user = userEvent.setup();
    mount(api, `/join/${invite.token}`);
    expect(await screen.findByText(t.team.join.alreadyMember('Ravens'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.team.join.accept('Ravens') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t.team.join.open }));
    await waitFor(() => expect(where()).toBe('/'));
    expect(getActiveSpaceId()).toBe('team1');
    expect(fake.state.invites[0]!.uses).toBe(0);
  });

  it('"Mở đội" failing shows a visible error and stays on the page', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'team1', name: 'Ravens', role: 'member', ownerId: 'owner-1' });
    const invite = fake.seedInvite('team1');
    await signedIn(fake);
    setActiveSpaceId(ME);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const user = userEvent.setup();
    mount(api, `/join/${invite.token}`);
    const open = await screen.findByRole('button', { name: t.team.join.open });
    sessionCtl.failRefresh = true; // an unexpected failure (e.g. the local database) while opening
    await user.click(open);
    expect(await screen.findByRole('alert')).toHaveTextContent(t.team.errors.generic);
    expect(where()).toBe(`/join/${invite.token}`);
    expect(getActiveSpaceId()).toBe(ME);
    expect(warn).toHaveBeenCalledWith('team action failed', expect.any(Error));
    expect(open).toBeEnabled();
  });

  it('offline shows the offline message', async () => {
    const { fake, api } = setup();
    const invite = teamWithPlay(fake);
    await signedIn(fake);
    const offline: AppApi = {
      ...api,
      previewInvite: async () => {
        throw new OfflineError();
      },
    };
    mount(offline, `/join/${invite.token}`);
    expect(await screen.findByText(t.team.join.offline)).toBeInTheDocument();
  });

  it('signed out: asks to sign in and keeps the token for after the redirect', async () => {
    const { fake, api } = setup();
    const invite = teamWithPlay(fake);
    await act(async () => {
      await refreshSession({ ...api, me: async () => null });
    });
    const user = userEvent.setup();
    mount(api, `/join/${invite.token}`);
    await user.click(await screen.findByRole('button', { name: t.team.join.signIn }));
    expect(auth.social).toHaveBeenCalledWith(expect.objectContaining({ provider: 'google' }));
    expect(sessionStorage.getItem(PENDING_JOIN_KEY)).toBe(invite.token);
    expect(screen.queryByText(t.team.join.invitedTo('Ravens'))).toBeNull();
  });

  it('opening /join/X signed out, leaving without clicking sign-in, then signing in does not redirect', async () => {
    const { fake, api } = setup();
    const invite = teamWithPlay(fake);
    await act(async () => {
      await refreshSession({ ...api, me: async () => null });
    });
    const view = mount(api, `/join/${invite.token}`);
    expect(await screen.findByRole('button', { name: t.team.join.signIn })).toBeInTheDocument();
    expect(sessionStorage.getItem(PENDING_JOIN_KEY)).toBeNull();
    view.unmount();

    await signedIn(fake);
    mount(api, '/');
    await act(async () => {
      await Promise.resolve();
    });
    expect(where()).toBe('/');
  });

  it('after sign-in the app comes back to /join/<token>, once', async () => {
    const { fake, api } = setup();
    const invite = teamWithPlay(fake);
    sessionStorage.setItem(PENDING_JOIN_KEY, invite.token);
    await signedIn(fake);
    mount(api, '/');
    await waitFor(() => expect(where()).toBe(`/join/${invite.token}`));
    expect(await screen.findByText(t.team.join.invitedTo('Ravens'))).toBeInTheDocument();
    expect(sessionStorage.getItem(PENDING_JOIN_KEY)).toBeNull();
  });

  it('a pending token is not followed while signed out', async () => {
    const { api } = setup();
    sessionStorage.setItem(PENDING_JOIN_KEY, 'tok-x');
    await act(async () => {
      await refreshSession({ ...api, me: async () => null });
    });
    mount(api, '/');
    await act(async () => {
      await Promise.resolve();
    });
    expect(where()).toBe('/');
    expect(sessionStorage.getItem(PENDING_JOIN_KEY)).toBe('tok-x');
  });
});
