/** "Gợi ý tên" in the editor top bar (D-80). */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { playsRepo } from '@/db/repos';
import { freshDb } from '@/db/__tests__/spaceFixtures';
import { buildRoute } from '@/domain/routeTree';
import { t } from '@/i18n/vi';
import { useEditorStore } from '@/store/editorStore';
import { SuggestName } from '../SuggestName';
import { mkPlay, slot } from './fixtures';

const store = () => useEditorStore.getState();

function smashLike() {
  return mkPlay(
    [
      slot('q', 'QB', { x: 0, y: -5 }, [{ type: 'qbDrop', depth: 2, style: 'shotgun' }], 'Q'),
      slot('z', 'WR', { x: 12, y: -1 }, [buildRoute('hitch', { x: 12, y: -1 })], 'Z'),
      slot('y', 'WR', { x: 7, y: -1 }, [buildRoute('corner', { x: 7, y: -1 })], 'Y'),
    ],
    { name: '', formation: '2x1' },
  );
}

beforeEach(async () => {
  await freshDb();
  store().setReadOnly(false);
  store().load(smashLike());
});
afterEach(cleanup);

describe('SuggestName (D-80)', () => {
  it('lists names from the routes; picking one renames the play and undo brings the old name back', async () => {
    const user = userEvent.setup();
    render(<SuggestName />);
    await user.click(screen.getByRole('button', { name: t.editor.topBar.suggestName }));
    const option = await screen.findByRole('menuitem', { name: '2x1 Smash' });
    await user.click(option);
    expect(store().play?.name).toBe('2x1 Smash');
    expect(screen.queryByRole('menu')).toBeNull();
    store().undo();
    expect(store().play?.name).toBe('');
  });

  it('skips names other plays in the space already use', async () => {
    await playsRepo.put({ ...smashLike(), id: 'other', name: '2x1 Smash' });
    const user = userEvent.setup();
    render(<SuggestName />);
    await user.click(screen.getByRole('button', { name: t.editor.topBar.suggestName }));
    expect(await screen.findByRole('menuitem', { name: '2x1 Smash 2' })).toBeInTheDocument();
  });

  it('Escape closes the list', async () => {
    const user = userEvent.setup();
    render(<SuggestName />);
    await user.click(screen.getByRole('button', { name: t.editor.topBar.suggestName }));
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('is disabled with an explanation when no route is drawn', () => {
    store().load(mkPlay([slot('z', 'WR', { x: 12, y: -1 }, [], 'Z')]));
    render(<SuggestName />);
    const button = screen.getByRole('button', { name: t.editor.topBar.suggestName });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', t.editor.topBar.suggestNameEmpty);
  });

  it('is not shown for defense or read-only plays', () => {
    store().load(mkPlay([], { side: 'defense' }));
    const { unmount } = render(<SuggestName />);
    expect(screen.queryByRole('button', { name: t.editor.topBar.suggestName })).toBeNull();
    unmount();
    store().load(smashLike());
    store().setReadOnly(true);
    render(<SuggestName />);
    expect(screen.queryByRole('button', { name: t.editor.topBar.suggestName })).toBeNull();
  });
});
