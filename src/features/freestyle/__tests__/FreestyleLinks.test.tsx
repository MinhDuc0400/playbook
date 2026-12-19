import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePlay, makeSettings } from '@/db/__tests__/fixtures';
import { playsRepo, settingsRepo } from '@/db/repos';
import type { Play } from '@/domain/types';
import { t } from '@/i18n/vi';
import { useEditorStore } from '@/store/editorStore';
import FreestylePage from '../FreestylePage';
import { DRAFT_KEY } from '../draft';

vi.mock('@/db/errors', () => ({ onDbError: vi.fn(() => () => undefined) }));
vi.mock('@/app/BackupBanner', () => ({ BackupBanner: () => null }));

const store = () => useEditorStore.getState();
const draftOff = (): Play =>
  makePlay('draft-o', {
    side: 'offense',
    players: [{ id: 'dp1', role: 'QB', label: 'Q', start: { x: 1, y: -4 }, actions: [] }],
  });
const draftDef = (): Play =>
  makePlay('draft-d', {
    side: 'defense',
    players: [{ id: 'dd1', role: 'CB', label: 'A', start: { x: 4, y: 5 }, actions: [] }],
  });
const savedOff = (): Play => makePlay('o1', { side: 'offense' });
const savedDef = (): Play =>
  makePlay('d1', {
    side: 'defense',
    players: [
      { id: 'd1-a', role: 'CB', label: 'A', start: { x: 5, y: 5 }, actions: [] },
      { id: 'd1-b', role: 'CB', label: 'B', start: { x: -5, y: 5 }, actions: [] },
    ],
  });

function Where(): JSX.Element {
  return <div data-testid="search">{useLocation().search}</div>;
}
async function mount(search: string) {
  render(
    <MemoryRouter initialEntries={[`/freestyle${search}`]}>
      <Where />
      <Routes>
        <Route path="/freestyle" element={<FreestylePage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByTestId('freestyle-page');
}
const ids = (side: 'offense' | 'defense'): string[] => {
  const s = store();
  const p = s.play?.side === side ? s.play : s.companion;
  return (p?.players ?? []).map((x) => x.role + x.label);
};

beforeEach(async () => {
  localStorage.clear();
  for (const p of await playsRepo.list()) await playsRepo.remove(p.id);
  await settingsRepo.put(makeSettings());
  await playsRepo.put(savedOff());
  await playsRepo.put(savedDef());
  await playsRepo.put(makePlay('o7', { side: 'offense', format: '7v7' }));
  localStorage.setItem(
    DRAFT_KEY,
    JSON.stringify({ v: 1, offense: draftOff(), defense: draftDef(), activeSide: 'offense' }),
  );
  store().load(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FR-FS-13 URL entry points', () => {
  it('?offense loads that side, keeps the other, and one undo restores the draft', async () => {
    await mount('?offense=o1');
    await waitFor(() => expect(ids('offense')).toEqual(['QBQ', 'WRX']));
    expect(ids('defense')).toEqual(['CBA']);
    expect(store().sources.offense?.playId).toBe('o1');
    store().undo();
    expect(ids('offense')).toEqual(['QBQ']);
    expect(store().play?.players[0]?.id).toBe('dp1');
    expect(screen.queryByTestId('fs-link-notice')).toBeNull();
  });

  it('?offense&defense loads both', async () => {
    await mount('?offense=o1&defense=d1');
    await waitFor(() => expect(ids('defense')).toEqual(['CBA', 'CBB']));
    expect(ids('offense')).toEqual(['QBQ', 'WRX']);
    expect(store().sources.defense?.playId).toBe('d1');
  });

  it.each([
    ['a defense play on offense', '?offense=d1'],
    ['a 7v7 play', '?offense=o7'],
    ['a missing play', '?offense=missing'],
  ])('%s leaves the board unchanged and shows the notice', async (_n, search) => {
    await mount(search);
    expect((await screen.findByTestId('fs-link-notice')).textContent).toBe(t.freestyle.pick.notFound);
    expect(ids('offense')).toEqual(['QBQ']);
    expect(ids('defense')).toEqual(['CBA']);
  });

  it('a valid side still loads when the other param is invalid', async () => {
    await mount('?offense=missing&defense=d1');
    await screen.findByTestId('fs-link-notice');
    await waitFor(() => expect(ids('defense')).toEqual(['CBA', 'CBB']));
    expect(ids('offense')).toEqual(['QBQ']);
  });

  it('removes the params after reading', async () => {
    await mount('?offense=o1&defense=nope');
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe(''));
  });
});
