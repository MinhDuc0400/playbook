/** Play delete in a team (FR-TEAM-05, FR-DAT-02): the delete never touches a record the user may not write. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { SpaceInfo } from '@/api/contract';
import { setActiveSpaceId } from '../activeSpace';
import { ReadOnlyRecordError, checkPlayDelete, deleteMatchup, deletePlay } from '../repos';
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

  it("member's own play is deleted (and the delete is queued)", async () => {
    await putStored({ plays: [by(makePlay('p'), 'u1')] });
    expect(await checkPlayDelete('p')).toEqual({ playWritable: true });
    await deletePlay('p');
    const s = await state();
    expect(s.plays).toEqual([]);
    expect(s.outbox.map((o) => [o.recordId, o.op])).toEqual([['p', 'delete']]);
  });

  it("another member's matchup using the play no longer blocks the delete, and is left alone", async () => {
    await putStored({
      plays: [by(makePlay('p'), 'u1'), by(makePlay('d', { side: 'defense' }), 'u2')],
      matchups: [by(makeMatchup('m', 'p', 'd'), 'u2')],
      installs: [by(makeInstall('i', ['m']), 'u2')],
    });
    await deletePlay('p');
    const s = await state();
    expect(s.plays).toEqual(['d']);
    expect(s.matchups).toEqual(['m']);
    expect(s.installs[0]?.items).toHaveLength(1);
    expect(s.outbox.map((o) => `${o.op}:${o.recordId}`)).toEqual(['delete:p']);
  });

  it("deletePlay on another member's team play throws ReadOnlyRecordError", async () => {
    await putStored({ plays: [by(makePlay('p'), 'u2')] });
    expect(await checkPlayDelete('p')).toEqual({ playWritable: false });
    await expect(deletePlay('p')).rejects.toBeInstanceOf(ReadOnlyRecordError);
    const s = await state();
    expect(s.plays).toEqual(['p']);
    expect(s.outbox).toEqual([]);
  });
});

describe('deletePlay in a team as the owner', () => {
  it("the owner deletes another member's play without touching their matchups", async () => {
    await setSessionSnapshot(ME, [team('owner')]);
    await putStored({
      plays: [by(makePlay('p'), 'u2'), by(makePlay('d', { side: 'defense' }), 'u3')],
      matchups: [by(makeMatchup('m1', 'p', 'd'), 'u2')],
    });
    expect(await checkPlayDelete('p')).toEqual({ playWritable: true });
    await deletePlay('p');
    const s = await state();
    expect(s.plays).toEqual(['d']);
    expect(s.matchups).toEqual(['m1']);
    expect(s.outbox.map((o) => `${o.op}:${o.recordId}`)).toEqual(['delete:p']);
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
