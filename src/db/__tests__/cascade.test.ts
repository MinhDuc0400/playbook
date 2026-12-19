import { beforeEach, describe, expect, it } from 'vitest';
import { checkPlayDelete, deleteMatchup, deletePlay, installsRepo, matchupsRepo, playsRepo } from '../repos';
import { resetDb } from '../schema';
import { makeInstall, makeMatchup, makePlay } from './fixtures';

/**
 * Data set:
 *  plays: o1, o2 (offense), d1, d2 (defense), lonely
 *  matchups: m1 (o1,d1)  m2 (o1,d2)  m3 (o2,d1)  m4 (o2,d2)
 *  installs: iA = [m1, m3, m2, m4] ; iB = [m4] ; iC = [m2, m1]
 */
async function seed() {
  await playsRepo.bulkPut(
    ['o1', 'o2', 'd1', 'd2', 'lonely'].map((id) =>
      makePlay(id, { side: id.startsWith('d') ? 'defense' : 'offense' }),
    ),
  );
  await matchupsRepo.bulkPut([
    makeMatchup('m1', 'o1', 'd1'),
    makeMatchup('m2', 'o1', 'd2'),
    makeMatchup('m3', 'o2', 'd1'),
    makeMatchup('m4', 'o2', 'd2'),
  ]);
  await installsRepo.bulkPut([
    makeInstall('iA', ['m1', 'm3', 'm2', 'm4']),
    makeInstall('iB', ['m4']),
    makeInstall('iC', ['m2', 'm1']),
  ]);
}

async function dump() {
  return {
    plays: (await playsRepo.list()).map((p) => p.id).sort(),
    matchups: (await matchupsRepo.list()).map((m) => m.id).sort(),
    installs: await installsRepo.list(),
  };
}

beforeEach(async () => {
  await resetDb();
  await seed();
});

describe('FR-DAT-02 deletePlay', () => {
  it('T-DAT-02 deleting a play used by hidden matchups deletes only the play', async () => {
    const m1Before = await matchupsRepo.get('m1');
    const installsBefore = await installsRepo.list();
    await deletePlay('o1');
    expect(await playsRepo.get('o1')).toBeUndefined();
    expect(await matchupsRepo.get('m1')).toEqual(m1Before);
    expect((await matchupsRepo.list()).map((m) => m.id).sort()).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(await installsRepo.list()).toEqual(installsBefore);
  });

  it('an unused play is deleted', async () => {
    await deletePlay('lonely');
    expect(await playsRepo.get('lonely')).toBeUndefined();
    expect((await playsRepo.list()).length).toBe(4);
  });

  it('checkPlayDelete reports the local play as writable', async () => {
    expect(await checkPlayDelete('o1')).toEqual({ playWritable: true });
  });
});

describe('deleteMatchup', () => {
  it('removes the matchup and its install items, re-packing orders', async () => {
    await deleteMatchup('m3');
    expect(await matchupsRepo.get('m3')).toBeUndefined();
    const iA = await installsRepo.get('iA');
    expect(iA?.items.map((i) => [i.matchupId, i.order])).toEqual([
      ['m1', 0],
      ['m2', 1],
      ['m4', 2],
    ]);
    expect((await installsRepo.get('iB'))?.items).toHaveLength(1);
    expect((await matchupsRepo.list()).length).toBe(3);
    expect((await playsRepo.list()).length).toBe(5);
  });

  it('unknown matchup is a no-op', async () => {
    const before = await dump();
    await deleteMatchup('nope');
    expect(await dump()).toEqual(before);
  });
});
