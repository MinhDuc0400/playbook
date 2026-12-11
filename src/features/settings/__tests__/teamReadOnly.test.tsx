/** Team settings are owner-only (FR-TEAM-04, server rule `kind = 'settings'` needs the owner). */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { freshDb, outboxCount, setSessionSnapshot } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { settingsRepo } from '@/db/repos';
import { setFeatureOverride } from '@/config/features';
import { t } from '@/i18n/vi';
import SettingsPage from '../SettingsPage';

const TEAM = 'team-1';
const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const team = (role: SpaceInfo['role']): SpaceInfo => ({
  id: TEAM,
  kind: 'team',
  name: 'A',
  role,
  ownerId: role === 'owner' ? 'u1' : 'boss',
});

const SPACE_CONTROLS = [
  'field-playersPerSide',
  'field-default-format',
  'field-rusherGoesOnSnap',
  'field-reset',
  'preset-avg-speed',
  'presets-reset',
  'tuning-maxTime',
  'tuning-slider-maxTime',
  'tuning-reset',
];

beforeEach(async () => {
  await freshDb();
  setFeatureOverride(true);
  setActiveSpaceId(TEAM);
});

afterEach(() => {
  setFeatureOverride(null);
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('settings in a team', () => {
  it('T-TEAM-65 in a team, a member sees the field, presets and tuning settings read-only; the owner can change them', async () => {
    await setSessionSnapshot(ME, [team('member')]);
    const view = render(<SettingsPage />);
    await waitFor(() => expect(screen.getAllByTestId('settings-owner-only')).toHaveLength(3));
    for (const id of SPACE_CONTROLS) expect(screen.getByTestId(id)).toBeDisabled();
    expect(screen.getAllByTestId('settings-owner-only')[0]).toHaveTextContent(t.settings.ownerOnly);
    // viewing another format and device preferences stay usable
    expect(screen.getByTestId('field-format')).toBeEnabled();
    expect(screen.getByTestId('settings-theme')).toBeEnabled();
    expect(await outboxCount()).toBe(0);
    view.unmount();

    await setSessionSnapshot(ME, [team('owner')]);
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByTestId('field-playersPerSide')).toBeEnabled());
    expect(screen.queryByTestId('settings-owner-only')).toBeNull();
    for (const id of SPACE_CONTROLS) expect(screen.getByTestId(id)).toBeEnabled();
    fireEvent.change(screen.getByTestId('tuning-maxTime'), { target: { value: '7' } });
    await waitFor(async () => expect((await settingsRepo.getOrDefault()).tuning.maxTime).toBe(7), {
      timeout: 3000,
    });
    expect(await outboxCount()).toBe(1);
  });

  it('local and personal spaces are unchanged: editable, no note', async () => {
    setActiveSpaceId(LOCAL_SPACE_ID);
    render(<SettingsPage />);
    expect(screen.getByTestId('field-playersPerSide')).toBeEnabled();
    expect(screen.queryByTestId('settings-owner-only')).toBeNull();
  });
});
