/** Read-only team plays in the editor (FR-TEAM-04, spec "Permissions in the UI"). */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { freshDb, getPlayRow, outboxCount, putStored } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import * as permissions from '@/db/permissions';
import { playsRepo } from '@/db/repos/plays';
import { createPlay } from '@/domain/formations';
import type { Play } from '@/domain/types';
import { flip } from '@/features/editor/ops';
import { t } from '@/i18n/vi';
import { createFakeApi, type FakeApi } from '@/sync/__tests__/fakeApi';
import { refreshSession, resetSession } from '@/sync/session';
import { useEditorStore } from '@/store/editorStore';
import EditorPage from '../EditorPage';

vi.mock('@/db/permissions', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/db/permissions')>();
  return { ...real, useCanWrite: vi.fn(real.useCanWrite) };
});

const actual = await vi.importActual<typeof import('@/db/permissions')>('@/db/permissions');

const TEAM = 'team-1';
const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const LAN = { userId: 'u2', name: 'Lan', role: 'member' as const, joinedAt: '2026-12-01T00:00:00.000Z' };

let n = 0;
const idGen = () => `s${++n}`;

function teamPlay(createdBy: string): Play & { spaceId: string; createdBy: string; version: number } {
  const base = createPlay({ side: 'offense', format: '5v5', formationId: '5v5-off-2x1', now: 1000, idGen });
  return { ...base, id: 'tp', name: 'Smash', spaceId: TEAM, createdBy, version: 3 };
}

function renderEditor(api: FakeApi, id = 'tp') {
  return render(
    <MemoryRouter initialEntries={[`/play/${id}`]}>
      <Routes>
        <Route path="/play/:id" element={<EditorPage api={api} />} />
      </Routes>
    </MemoryRouter>,
  );
}

const storeX = (label: string) =>
  useEditorStore.getState().play?.players.find((p) => p.label === label)?.start.x;

let fake: FakeApi;

beforeEach(async () => {
  await freshDb();
  useEditorStore.getState().setReadOnly(false);
  useEditorStore.getState().load(null);
  useEditorStore.setState({ tool: 'select', selection: [] });
  fake = createFakeApi({ user: ME });
  fake.seedTeam({ id: TEAM, name: 'Đội A', role: 'member', ownerId: 'boss', others: [LAN] });
  await refreshSession(fake);
  setActiveSpaceId(TEAM);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(permissions.useCanWrite).mockImplementation(actual.useCanWrite);
  resetSession();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('read-only team play in the editor', () => {
  it('T-TEAM-60 read-only editor shows the banner and never writes', async () => {
    await putStored({ plays: [teamPlay('u2')] });
    const put = vi.spyOn(playsRepo, 'put');
    const user = userEvent.setup();
    const view = renderEditor(fake);

    const banner = await screen.findByTestId('readonly-banner');
    await waitFor(() => expect(banner).toHaveTextContent('Play của Lan — Nhân bản về của tôi để sửa'));
    expect(screen.getByTestId('btn-copy-out')).toHaveTextContent(t.editor.readOnly.copyOut);

    // drawing tools, name, flip and undo are disabled; viewing stays (select, preview, export)
    expect(screen.getByTestId('tool-route')).toBeDisabled();
    expect(screen.getByTestId('tool-place')).toBeDisabled();
    expect(screen.getByTestId('tool-select')).toBeEnabled();
    expect(screen.getByTestId('play-name')).toBeDisabled();
    expect(screen.getByTestId('btn-flip')).toBeDisabled();
    expect(screen.getByTestId('btn-preview')).toBeEnabled();
    expect(screen.getByTestId('play-notes')).toBeDisabled();

    // every write path is a no-op: shortcuts, recipes, drag gestures, undo / redo, tool hotkeys
    await user.keyboard('f');
    expect(storeX('X')).toBe(-12);
    const s = useEditorStore.getState();
    act(() => {
      s.apply('flip', flip());
      s.beginGesture();
      s.apply('drag', (p) => ({ ...p, players: p.players.map((pl) => ({ ...pl, start: { x: 1, y: 1 } })) }));
      s.endGesture();
      s.undo();
      s.redo();
      s.setTool('route');
    });
    expect(storeX('X')).toBe(-12);
    expect(useEditorStore.getState().tool).toBe('select');
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0);

    // past the auto-save debounce and through the unmount flush: nothing reached the repo or Dexie
    await act(() => new Promise((r) => setTimeout(r, 1000)));
    view.unmount();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(put).not.toHaveBeenCalled();
    expect(await getPlayRow('tp')).toMatchObject({ name: 'Smash', updatedAt: 1000, version: 3 });
    expect(await outboxCount()).toBe(0);
  });

  it("the banner falls back to a generic name when the members list can't be loaded", async () => {
    await putStored({ plays: [teamPlay('u2')] });
    const offline = { ...fake, members: () => Promise.reject(new Error('offline')) } as FakeApi;
    renderEditor(offline);
    const banner = await screen.findByTestId('readonly-banner');
    expect(banner).toHaveTextContent(t.editor.readOnly.banner(t.editor.readOnly.someone));
  });

  it("T-TEAM-61 member's own team play is editable", async () => {
    await putStored({ plays: [teamPlay('u1')] });
    const user = userEvent.setup();
    renderEditor(fake);
    await screen.findByTestId('editor-page');
    await waitFor(() => expect(screen.getByTestId('play-name')).toBeEnabled());
    expect(screen.queryByTestId('readonly-banner')).toBeNull();
    expect(screen.getByTestId('tool-route')).toBeEnabled();

    await user.type(screen.getByTestId('play-name'), '2');
    await waitFor(async () => expect((await getPlayRow('tp'))?.name).toBe('Smash2'), { timeout: 4000 });
    expect(await outboxCount()).toBe(1);
  });

  it('nothing is editable while the role is loading', async () => {
    await putStored({ plays: [teamPlay('u1')] });
    // the real hook still runs (same hooks order), its answer never arrives
    vi.mocked(permissions.useCanWrite).mockImplementation((rec) => {
      actual.useCanWrite(rec);
      return undefined;
    });
    const put = vi.spyOn(playsRepo, 'put');
    const user = userEvent.setup();
    renderEditor(fake);

    // the play is in the store, but the page stays on "loading" and the store refuses edits
    await waitFor(() => expect(useEditorStore.getState().play?.id).toBe('tp'));
    expect(screen.getByText(t.editor.loading)).toBeInTheDocument();
    expect(screen.queryByTestId('editor-page')).toBeNull();
    expect(screen.queryByTestId('play-name')).toBeNull();
    expect(useEditorStore.getState().readOnly).toBe(true);
    await user.keyboard('f');
    act(() => useEditorStore.getState().apply('flip', flip()));
    expect(storeX('X')).toBe(-12);
    await act(() => new Promise((r) => setTimeout(r, 1000)));
    expect(put).not.toHaveBeenCalled();
  });

  it('leaving a read-only play clears the flag for the next screen', async () => {
    await putStored({ plays: [teamPlay('u2')] });
    const view = renderEditor(fake);
    await screen.findByTestId('readonly-banner');
    expect(useEditorStore.getState().readOnly).toBe(true);
    view.unmount();
    expect(useEditorStore.getState().readOnly).toBe(false);
  });
});
