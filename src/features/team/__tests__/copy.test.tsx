/** "Đưa vào đội" and "Nhân bản về của tôi" in the UI (FR-TEAM-05, FR-TEAM-06, spec "Copy rules"). */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { makeInstall, makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import { freshDb, putStored, setSessionSnapshot } from '@/db/__tests__/spaceFixtures';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { listOutbox } from '@/db/outbox';
import { loadSpaceRecords } from '@/db/repos/copy';
import { createDefaultSettings } from '@/domain/defaults';
import type { Play } from '@/domain/types';
import EditorPage from '@/features/editor/EditorPage';
import InstallDetailPage from '@/features/install/InstallDetailPage';
import { MatchupList } from '@/features/playbook/MatchupList';
import { PlayCard } from '@/features/playbook/PlayCard';
import { t } from '@/i18n/vi';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { useEditorStore } from '@/store/editorStore';

const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const MINE = 'sp-u1';
const TEAM = 'team-1';
const personal: SpaceInfo = { id: MINE, kind: 'personal', name: 'Coach', role: 'owner', ownerId: 'u1' };
const member: SpaceInfo = { id: TEAM, kind: 'team', name: 'Đội A', role: 'member', ownerId: 'boss' };
const settings = createDefaultSettings();
const s = t.team.copy;

const inMine = <T extends object>(rec: T, extra: object = {}) => ({ ...rec, spaceId: MINE, ...extra });
const inTeam = <T extends object>(rec: T, createdBy: string, extra: object = {}) => ({
  ...rec,
  spaceId: TEAM,
  createdBy,
  version: 2,
  ...extra,
});

function Where(): JSX.Element {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function mount(element: JSX.Element, path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/" element={element} />
        <Route path="/install/:id" element={<InstallDetailPage />} />
        <Route path="/play/:id" element={<p>editor</p>} />
        <Route path="/matchup/:id" element={<p>matchup</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const card = (play: Play) => <PlayCard play={play} field={settings.fields['5v5']} matchupCount={0} />;
const where = () => screen.getByTestId('where').textContent;

beforeEach(async () => {
  await freshDb();
  await setSessionSnapshot(ME, [personal, member]);
  setActiveSpaceId(MINE);
});

afterEach(() => setActiveSpaceId(LOCAL_SPACE_ID));

/** Opens "Đưa vào đội" behind `testId` and picks the team. */
async function copyIn(user: ReturnType<typeof userEvent.setup>, testId: string): Promise<HTMLElement> {
  await user.click(await screen.findByTestId(testId));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(s.pickTeam)).toBeInTheDocument();
  await user.click(within(dialog).getByTestId(`copy-team-${TEAM}`));
  return dialog;
}

describe('Đưa vào đội', () => {
  it('T-TEAM-70 copy a play into a team', async () => {
    const play = makePlay('p1', { name: 'Mesh' });
    await putStored({ plays: [inMine(play)] });
    const user = userEvent.setup();
    mount(card(play));
    const dialog = await copyIn(user, 'card-copy-in-p1');

    expect(await within(dialog).findByTestId('copy-done')).toHaveTextContent(s.copied('Đội A'));
    const [copy, ...rest] = (await loadSpaceRecords(TEAM)).plays;
    expect(rest).toEqual([]);
    expect(copy).toMatchObject({ name: 'Mesh', originId: 'p1', spaceId: TEAM });
    expect(copy?.id).not.toBe('p1');
    expect(copy?.createdBy).toBeUndefined();
    expect((await listOutbox(TEAM)).map((e) => [e.recordId, e.op, e.baseVersion])).toEqual([
      [copy?.id, 'put', null],
    ]);
    // stays in the personal space until "Mở trong đội"
    expect(getActiveSpaceId()).toBe(MINE);
    expect(where()).toBe('/');

    await user.click(within(dialog).getByTestId('copy-open'));
    expect(getActiveSpaceId()).toBe(TEAM);
    expect(where()).toBe(`/play/${copy?.id}`);
  });

  it('the team picker shows even when there is only one team', async () => {
    const play = makePlay('p1');
    await putStored({ plays: [inMine(play)] });
    const user = userEvent.setup();
    mount(card(play));
    await user.click(await screen.findByTestId('card-copy-in-p1'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByTestId(/^copy-team-/)).toHaveLength(1);
    expect(await loadSpaceRecords(TEAM)).toMatchObject({ plays: [] });
  });

  it('T-TEAM-71 copy an install from its page brings its matchups and plays', async () => {
    await putStored({
      plays: [inMine(makePlay('o')), inMine(makePlay('d', { side: 'defense' }))],
      matchups: [inMine(makeMatchup('m', 'o', 'd'))],
      installs: [inMine(makeInstall('i', ['m'], { name: 'Week 1' }))],
    });
    const user = userEvent.setup();
    mount(<p>home</p>, '/install/i');
    const dialog = await copyIn(user, 'install-copy-in');
    await within(dialog).findByTestId('copy-done');
    const team = await loadSpaceRecords(TEAM);
    expect(team.installs.map((r) => [r.name, r.originId])).toEqual([['Week 1', 'i']]);
    expect(team.matchups.map((r) => r.originId)).toEqual(['m']);
    expect(team.plays.map((r) => r.originId).sort()).toEqual(['d', 'o']);
    await user.click(within(dialog).getByTestId('copy-open'));
    expect(where()).toBe(`/install/${team.installs[0]?.id}`);
  });

  it('T-TEAM-72 second copy of the same origin asks update or new', async () => {
    const play = makePlay('p1', { name: 'Mesh' });
    await putStored({ plays: [inMine(play)] });
    const user = userEvent.setup();
    mount(card(play));
    let dialog = await copyIn(user, 'card-copy-in-p1');
    await within(dialog).findByTestId('copy-done');
    await user.click(within(dialog).getByTestId('copy-close'));

    dialog = await copyIn(user, 'card-copy-in-p1');
    expect(await within(dialog).findByText(s.ask('Đội A'))).toBeInTheDocument();
    expect(within(dialog).getByTestId('copy-update')).toHaveTextContent(s.update);
    await user.click(within(dialog).getByTestId('copy-new'));
    expect(await within(dialog).findByTestId('copy-done')).toHaveTextContent(s.copied('Đội A'));
    const plays = (await loadSpaceRecords(TEAM)).plays;
    expect(plays).toHaveLength(2);
    expect(plays.every((p) => p.originId === 'p1')).toBe(true);
  });

  it('T-TEAM-73 update overwrites the team copy and lists blocked dependencies', async () => {
    const o = makePlay('o', { name: 'Mesh v2' });
    const d = makePlay('d', { side: 'defense', name: 'Cover 2 v2' });
    await putStored({
      plays: [
        inMine(o, { originId: 'to' }),
        inMine(d, { originId: 'td' }),
        inTeam(makePlay('to', { name: 'Mesh' }), 'u1'),
        inTeam(makePlay('td', { side: 'defense', name: 'Cover 2' }), 'u2'),
      ],
      matchups: [
        inMine(makeMatchup('m', 'o', 'd', { name: 'Mesh vs C2 v2' }), { originId: 'tm' }),
        inTeam(makeMatchup('tm', 'to', 'td', { name: 'Mesh vs C2' }), 'u1'),
      ],
    });
    const user = userEvent.setup();
    mount(<MatchupList plays={[o, d]} settings={settings} />);
    const dialog = await copyIn(user, 'mrow-copy-in-m');
    await user.click(await within(dialog).findByTestId('copy-update'));

    expect(await within(dialog).findByTestId('copy-done')).toHaveTextContent(s.updated('Đội A'));
    const blocked = within(dialog).getByTestId('copy-blocked');
    expect(blocked).toHaveTextContent(s.blocked);
    expect(blocked).toHaveTextContent('Play: Cover 2');
    const team = await loadSpaceRecords(TEAM);
    expect(team.matchups).toEqual([
      expect.objectContaining({ id: 'tm', name: 'Mesh vs C2 v2', createdBy: 'u1', version: 2 }),
    ]);
    expect(team.plays.find((p) => p.id === 'to')).toMatchObject({ name: 'Mesh v2', createdBy: 'u1' });
    expect(team.plays.find((p) => p.id === 'td')).toMatchObject({ name: 'Cover 2', createdBy: 'u2' });
    await user.click(within(dialog).getByTestId('copy-open'));
    expect(where()).toBe('/matchup/tm');
  });

  it('a match of another member is not offered for update: a new copy is added, with a notice', async () => {
    const play = makePlay('p1', { name: 'Smash 2' });
    await putStored({
      plays: [inMine(play, { originId: 'tp' }), inTeam(makePlay('tp', { name: 'Smash' }), 'u2')],
    });
    const user = userEvent.setup();
    mount(card(play));
    const dialog = await copyIn(user, 'card-copy-in-p1');
    expect(await within(dialog).findByTestId('copy-done')).toHaveTextContent(s.copied('Đội A'));
    expect(within(dialog).queryByTestId('copy-update')).toBeNull();
    expect(within(dialog).getByTestId('copy-not-writable')).toHaveTextContent(s.notWritable);
    const plays = (await loadSpaceRecords(TEAM)).plays;
    expect(plays.find((p) => p.id === 'tp')).toMatchObject({ name: 'Smash', createdBy: 'u2' });
    expect(plays.find((p) => p.id !== 'tp')).toMatchObject({ name: 'Smash 2', originId: 'p1' });
  });

  it('no "Đưa vào đội" without a team, and no copy action at all when signed out', async () => {
    const play = makePlay('p1');
    await putStored({ plays: [inMine(play)] });
    await setSessionSnapshot(ME, [personal]);
    const view = mount(card(play));
    await screen.findByTestId('card-p1');
    // spaces have loaded (the personal row is there) and still nothing
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('card-copy-in-p1')).toBeNull();
    expect(screen.queryByTestId('card-copy-out-p1')).toBeNull();
    view.unmount();

    await freshDb();
    setActiveSpaceId(LOCAL_SPACE_ID);
    mount(card(play));
    await screen.findByTestId('card-p1');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('card-copy-in-p1')).toBeNull();
    expect(screen.queryByTestId('card-copy-out-p1')).toBeNull();
  });
});

describe('Nhân bản về của tôi', () => {
  beforeEach(() => setActiveSpaceId(TEAM));

  it('a team play card copies into the personal space and opens the copy', async () => {
    const play = makePlay('tp', { name: 'Smash' });
    await putStored({ plays: [inTeam(play, 'u1')] }); // the user's own: offered too, not only read-only
    const user = userEvent.setup();
    mount(card(play));
    expect(screen.queryByTestId('card-copy-in-tp')).toBeNull();
    await user.click(await screen.findByTestId('card-copy-out-tp'));
    await waitFor(() => expect(getActiveSpaceId()).toBe(MINE));
    const [copy] = (await loadSpaceRecords(MINE)).plays;
    expect(copy).toMatchObject({ name: 'Smash', originId: 'tp', spaceId: MINE });
    expect(where()).toBe(`/play/${copy?.id}`);
  });

  it('a team matchup row copies with its plays and opens the matchup page', async () => {
    const o = makePlay('o');
    const d = makePlay('d', { side: 'defense' });
    await putStored({
      plays: [inTeam(o, 'u2'), inTeam(d, 'u2')],
      matchups: [inTeam(makeMatchup('m', 'o', 'd'), 'u2')],
    });
    const user = userEvent.setup();
    mount(<MatchupList plays={[o, d]} settings={settings} />);
    await user.click(await screen.findByTestId('mrow-copy-out-m'));
    await waitFor(() => expect(getActiveSpaceId()).toBe(MINE));
    const mine = await loadSpaceRecords(MINE);
    expect(mine.plays).toHaveLength(2);
    expect(mine.matchups.map((m) => m.originId)).toEqual(['m']);
    expect(where()).toBe(`/matchup/${mine.matchups[0]?.id}`);
  });

  it('a team install copies from its page and opens the copy', async () => {
    await putStored({
      plays: [inTeam(makePlay('o'), 'u2'), inTeam(makePlay('d', { side: 'defense' }), 'u2')],
      matchups: [inTeam(makeMatchup('m', 'o', 'd'), 'u2')],
      installs: [inTeam(makeInstall('i', ['m']), 'u2')],
    });
    const user = userEvent.setup();
    mount(<p>home</p>, '/install/i');
    await user.click(await screen.findByTestId('install-copy-out'));
    await waitFor(() => expect(getActiveSpaceId()).toBe(MINE));
    const mine = await loadSpaceRecords(MINE);
    expect(mine.installs.map((i) => i.originId)).toEqual(['i']);
    await waitFor(() => expect(where()).toBe(`/install/${mine.installs[0]?.id}`));
    expect(await screen.findByTestId('install-detail-page')).toBeInTheDocument();
  });
});

describe('editor', () => {
  const api = createFakeApi({ user: ME });

  function renderEditor(id: string) {
    return render(
      <MemoryRouter initialEntries={[`/play/${id}`]}>
        <Where />
        <Routes>
          <Route path="/play/:id" element={<EditorPage api={api} />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    useEditorStore.getState().setReadOnly(false);
    useEditorStore.getState().load(null);
  });

  it('the read-only banner copies the play out and opens the copy in the editor', async () => {
    await putStored({ plays: [inTeam(makePlay('tp', { name: 'Smash' }), 'u2')] });
    setActiveSpaceId(TEAM);
    const user = userEvent.setup();
    renderEditor('tp');
    const banner = await screen.findByTestId('readonly-banner');
    const btn = await within(banner).findByTestId('btn-copy-out');
    await waitFor(() => expect(btn).toBeEnabled());
    await user.click(btn);
    await waitFor(() => expect(getActiveSpaceId()).toBe(MINE));
    const [copy] = (await loadSpaceRecords(MINE)).plays;
    expect(copy).toMatchObject({ name: 'Smash', originId: 'tp' });
    await waitFor(() => expect(where()).toBe(`/play/${copy?.id}`));
    await waitFor(() => expect(screen.queryByTestId('readonly-banner')).toBeNull());
  });

  it('a personal play offers "Đưa vào đội" in the top bar', async () => {
    await putStored({ plays: [inMine(makePlay('p1'))] });
    const user = userEvent.setup();
    renderEditor('p1');
    const dialog = await copyIn(user, 'btn-copy-in');
    await within(dialog).findByTestId('copy-done');
    expect((await loadSpaceRecords(TEAM)).plays.map((p) => p.originId)).toEqual(['p1']);
  });
});
