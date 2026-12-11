import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from '@/domain/defaults';
import { createPlay } from '@/domain/formations';
import { createMatchup } from '@/features/matchup/buildSimInput';
import { PlayView } from '../PlayView';

let n = 0;
const idGen = () => `pv${++n}`;

describe('PlayView (FR-IN-04)', () => {
  // PresentPage.test.tsx runs unchanged against PresentPage, which now renders this component.
  it('T-SHR-24 PresentPage unchanged: PlayView renders a slide from props alone', async () => {
    const off = {
      ...createPlay({ side: 'offense', format: '5v5', formationId: '5v5-off-2x1', now: 1, idGen }),
      name: 'Smash',
    };
    const def = {
      ...createPlay({ side: 'defense', format: '5v5', formationId: '5v5-def-cover-2', now: 1, idGen }),
      name: 'Zone2',
    };
    const matchup = createMatchup({ offensePlayId: off.id, defensePlayId: def.id, now: 1, idGen });
    render(
      <PlayView
        matchup={matchup}
        offense={off}
        defense={def}
        snapshot={{ settings: createDefaultSettings(), lineups: {}, athletes: {} }}
        item={{ id: 'it', matchupId: matchup.id, order: 0, coachNote: 'Hit the flat' }}
        loop={false}
        showNotes
        contrast={false}
      />,
    );
    expect(screen.getByTestId('present-title')).toHaveTextContent('Smash vs Zone2');
    expect(await screen.findByTestId('matchup-field')).toBeInTheDocument();
    expect(screen.getByTestId('open-windows')).toBeInTheDocument();
    expect(screen.getByTestId('present-notes')).toHaveTextContent('Hit the flat');
    expect(screen.getByTestId('btn-play')).toBeInTheDocument();
  });
});
