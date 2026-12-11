/** Copy between spaces, db side (FR-TEAM-03, FR-TEAM-04, spec "Copy rules"). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { planCopy } from '@/domain/copy';
import type { Stored } from '@/domain/spaces';
import type { Athlete, Lineup } from '@/domain/types';
import { setActiveSpaceId } from '../activeSpace';
import { listOutbox } from '../outbox';
import { applyCopyPlan, checkCopy, copyRecord, loadSpaceRecords } from '../repos/copy';
import { getDb } from '../schema';
import { makeAthlete, makeInstall, makeLineup, makeMatchup, makePlay } from './fixtures';
import { freshDb, putStored, setSessionSnapshot } from './spaceFixtures';

const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const MINE = 'sp-u1';
const TEAM = 'team-1';
const personal: SpaceInfo = { id: MINE, kind: 'personal', name: 'Coach', role: 'owner', ownerId: 'u1' };
const member: SpaceInfo = { id: TEAM, kind: 'team', name: 'Đội A', role: 'member', ownerId: 'boss' };

const inMine = <T extends object>(rec: T, extra: object = {}) => ({ ...rec, spaceId: MINE, ...extra });
const inTeam = <T extends object>(rec: T, createdBy: string, extra: object = {}) => ({
  ...rec,
  spaceId: TEAM,
  createdBy,
  version: 2,
  ...extra,
});

beforeEach(async () => {
  await freshDb();
  await setSessionSnapshot(ME, [personal, member]);
  setActiveSpaceId(MINE);
});

afterEach(() => setActiveSpaceId(LOCAL_SPACE_ID));

describe('copy repository', () => {
  it('T-TEAM-70 copy a play into a team (db)', async () => {
    await putStored({ plays: [inMine(makePlay('p1', { name: 'Mesh' }))] });
    const before = Date.now();
    const { targetId, blocked } = await copyRecord({
      root: { kind: 'play', id: 'p1' },
      from: MINE,
      to: TEAM,
      mode: 'new',
    });
    expect(blocked).toEqual([]);
    expect(targetId).not.toBe('p1');
    const row = await getDb().plays.get(targetId);
    expect(row).toMatchObject({ name: 'Mesh', spaceId: TEAM, originId: 'p1' });
    expect(row?.createdBy).toBeUndefined();
    expect(row?.version).toBeUndefined();
    expect(row?.createdAt).toBeGreaterThanOrEqual(before);
    expect(row?.updatedAt).toBe(row?.createdAt);
    // the source is untouched
    expect(await getDb().plays.get('p1')).toMatchObject({ spaceId: MINE, name: 'Mesh' });
  });

  it('T-TEAM-71 copy an install brings matchups, plays, lineups, athletes', async () => {
    const db = getDb();
    await putStored({
      plays: [inMine(makePlay('o')), inMine(makePlay('d', { side: 'defense' }))],
      matchups: [inMine(makeMatchup('m', 'o', 'd', { offenseLineupId: 'l' }))],
      installs: [inMine(makeInstall('i', ['m']))],
    });
    await db.lineups.put(
      inMine(makeLineup('l', { slots: [{ label: 'X', preset: 'avg', athleteId: 'a' }] })) as Stored<Lineup>,
    );
    await db.athletes.put(inMine(makeAthlete('a', { name: 'Minh' })) as Stored<Athlete>);

    const { targetId } = await copyRecord({
      root: { kind: 'install', id: 'i' },
      from: MINE,
      to: TEAM,
      mode: 'new',
    });

    const team = await loadSpaceRecords(TEAM);
    expect(team.installs.map((r) => r.id)).toEqual([targetId]);
    expect(team.plays.map((r) => r.originId).sort()).toEqual(['d', 'o']);
    expect(team.matchups.map((r) => r.originId)).toEqual(['m']);
    expect(team.lineups.map((r) => r.originId)).toEqual(['l']);
    expect(team.athletes.map((r) => r.originId)).toEqual(['a']);
    // references point at the team copies, never at personal ids
    const [m] = team.matchups;
    const byOrigin = (rows: { id: string; originId?: string }[], o: string) =>
      rows.find((r) => r.originId === o)?.id;
    expect(team.installs[0]?.items.map((it) => it.matchupId)).toEqual([m?.id]);
    expect(m?.offensePlayId).toBe(byOrigin(team.plays, 'o'));
    expect(m?.defensePlayId).toBe(byOrigin(team.plays, 'd'));
    expect(m?.offenseLineupId).toBe(team.lineups[0]?.id);
    expect(team.lineups[0]?.slots[0]?.athleteId).toBe(team.athletes[0]?.id);
    expect(team.athletes[0]?.name).toBe('Minh');
  });

  it('a needed record that already has a match in the team is reused, not copied again', async () => {
    await putStored({
      plays: [inMine(makePlay('o')), inMine(makePlay('d', { side: 'defense' }))],
      matchups: [inMine(makeMatchup('m', 'o', 'd'))],
    });
    await copyRecord({ root: { kind: 'play', id: 'o' }, from: MINE, to: TEAM, mode: 'new' });
    const teamO = (await loadSpaceRecords(TEAM)).plays[0]!;
    await copyRecord({ root: { kind: 'matchup', id: 'm' }, from: MINE, to: TEAM, mode: 'new' });
    const team = await loadSpaceRecords(TEAM);
    expect(team.plays).toHaveLength(2);
    expect(team.matchups[0]?.offensePlayId).toBe(teamO.id);
  });

  it('checkCopy: a writable match offers update, a match of another member does not', async () => {
    await putStored({
      plays: [
        inMine(makePlay('mine'), { originId: 'tp-own' }),
        inMine(makePlay('other'), { originId: 'tp-lan' }),
        inMine(makePlay('fresh')),
        inTeam(makePlay('tp-own'), 'u1'),
        inTeam(makePlay('tp-lan'), 'u2'),
      ],
    });
    expect(await checkCopy({ kind: 'play', id: 'mine' }, MINE, TEAM)).toEqual({
      topMatch: 'tp-own',
      canUpdate: true,
    });
    expect(await checkCopy({ kind: 'play', id: 'other' }, MINE, TEAM)).toEqual({
      topMatch: 'tp-lan',
      canUpdate: false,
    });
    expect(await checkCopy({ kind: 'play', id: 'fresh' }, MINE, TEAM)).toEqual({ canUpdate: false });
  });

  it('T-TEAM-73 update overwrites the team copy and lists blocked dependencies (db)', async () => {
    await putStored({
      plays: [
        inMine(makePlay('o', { name: 'Mesh v2' }), { originId: 'to' }),
        inMine(makePlay('d', { side: 'defense', name: 'Cover 2 v2' }), { originId: 'td' }),
        inTeam(makePlay('to', { name: 'Mesh' }), 'u1'),
        inTeam(makePlay('td', { side: 'defense', name: 'Cover 2' }), 'u2'),
      ],
      matchups: [
        inMine(makeMatchup('m', 'o', 'd', { name: 'Mesh vs C2 v2' }), { originId: 'tm' }),
        inTeam(makeMatchup('tm', 'to', 'td', { name: 'Mesh vs C2' }), 'u1'),
      ],
    });
    const res = await copyRecord({
      root: { kind: 'matchup', id: 'm' },
      from: MINE,
      to: TEAM,
      mode: 'update',
    });
    expect(res.targetId).toBe('tm');
    expect(res.blocked).toEqual([{ kind: 'play', id: 'td', name: 'Cover 2' }]);
    const db = getDb();
    expect(await db.matchups.get('tm')).toMatchObject({
      name: 'Mesh vs C2 v2',
      createdBy: 'u1',
      version: 2,
      spaceId: TEAM,
      offensePlayId: 'to',
      defensePlayId: 'td',
    });
    expect(await db.plays.get('to')).toMatchObject({ name: 'Mesh v2', createdBy: 'u1', version: 2 });
    expect(await db.plays.get('td')).toMatchObject({ name: 'Cover 2', createdBy: 'u2' });
    expect((await loadSpaceRecords(TEAM)).plays).toHaveLength(2);
    const queued = await listOutbox(TEAM);
    expect(queued.map((e) => [e.recordId, e.op, e.baseVersion]).sort()).toEqual([
      ['tm', 'put', 2],
      ['to', 'put', 2],
    ]);
  });

  it('T-TEAM-74 copy out then back in is recognised as the same play', async () => {
    await putStored({ plays: [inTeam(makePlay('tp', { name: 'Smash' }), 'u1')] });
    const out = await copyRecord({ root: { kind: 'play', id: 'tp' }, from: TEAM, to: MINE, mode: 'new' });
    const mine = await getDb().plays.get(out.targetId);
    expect(mine).toMatchObject({ spaceId: MINE, originId: 'tp', name: 'Smash' });

    // back in: the team play it came from is the match, and it is the user's own, so update is offered
    expect(await checkCopy({ kind: 'play', id: out.targetId }, MINE, TEAM)).toEqual({
      topMatch: 'tp',
      canUpdate: true,
    });
    const back = await copyRecord({
      root: { kind: 'play', id: out.targetId },
      from: MINE,
      to: TEAM,
      mode: 'update',
    });
    expect(back.targetId).toBe('tp');
    expect((await loadSpaceRecords(TEAM)).plays.map((p) => p.id)).toEqual(['tp']);
  });

  it('T-TEAM-75 applyCopyPlan queues every created record', async () => {
    await putStored({
      plays: [inMine(makePlay('o')), inMine(makePlay('d', { side: 'defense' }))],
      matchups: [inMine(makeMatchup('m', 'o', 'd'))],
      installs: [inMine(makeInstall('i', ['m']))],
    });
    let n = 0;
    const plan = planCopy({
      root: { kind: 'install', id: 'i' },
      src: await loadSpaceRecords(MINE),
      target: await loadSpaceRecords(TEAM),
      targetSpaceId: TEAM,
      userId: undefined,
      mode: 'new',
      canWrite: () => true,
      newId: () => `new-${++n}`,
      now: 5,
    });
    const id = await applyCopyPlan(plan, { kind: 'install', id: 'i' });
    expect(id).toBe(plan.create.installs[0]?.id);

    const created = [...plan.create.plays, ...plan.create.matchups, ...plan.create.installs].map((r) => r.id);
    expect(created).toHaveLength(4);
    const queued = await listOutbox(TEAM);
    expect(queued.map((e) => e.recordId).sort()).toEqual([...created].sort());
    expect(queued.every((e) => e.op === 'put' && e.baseVersion === null && e.spaceId === TEAM)).toBe(true);
    const team = await loadSpaceRecords(TEAM);
    const stored = [...team.plays, ...team.matchups, ...team.installs];
    expect(stored.map((r) => r.id).sort()).toEqual([...created].sort());
    expect(stored.every((r) => r.createdBy === undefined && r.createdAt === 5)).toBe(true);
  });

  it('applyCopyPlan writes nothing when one put fails (one transaction)', async () => {
    await putStored({
      plays: [inMine(makePlay('o')), inMine(makePlay('d', { side: 'defense' }))],
      matchups: [inMine(makeMatchup('m', 'o', 'd'))],
    });
    const ids = ['n1', 'n2', 'm']; // the matchup's new id is held by the personal matchup: CrossSpaceIdError
    const plan = planCopy({
      root: { kind: 'matchup', id: 'm' },
      src: await loadSpaceRecords(MINE),
      target: await loadSpaceRecords(TEAM),
      targetSpaceId: TEAM,
      userId: undefined,
      mode: 'new',
      canWrite: () => true,
      newId: () => ids.shift()!,
      now: 5,
    });
    await expect(applyCopyPlan(plan, { kind: 'matchup', id: 'm' })).rejects.toThrow(/belongs to space/);
    const team = await loadSpaceRecords(TEAM);
    expect([...team.plays, ...team.matchups]).toEqual([]);
    expect(await listOutbox(TEAM)).toEqual([]);
  });
});
