import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePlay } from '@/db/__tests__/fixtures';
import { freshDb } from '@/db/__tests__/spaceFixtures';
import { playsRepo } from '@/db/repos';
import type { Side } from '@/domain/types';
import { t } from '@/i18n/vi';
import { useEditorStore } from '@/store/editorStore';
import { FreestyleTopBar } from '../FreestyleTopBar';
import { PlayPickerDialog } from '../PlayPickerDialog';
import { emptyPlay } from '../trayOps';

vi.mock('@/db/errors', () => ({ onDbError: vi.fn(() => () => undefined) }));

const store = () => useEditorStore.getState();

async function seed(): Promise<void> {
  await playsRepo.put(makePlay('smash', { name: 'Smash', side: 'offense', updatedAt: 200 }));
  await playsRepo.put(makePlay('old', { name: 'Đường chéo', side: 'offense', updatedAt: 100 }));
  await playsRepo.put(makePlay('seven', { name: 'Seven', side: 'offense', format: '7v7', updatedAt: 300 }));
  await playsRepo.put(makePlay('cover', { name: 'Cover 3', side: 'defense', updatedAt: 400 }));
}

beforeEach(async () => {
  await freshDb();
  store().load(null);
  store().loadPair(emptyPlay('offense'), emptyPlay('defense'), 'offense');
});
afterEach(cleanup);

function open(side: Side = 'offense', onClose = vi.fn()) {
  render(<PlayPickerDialog side={side} open onClose={onClose} />);
  return onClose;
}

describe('PlayPickerDialog (FR-FS-13)', () => {
  it('lists only 5v5 plays of that side, newest first', async () => {
    await seed();
    open('offense');
    await screen.findByTestId('fs-pick-item-smash');
    const ids = screen.getAllByTestId(/^fs-pick-item-/).map((e) => e.getAttribute('data-testid'));
    expect(ids).toEqual(['fs-pick-item-smash', 'fs-pick-item-old']);
  });

  it('searches by name ignoring case and accents', async () => {
    await seed();
    open('offense');
    await screen.findByTestId('fs-pick-item-smash');
    fireEvent.change(screen.getByTestId('fs-pick-search'), { target: { value: 'DUONG' } });
    expect(screen.queryByTestId('fs-pick-item-smash')).toBeNull();
    expect(screen.getByTestId('fs-pick-item-old')).toBeTruthy();
  });

  it('shows the empty text when nothing matches', async () => {
    open('defense');
    expect(await screen.findByText(t.freestyle.pick.empty('defense'))).toBeTruthy();
  });

  it('picking replaces the side, closes, and is undoable', async () => {
    await seed();
    const onClose = open('offense');
    const before = store().play?.players;
    fireEvent.click(await screen.findByTestId('fs-pick-item-smash'));
    const saved = makePlay('smash');
    expect(store().play?.players).toEqual(saved.players);
    expect(store().play?.id).not.toBe('smash');
    expect(store().sources.offense?.playId).toBe('smash');
    expect(onClose).toHaveBeenCalled();
    act(() => store().undo());
    expect(store().play?.players).toEqual(before);
  });
});

describe('side label (FR-FS-17)', () => {
  it('shows the source name and a bullet once edited', async () => {
    await seed();
    render(
      <>
        <FreestyleTopBar />
        <PlayPickerDialog side="offense" open onClose={() => undefined} />
      </>,
    );
    expect(screen.getByTestId('fs-side-offense').textContent).toBe('Tấn công');
    fireEvent.click(await screen.findByTestId('fs-pick-item-smash'));
    await waitFor(() => expect(screen.getByTestId('fs-side-offense').textContent).toBe('Tấn công · Smash'));
    act(() => {
      store().apply('move', (p) => ({
        ...p,
        players: p.players.map((s, i) => (i === 0 ? { ...s, start: { x: 9, y: -9 } } : s)),
      }));
    });
    expect(screen.getByTestId('fs-side-offense').textContent).toBe('Tấn công · Smash •');
  });

  it('the top bar button is disabled in trial', () => {
    render(<FreestyleTopBar trial />);
    expect((screen.getByTestId('fs-pick') as HTMLButtonElement).disabled).toBe(true);
  });
});
