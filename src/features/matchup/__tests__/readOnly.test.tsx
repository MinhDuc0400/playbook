/** Read-only team matchup (FR-TEAM-04): playback works, nothing that would save the matchup is enabled. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { freshDb, outboxCount, putStored, setSessionSnapshot } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { matchupsRepo } from '@/db/repos/matchups';
import { createSamplePlays, SEED_IDS } from '@/db/seed/samplePlays';
import { t } from '@/i18n/vi';
import { useMatchupStore } from '@/store/matchupStore';
import { createMatchup } from '../buildSimInput';
import MatchupPage from '../MatchupPage';

vi.mock('../MatchupField', () => ({
  MatchupField: (p: { t: number }) => <div data-testid="mock-field" data-t={p.t} />,
}));

const TEAM = 'team-1';
const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const team = (role: SpaceInfo['role']): SpaceInfo => ({
  id: TEAM,
  kind: 'team',
  name: 'A',
  role,
  ownerId: 'boss',
});

async function seed(createdBy: string): Promise<void> {
  const m = createMatchup({
    offensePlayId: SEED_IDS.mesh,
    defensePlayId: SEED_IDS.cover1,
    now: 1000,
    idGen: () => 'mu1',
    seed: 5,
  });
  await putStored({
    plays: createSamplePlays(1).map((p) => ({ ...p, spaceId: TEAM, createdBy: 'u2', version: 1 })),
    matchups: [{ ...m, name: 'Mesh vs C1', spaceId: TEAM, createdBy, version: 1 }],
  });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/matchup/mu1']}>
      <Routes>
        <Route path="/matchup/:id" element={<MatchupPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await freshDb();
  useMatchupStore.getState().reset();
  setActiveSpaceId(TEAM);
});

afterEach(() => {
  vi.restoreAllMocks();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('matchup in a team', () => {
  it('T-TEAM-62 matchup playback runs, save disabled', async () => {
    await setSessionSnapshot(ME, [team('member')]);
    await seed('u2');
    const put = vi.spyOn(matchupsRepo, 'put');
    renderPage();
    await screen.findByTestId('matchup-page');
    await screen.findByTestId('matchup-readonly');

    // playback: scrub, step and play all move the playhead
    fireEvent.change(screen.getByTestId('timeline-scrubber'), { target: { value: '0.5' } });
    expect(Number(screen.getByTestId('mock-field').getAttribute('data-t'))).toBeCloseTo(0.5, 1);
    act(() => {
      fireEvent.click(screen.getByTestId('btn-play'));
    });
    expect(screen.getByTestId('btn-play')).toHaveAccessibleName(t.playback.pause);

    // save controls disabled
    expect(screen.getByTestId('matchup-name')).toBeDisabled();
    expect(screen.getByTestId('matchup-notes')).toBeDisabled();
    expect(screen.getByTestId('ctl-offense-flipped')).toBeDisabled();
    expect(screen.getByTestId('ctl-defense-flip')).toBeDisabled();
    expect(screen.queryByTestId('matchup-save-status')).toBeNull();

    await act(() => new Promise((r) => setTimeout(r, 1000)));
    expect(put).not.toHaveBeenCalled();
    expect(await outboxCount()).toBe(0);
  });

  it("the member's own matchup saves as usual", async () => {
    await setSessionSnapshot(ME, [team('member')]);
    await seed('u1');
    renderPage();
    await screen.findByTestId('matchup-page');
    await waitFor(() => expect(screen.getByTestId('matchup-name')).toBeEnabled());
    expect(screen.queryByTestId('matchup-readonly')).toBeNull();
    fireEvent.change(screen.getByTestId('matchup-name'), { target: { value: 'Renamed' } });
    await waitFor(async () => expect((await matchupsRepo.get('mu1'))?.name).toBe('Renamed'), {
      timeout: 3000,
    });
  });
});
