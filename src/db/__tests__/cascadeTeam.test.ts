/** Play delete in a team (FR-TEAM-04, FR-DAT-02): the cascade never touches a record the user may not write. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { SpaceInfo } from '@/api/contract';
import { setActiveSpaceId } from '../activeSpace';
import { PlayInUseError, ReadOnlyRecordError, deleteMatchup, deletePlay } from '../repos';
import { getDb } from '../schema';
import { makeInstall, makeMatchup, makePlay } from './fixtures';
import { freshDb, putStored, setSessionSnapshot } from './spaceFixtures';

const TEAM = 'team-1';
const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const team = (role: SpaceInfo['role']): SpaceInfo => ({
  id: TEAM,
  kind: 'team',
  name: 'Đội A',
  role,
  ownerId: role === 'owner' ? 'u1' : 'boss',
});
const by = <T extends object>(rec: T, createdBy: string) => ({
  ...rec,
  spaceId: TEAM,
  createdBy,
  version: 1,
});

async function state() {
  const db = getDb();
  return {
    plays: (await db.plays.toArray()).map((p) => p.id).sort(),
    matchups: (await db.matchups.toArray()).map((m) => m.id).sort(),
    installs: await db.installs.toArray(),
    outbox: await db.outbox.toArray(),
  };
}

beforeEach(async () => {
  await freshDb();
  setActiveSpaceId(TEAM);
});

describe('deletePlay in a team as a member', () => {
  beforeEach(async () => {
    await setSessionSnapshot(ME, [team('member')]);
  });

  it("member's own play with no dependents is deleted (and the delete is queued)", async () => {
    await putStored({ plays: [by(makePlay('p'), 'u1')] });
    await deletePlay('p', { cascade: false });
    const s = await state();
    expect(s.plays).toEqual([]);
    expect(s.outbox.map((o) => [o.recordId, o.op])).toEqual([['p', 'delete']]);
  });

  it("T-TEAM-63 non-owner delete blocked when another member's matchup uses the play", async () => {
    await putStored({
      plays: [by(makePlay('p'), 'u1'), by(makePlay('d', { side: 'defense' }), 'u2')],
      matchups: [by(makeMatchup('m', 'p', 'd'), 'u2')],
    });
    for (const cascade of [false, true]) {
      const err = await deletePlay('p', { cascade }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PlayInUseError);
      expect((err as PlayInUseError).blockedByOthers).toBe(true);
      expect((err as PlayInUseError).impact.matchups.map((m) => m.id)).toEqual(['m']);
    }
    const s = await state();
    expect(s.plays).toEqual(['d', 'p']);
    expect(s.matchups).toEqual(['m']);
    expect(s.outbox).toEqual([]);
  });

  it("blocked when the member's own matchup sits in another member's install", async () => {
    await putStored({
      plays: [by(makePlay('p'), 'u1'), by(makePlay('d', { side: 'defense' }), 'u1')],
      matchups: [by(makeMatchup('m', 'p', 'd'), 'u1')],
      installs: [by(makeInstall('i', ['m']), 'u2')],
    });
    const err = await deletePlay('p', { cascade: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlayInUseError);
    expect((err as PlayInUseError).blockedByOthers).toBe(true);
    const s = await state();
    expect(s.plays).toEqual(['d', 'p']);
    expect(s.installs[0]?.items).toHaveLength(1);
    expect(s.outbox).toEqual([]);
  });

  it('dependents the member may write: the usual confirm, then the cascade', async () => {
    await putStored({
      plays: [by(makePlay('p'), 'u1'), by(makePlay('d', { side: 'defense' }), 'u2')],
      matchups: [by(makeMatchup('m', 'p', 'd'), 'u1')],
      installs: [by(makeInstall('i', ['m']), 'u1')],
    });
    const err = await deletePlay('p', { cascade: false }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlayInUseError);
    expect((err as PlayInUseError).blockedByOthers).toBe(false);
    await deletePlay('p', { cascade: true });
    const s = await state();
    expect(s.plays).toEqual(['d']);
    expect(s.matchups).toEqual([]);
    expect(s.installs[0]?.items).toEqual([]);
  });

  it("another member's play cannot be deleted at all", async () => {
    await putStored({ plays: [by(makePlay('p'), 'u2')] });
    await expect(deletePlay('p', { cascade: true })).rejects.toBeInstanceOf(ReadOnlyRecordError);
    const s = await state();
    expect(s.plays).toEqual(['p']);
    expect(s.outbox).toEqual([]);
  });
});

describe('deletePlay in a team as the owner', () => {
  it("T-TEAM-64 owner delete cascades through other members' matchups and installs", async () => {
    await setSessionSnapshot(ME, [team('owner')]);
    await putStored({
      plays: [by(makePlay('p'), 'u2'), by(makePlay('d', { side: 'defense' }), 'u3')],
      matchups: [by(makeMatchup('m1', 'p', 'd'), 'u2'), by(makeMatchup('m2', 'p', 'd'), 'u3')],
      installs: [by(makeInstall('i', ['m1', 'm2']), 'u3')],
    });
    const err = await deletePlay('p', { cascade: false }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlayInUseError);
    expect((err as PlayInUseError).blockedByOthers).toBe(false);
    await deletePlay('p', { cascade: true });
    const s = await state();
    expect(s.plays).toEqual(['d']);
    expect(s.matchups).toEqual([]);
    expect(s.installs[0]?.items).toEqual([]);
    expect(s.outbox.map((o) => `${o.op}:${o.recordId}`).sort()).toEqual([
      'delete:m1',
      'delete:m2',
      'delete:p',
      'put:i',
    ]);
  });
});

describe('deleteMatchup in a team', () => {
  it("a member cannot delete another member's matchup, nor pull it out of another member's install", async () => {
    await setSessionSnapshot(ME, [team('member')]);
    await putStored({
      plays: [by(makePlay('o'), 'u2'), by(makePlay('d', { side: 'defense' }), 'u2')],
      matchups: [by(makeMatchup('theirs', 'o', 'd'), 'u2'), by(makeMatchup('mine', 'o', 'd'), 'u1')],
      installs: [by(makeInstall('i', ['mine']), 'u2')],
    });
    await expect(deleteMatchup('theirs')).rejects.toBeInstanceOf(ReadOnlyRecordError);
    await expect(deleteMatchup('mine')).rejects.toBeInstanceOf(ReadOnlyRecordError);
    const s = await state();
    expect(s.matchups).toEqual(['mine', 'theirs']);
    expect(s.installs[0]?.items).toHaveLength(1);
    expect(s.outbox).toEqual([]);
  });

  it('the owner deletes any matchup and updates any install', async () => {
    await setSessionSnapshot(ME, [team('owner')]);
    await putStored({
      plays: [by(makePlay('o'), 'u2'), by(makePlay('d', { side: 'defense' }), 'u2')],
      matchups: [by(makeMatchup('theirs', 'o', 'd'), 'u2')],
      installs: [by(makeInstall('i', ['theirs']), 'u3')],
    });
    await deleteMatchup('theirs');
    const s = await state();
    expect(s.matchups).toEqual([]);
    expect(s.installs[0]?.items).toEqual([]);
  });
});
