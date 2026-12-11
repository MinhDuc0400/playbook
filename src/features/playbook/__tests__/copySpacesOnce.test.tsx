/**
 * The copy actions read the session's spaces once per page, not once per card or row (FR-TEAM-03, FR-TEAM-04): a
 * 200-play playbook must not hold one live query per button. A live query reads `spaces` once per run.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import {
  countSessionSpacesReads,
  freshDb,
  putStored,
  setSessionSnapshot,
} from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { createDefaultSettings } from '@/domain/defaults';
import EditorPage from '@/features/editor/EditorPage';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { useEditorStore } from '@/store/editorStore';
import { MatchupList } from '../MatchupList';
import PlaybookPage from '../PlaybookPage';

const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const MINE = 'sp-u1';
const personal: SpaceInfo = { id: MINE, kind: 'personal', name: 'Coach', role: 'owner', ownerId: 'u1' };
const team: SpaceInfo = { id: 'team-1', kind: 'team', name: 'Đội A', role: 'member', ownerId: 'boss' };
const N = 20;
const inMine = <T extends object>(rec: T) => ({ ...rec, spaceId: MINE });
const offense = Array.from({ length: N }, (_, i) => makePlay(`o${i}`));
const defense = makePlay('d', { side: 'defense' });
let reads: ReturnType<typeof countSessionSpacesReads>;
const queries = () => reads.count();

beforeEach(async () => {
  await freshDb();
  await setSessionSnapshot(ME, [personal, team]);
  setActiveSpaceId(MINE);
  await putStored({ plays: [...offense, defense].map(inMine) });
  reads = countSessionSpacesReads();
});

afterEach(() => {
  vi.restoreAllMocks();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('one spaces query per page', () => {
  it(`PlaybookPage with ${N} cards`, async () => {
    render(
      <MemoryRouter>
        <PlaybookPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByTestId(/^card-copy-in-/)).toHaveLength(N + 1));
    // one query for the page, never one per card (nothing here writes spaces or syncMeta, so it runs once)
    expect(queries()).toBeGreaterThan(0);
    expect(queries()).toBe(1);
  });

  it(`MatchupList with ${N} rows`, async () => {
    await putStored({ matchups: offense.map((o, i) => inMine(makeMatchup(`m${i}`, o.id, 'd'))) });
    reads.reset();
    render(
      <MemoryRouter>
        <MatchupList plays={[...offense, defense]} settings={createDefaultSettings()} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByTestId(/^mrow-copy-in-/)).toHaveLength(N));
    expect(queries()).toBeGreaterThan(0);
    expect(queries()).toBe(1);
  });

  it('the editor (top bar actions and banner share one query)', async () => {
    useEditorStore.getState().setReadOnly(false);
    useEditorStore.getState().load(null);
    render(
      <MemoryRouter initialEntries={['/play/o0']}>
        <Routes>
          <Route path="/play/:id" element={<EditorPage api={createFakeApi({ user: ME })} />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId('btn-copy-in');
    expect(queries()).toBeGreaterThan(0);
    expect(queries()).toBe(1);
  });
});
