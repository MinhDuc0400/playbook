/** Who created a team play, on its Playbook card (FR-TEAM-05). */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { freshDb } from '@/db/__tests__/spaceFixtures';
import { makePlay } from '@/db/__tests__/fixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { createDefaultSettings } from '@/domain/defaults';
import type { Play } from '@/domain/types';
import { t } from '@/i18n/vi';
import { createFakeApi, type FakeApi } from '@/sync/__tests__/fakeApi';
import { refreshSession, resetSession } from '@/sync/session';
import { PlayCard } from '../PlayCard';

const field = createDefaultSettings().fields['5v5'];
const TEAM = 'team-1';
const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const LAN = { userId: 'u2', name: 'Lan', role: 'member' as const, joinedAt: '2026-12-01T00:00:00.000Z' };

function stored(spaceId: string, createdBy: string | undefined): Play {
  return { ...makePlay('p1'), spaceId, createdBy } as Play;
}

function renderCard(play: Play, api: FakeApi) {
  return render(
    <MemoryRouter>
      <PlayCard play={play} field={field} matchupCount={0} membersApi={api} />
    </MemoryRouter>,
  );
}

let fake: FakeApi;

beforeEach(async () => {
  await freshDb();
  fake = createFakeApi({ user: ME });
  fake.seedTeam({ id: TEAM, name: 'Đội A', role: 'member', ownerId: 'boss', others: [LAN] });
  await refreshSession(fake);
  setActiveSpaceId(TEAM);
});

afterEach(() => {
  resetSession();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('PlayCard creator (FR-TEAM-05)', () => {
  it("a team play made by another member shows that member's name", async () => {
    renderCard(stored(TEAM, 'u2'), fake);
    expect(await screen.findByTestId('card-creator-p1')).toHaveTextContent(
      t.playbookActions.card.createdBy('Lan'),
    );
  });

  it('a team play I made says it was me', async () => {
    renderCard(stored(TEAM, 'u1'), fake);
    expect(await screen.findByTestId('card-creator-p1')).toHaveTextContent(
      t.playbookActions.card.createdByMe,
    );
  });

  it('a play in my personal space shows no creator', async () => {
    const personal = (await import('@/sync/session')).getSession();
    const personalId =
      personal.status === 'signed-in' ? personal.spaces.find((s) => s.kind === 'personal')!.id : '';
    setActiveSpaceId(personalId);
    renderCard(stored(personalId, 'u1'), fake);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('card-creator-p1')).toBeNull();
  });

  it('shows nothing while the member list cannot be loaded (offline)', async () => {
    const offline = { ...fake, members: () => Promise.reject(new Error('offline')) } as FakeApi;
    renderCard(stored(TEAM, 'u2'), offline);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('card-creator-p1')).toBeNull();
  });
});
