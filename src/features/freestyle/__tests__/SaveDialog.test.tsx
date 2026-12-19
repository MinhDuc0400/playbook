import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { makePlay, makeSettings } from '@/db/__tests__/fixtures';
import { freshDb, putStored } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { playContent } from '@/domain/playContent';
import { playsRepo, settingsRepo } from '@/db/repos';
import type { Stored } from '@/domain/spaces';
import type { Play } from '@/domain/types';
import { t } from '@/i18n/vi';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { refreshSession, resetSession } from '@/sync/session';
import { useEditorStore } from '@/store/editorStore';
import FreestylePage from '../FreestylePage';
import { sourceOf, toBoard } from '../sources';

vi.mock('@/db/errors', () => ({ onDbError: vi.fn(() => () => undefined) }));
vi.mock('@/app/BackupBanner', () => ({ BackupBanner: () => null }));

const store = () => useEditorStore.getState();
const savedOff = (over: Partial<Play> = {}): Play => makePlay('orig', { name: 'Orig', ...over });
const emptyDef = (): Play => makePlay('d0', { side: 'defense', players: [] });

async function mount() {
  render(
    <MemoryRouter initialEntries={['/freestyle']}>
      <Routes>
        <Route path="/freestyle" element={<FreestylePage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByTestId('freestyle-page');
}

/** Load the saved play 'orig' into the offense side, with its source. */
async function loadOrig(edit = false): Promise<void> {
  const saved = (await playsRepo.get('orig'))!;
  const board = toBoard(saved, 1);
  if (edit) board.players[1]!.start = { x: 6, y: 2 };
  act(() => store().loadPair(board, emptyDef(), 'offense', { offense: sourceOf(saved as Stored<Play>) }));
}

const open = async () => {
  fireEvent.click(screen.getByTestId('fs-save'));
  await screen.findByTestId('fs-save-dialog');
  await screen.findByTestId('fs-save-row-offense');
};

beforeEach(async () => {
  await freshDb();
  localStorage.clear();
  await settingsRepo.put(makeSettings());
  store().load(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetSession();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('FR-FS-10 save dialog', () => {
  it('defaults to a new play with the typed name and leaves the original alone', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    expect(screen.getByTestId('fs-save-new-offense')).toBeChecked();
    fireEvent.change(screen.getByTestId('fs-save-name-offense'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    expect(await screen.findByTestId('fs-saved')).toHaveTextContent(t.freestyle.saved);
    const plays = await playsRepo.list();
    expect(plays).toHaveLength(2);
    expect(plays.find((p) => p.name === 'Mine')?.tags).toContain('freestyle');
    expect((await playsRepo.get('orig'))?.players[1]?.start).toEqual({ x: -8, y: 0 });
  });

  it('overwrite keeps the original id and name and takes the board players', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    fireEvent.click(screen.getByTestId('fs-save-overwrite-offense'));
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    await screen.findByTestId('fs-saved');
    const plays = await playsRepo.list();
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({ id: 'orig', name: 'Orig' });
    expect(plays[0]?.players[1]?.start).toEqual({ x: 6, y: 2 });
  });

  it('each open starts fresh: the overwrite choice does not survive a cancel', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    fireEvent.click(screen.getByTestId('fs-save-overwrite-offense'));
    expect(screen.getByTestId('fs-save-overwrite-offense')).toBeChecked();
    fireEvent.click(screen.getByText(t.freestyle.saveDialog.cancel));
    await waitFor(() => expect(screen.queryByTestId('fs-save-dialog')).toBeNull());
    // Hold the plan load of the second open pending: nothing of the first open may show or be confirmable.
    vi.spyOn(playsRepo, 'get').mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByTestId('fs-save'));
    expect(screen.getByTestId('fs-save-dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('fs-save-overwrite-offense')).toBeNull();
    expect(screen.getByTestId('fs-save-confirm')).toBeDisabled();
  });

  it('overwrite re-reads the original, keeping a name changed after the dialog opened', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    await playsRepo.put({ ...(await playsRepo.get('orig'))!, name: 'Renamed', tags: ['t'] });
    fireEvent.click(screen.getByTestId('fs-save-overwrite-offense'));
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    await screen.findByTestId('fs-saved');
    const saved = await playsRepo.get('orig');
    expect(saved).toMatchObject({ name: 'Renamed', tags: ['t'] });
    expect(saved?.players[1]?.start).toEqual({ x: 6, y: 2 });
    expect(store().sources.offense?.playId).toBe('orig');
    expect(store().sources.offense?.baseline).toEqual(playContent(store().play!));
  });

  it('a failing read-back does not count as a failed save', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    const put = playsRepo.put.bind(playsRepo);
    vi.spyOn(playsRepo, 'put').mockImplementation(async (rec) => {
      await put(rec);
      vi.spyOn(playsRepo, 'get').mockRejectedValue(new Error('read'));
    });
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    expect(await screen.findByTestId('fs-saved')).toBeInTheDocument();
    expect(screen.queryByTestId('fs-save-error')).toBeNull();
  });

  it('disables overwrite for a play of another team member', async () => {
    const fake = createFakeApi({ user: { id: 'u1', name: 'Coach', email: 'c@example.com' } });
    fake.seedTeam({
      id: 'team-1',
      name: 'Đội A',
      role: 'member',
      ownerId: 'boss',
      others: [{ userId: 'u2', name: 'Lan', role: 'member', joinedAt: '2026-12-01T00:00:00.000Z' }],
    });
    await refreshSession(fake);
    setActiveSpaceId('team-1');
    await putStored({
      plays: [{ ...savedOff(), spaceId: 'team-1', createdBy: 'u2', version: 1 }],
    });
    await mount();
    await loadOrig(true);
    await open();
    expect(screen.getByTestId('fs-save-overwrite-offense')).toBeDisabled();
    expect(screen.getByTestId('fs-save-row-offense')).toHaveTextContent(
      t.freestyle.saveDialog.blocked.notWritable,
    );
  });

  it('after a save the side is unchanged, and a later edit offers overwriting the written play', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    await screen.findByTestId('fs-saved');
    await waitFor(() => expect(screen.queryByTestId('fs-save-dialog')).toBeNull());
    const written = (await playsRepo.list()).find((p) => p.id !== 'orig')!;
    expect(store().sources.offense?.playId).toBe(written.id);

    await open();
    expect(screen.getByTestId('fs-save-row-offense')).toHaveAttribute('data-mode', 'unchanged');
    fireEvent.click(screen.getByText(t.freestyle.saveDialog.cancel));
    await waitFor(() => expect(screen.queryByTestId('fs-save-dialog')).toBeNull());

    act(() =>
      store().apply('move', (p) => ({
        ...p,
        players: p.players.map((s, i) => (i === 1 ? { ...s, start: { x: 3, y: 3 } } : s)),
      })),
    );
    await open();
    expect(screen.getByTestId('fs-save-row-offense')).toHaveAttribute('data-mode', 'edited');
    expect(screen.getByTestId('fs-save-overwrite-offense')).toBeEnabled();
    expect(screen.getByTestId('fs-save-row-offense')).toHaveTextContent(
      t.freestyle.saveDialog.overwrite(written.name),
    );
  });

  it('confirming with only unchanged rows writes nothing and shows no "Đã lưu"', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(false);
    await open();
    expect(screen.getByTestId('fs-save-row-offense')).toHaveAttribute('data-mode', 'unchanged');
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    await waitFor(() => expect(screen.queryByTestId('fs-save-dialog')).toBeNull());
    expect(screen.queryByTestId('fs-saved')).toBeNull();
    expect(await playsRepo.list()).toHaveLength(1);
  });

  it('"Đã lưu" goes away when the board is edited afterwards', async () => {
    await playsRepo.put(savedOff());
    await mount();
    await loadOrig(true);
    await open();
    fireEvent.click(screen.getByTestId('fs-save-confirm'));
    await screen.findByTestId('fs-saved');
    act(() =>
      store().apply('move', (p) => ({
        ...p,
        players: p.players.map((s, i) => (i === 1 ? { ...s, start: { x: 3, y: 3 } } : s)),
      })),
    );
    await waitFor(() => expect(screen.queryByTestId('fs-saved')).toBeNull());
  });

  it('is disabled when both sides are empty', async () => {
    await mount();
    expect(screen.getByTestId('fs-save')).toBeDisabled();
  });
});
