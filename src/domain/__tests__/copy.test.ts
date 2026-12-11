import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RecordKind } from '@/api/contract';
import { collectClosure, findMatch, planCopy, rekeyRecords, type SpaceRecords } from '../copy';
import type { RecordMeta, Stored } from '../spaces';
import type { Athlete, ID, Install, Lineup, Matchup, Play } from '../types';

type Meta = Partial<RecordMeta>;

function play(id: ID, meta: Meta = {}): Stored<Play> {
  return {
    id,
    schemaVersion: 3,
    name: `play ${id}`,
    side: 'offense',
    format: '5v5',
    formation: 'Trips',
    strength: 'right',
    players: [
      {
        id: 'slot-x',
        role: 'WR',
        label: 'X',
        start: { x: -10, y: -1 },
        actions: [{ type: 'route', path: [{ x: -10, y: 5 }], endBehavior: 'stop' }],
      },
    ],
    progression: ['slot-x'],
    tags: [],
    createdAt: 1,
    updatedAt: 2,
    spaceId: 'src',
    ...meta,
  };
}

function matchup(
  id: ID,
  off: ID,
  def: ID,
  lineups: { offenseLineupId?: ID; defenseLineupId?: ID } = {},
  meta: Meta = {},
): Stored<Matchup> {
  return {
    id,
    schemaVersion: 3,
    name: `matchup ${id}`,
    offensePlayId: off,
    offenseFlipped: false,
    defensePlayId: def,
    defenseFlip: 'auto',
    ...lineups,
    overrides: [],
    anticipation: 0.5,
    ballSpot: { x: 0, yardLine: 25 },
    seed: 7,
    noise: false,
    createdAt: 1,
    updatedAt: 2,
    spaceId: 'src',
    ...meta,
  };
}

function install(id: ID, matchupIds: ID[], meta: Meta = {}): Stored<Install> {
  return {
    id,
    schemaVersion: 3,
    name: `install ${id}`,
    items: matchupIds.map((matchupId, i) => ({ id: `item-${i}`, matchupId, order: i })),
    createdAt: 1,
    updatedAt: 2,
    spaceId: 'src',
    ...meta,
  };
}

function lineup(id: ID, athleteIds: (ID | undefined)[], meta: Meta = {}): Stored<Lineup> {
  return {
    id,
    schemaVersion: 3,
    name: `lineup ${id}`,
    side: 'offense',
    format: '5v5',
    slots: athleteIds.map((athleteId, i) =>
      athleteId === undefined ? { label: `L${i}`, preset: 'avg' } : { label: `L${i}`, athleteId },
    ),
    createdAt: 1,
    updatedAt: 2,
    spaceId: 'src',
    ...meta,
  };
}

function athlete(id: ID, meta: Meta = {}): Stored<Athlete> {
  return {
    id,
    schemaVersion: 3,
    name: `athlete ${id}`,
    preset: 'avg',
    stats: {
      speed: 7,
      accel: 2,
      cutLoss: 0.3,
      reaction: 0.3,
      iq: 0.5,
      hands: 0.5,
      ballSkills: 0.5,
      release: 0.4,
      accuracy: 0.5,
      armRange: 40,
      eyeDiscipline: 0.5,
    },
    positions: ['WR'],
    createdAt: 1,
    updatedAt: 2,
    spaceId: 'src',
    ...meta,
  };
}

function records(r: Partial<SpaceRecords> = {}): SpaceRecords {
  return { plays: [], matchups: [], installs: [], lineups: [], athletes: [], ...r };
}

function ids(recs: { id: ID }[]): ID[] {
  return recs.map((r) => r.id);
}

function counter(prefix: string): () => ID {
  let n = 0;
  return () => `${prefix}${++n}`;
}

/** Source space used by several tests: install i1 → m1, m2; m1 → p1, p2, l1, l2; l1 → a1, a2; l2 → a2. */
function sourceSpace(): SpaceRecords {
  return records({
    plays: [play('p1'), play('p2'), play('p3'), play('p9')],
    matchups: [
      matchup('m1', 'p1', 'p2', { offenseLineupId: 'l1', defenseLineupId: 'l2' }),
      matchup('m2', 'p1', 'p3'),
      matchup('m9', 'p9', 'p9'),
    ],
    installs: [install('i1', ['m1', 'm2', 'm-missing']), install('i9', ['m9'])],
    lineups: [lineup('l1', ['a1', 'a2', undefined]), lineup('l2', ['a2']), lineup('l9', ['a9'])],
    athletes: [athlete('a1'), athlete('a2'), athlete('a9')],
  });
}

const allWrite = (): boolean => true;

describe('copy closure, origin matching and rekey (FR-TEAM-05)', () => {
  it('T-TEAM-10 closure of an install', () => {
    const src = sourceSpace();
    const c = collectClosure({ kind: 'install', id: 'i1' }, src);
    expect(ids(c.installs)).toEqual(['i1']);
    expect(ids(c.matchups).sort()).toEqual(['m1', 'm2']);
    expect(ids(c.plays).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(ids(c.lineups).sort()).toEqual(['l1', 'l2']);
    expect(ids(c.athletes).sort()).toEqual(['a1', 'a2']);
    // The records are the source records themselves.
    expect(c.plays.find((p) => p.id === 'p1')).toBe(src.plays[0]);

    // A play brings only itself; a matchup brings its plays, lineups and their athletes.
    const p = collectClosure({ kind: 'play', id: 'p2' }, src);
    expect(ids(p.plays)).toEqual(['p2']);
    expect(p.matchups.length + p.installs.length + p.lineups.length + p.athletes.length).toBe(0);
    const m = collectClosure({ kind: 'matchup', id: 'm1' }, src);
    expect(ids(m.plays).sort()).toEqual(['p1', 'p2']);
    expect(ids(m.lineups).sort()).toEqual(['l1', 'l2']);
    expect(ids(m.athletes).sort()).toEqual(['a1', 'a2']);

    // A missing root gives an empty closure.
    const none = collectClosure({ kind: 'install', id: 'nope' }, src);
    expect(Object.values(none).every((t: unknown[]) => t.length === 0)).toBe(true);
  });

  it('T-TEAM-11 new copy rewrites every reference and sets originId', () => {
    const src = sourceSpace();
    src.plays[0] = play('p1', { version: 3, syncError: 'boom', createdBy: 'other' });
    const before = JSON.stringify(src);
    const plan = planCopy({
      root: { kind: 'install', id: 'i1' },
      src,
      target: records(),
      targetSpaceId: 'team',
      userId: 'u1',
      mode: 'new',
      canWrite: allWrite,
      newId: counter('n'),
      now: 500,
    });
    expect(JSON.stringify(src)).toBe(before); // source untouched
    expect(plan.reuse).toEqual({});
    expect(plan.topMatch).toBeUndefined();
    expect(plan.blocked).toEqual([]);
    expect(Object.values(plan.update).every((t: unknown[]) => t.length === 0)).toBe(true);

    const c = plan.create;
    expect(c.installs).toHaveLength(1);
    expect(c.matchups).toHaveLength(2);
    expect(c.plays).toHaveLength(3);
    expect(c.lineups).toHaveLength(2);
    expect(c.athletes).toHaveLength(2);

    const all = [...c.plays, ...c.matchups, ...c.installs, ...c.lineups, ...c.athletes];
    const srcIds = new Set([
      ...ids(src.plays),
      ...ids(src.matchups),
      ...ids(src.installs),
      ...ids(src.lineups),
      ...ids(src.athletes),
    ]);
    for (const r of all) {
      expect(srcIds.has(r.id)).toBe(false);
      expect(r.id).toMatch(/^n\d+$/);
      expect(r.spaceId).toBe('team');
      expect(r.createdBy).toBe('u1');
      expect(r.createdAt).toBe(500);
      expect(r.updatedAt).toBe(500);
      expect(r.version).toBeUndefined();
      expect(r.syncError).toBeUndefined();
      expect(srcIds.has(r.originId!)).toBe(true);
    }
    expect(new Set(ids(all)).size).toBe(all.length);

    const byOrigin = <T extends { originId?: ID }>(t: T[], o: ID): T => t.find((r) => r.originId === o)!;
    const m1 = byOrigin(c.matchups, 'm1');
    expect(m1.offensePlayId).toBe(byOrigin(c.plays, 'p1').id);
    expect(m1.defensePlayId).toBe(byOrigin(c.plays, 'p2').id);
    expect(m1.offenseLineupId).toBe(byOrigin(c.lineups, 'l1').id);
    expect(m1.defenseLineupId).toBe(byOrigin(c.lineups, 'l2').id);
    expect(m1.name).toBe('matchup m1');
    const m2 = byOrigin(c.matchups, 'm2');
    expect(m2.offensePlayId).toBe(byOrigin(c.plays, 'p1').id);
    expect(m2.defensePlayId).toBe(byOrigin(c.plays, 'p3').id);
    expect('offenseLineupId' in m2).toBe(false);
    const i1 = byOrigin(c.installs, 'i1');
    // The dangling item stays as it was: the caller handles it.
    expect(i1.items.map((it) => it.matchupId)).toEqual([m1.id, m2.id, 'm-missing']);
    expect(i1.items.map((it) => it.id)).toEqual(['item-0', 'item-1', 'item-2']);
    const l1 = byOrigin(c.lineups, 'l1');
    expect(l1.slots.map((s) => s.athleteId)).toEqual([
      byOrigin(c.athletes, 'a1').id,
      byOrigin(c.athletes, 'a2').id,
      undefined,
    ]);
    expect(byOrigin(c.lineups, 'l2').slots[0]!.athleteId).toBe(byOrigin(c.athletes, 'a2').id);
    // Slot ids inside a play are local and untouched.
    const p1 = byOrigin(c.plays, 'p1');
    expect(p1.players[0]!.id).toBe('slot-x');
    expect(p1.progression).toEqual(['slot-x']);
  });

  it('T-TEAM-12 reuse a dependency that already has a match', () => {
    const src = sourceSpace();
    src.athletes[0] = athlete('a1', { originId: 'ta1' }); // taken out of the team earlier
    const target = records({
      plays: [play('tp1', { spaceId: 'team', originId: 'p1' })],
      athletes: [athlete('ta1', { spaceId: 'team' })],
      matchups: [matchup('tm1', 'tp1', 'x', {}, { spaceId: 'team', originId: 'm1' })],
    });
    const plan = planCopy({
      root: { kind: 'matchup', id: 'm1' },
      src,
      target,
      targetSpaceId: 'team',
      userId: 'u1',
      mode: 'new',
      canWrite: allWrite,
      newId: counter('n'),
      now: 500,
    });
    expect(plan.reuse).toEqual({ p1: 'tp1', a1: 'ta1' });
    expect(plan.topMatch).toBe('tm1');
    expect(ids(plan.create.plays)).toHaveLength(1);
    expect(plan.create.plays[0]!.originId).toBe('p2');
    expect(plan.create.athletes.map((a) => a.originId)).toEqual(['a2']);
    // The root is created fresh in mode 'new' even though it has a match.
    expect(plan.create.matchups).toHaveLength(1);
    const m = plan.create.matchups[0]!;
    expect(m.id).not.toBe('tm1');
    expect(m.originId).toBe('m1');
    expect(m.offensePlayId).toBe('tp1');
    expect(m.defensePlayId).toBe(plan.create.plays[0]!.id);
    const l1 = plan.create.lineups.find((l) => l.originId === 'l1')!;
    expect(l1.slots[0]!.athleteId).toBe('ta1');
    expect(l1.slots[1]!.athleteId).toBe(plan.create.athletes[0]!.id);
  });

  it('T-TEAM-13 match in both directions and by shared origin', () => {
    const t = (id: ID, originId?: ID): RecordMeta & { id: ID } =>
      originId === undefined ? { id, spaceId: 't' } : { id, spaceId: 't', originId };
    // B was copied from A.
    expect(findMatch({ id: 'a', spaceId: 's' }, [t('x'), t('b', 'a')])).toBe('b');
    // A was copied from B.
    expect(findMatch({ id: 'a', spaceId: 's', originId: 'b' }, [t('x'), t('b')])).toBe('b');
    // Both copied from the same origin.
    expect(findMatch({ id: 'a', spaceId: 's', originId: 'o' }, [t('x', 'q'), t('b', 'o')])).toBe('b');
    // Two records with no origin never match each other.
    expect(findMatch({ id: 'a', spaceId: 's' }, [t('x'), t('b')])).toBeUndefined();
    expect(findMatch({ id: 'a', spaceId: 's', originId: 'o' }, [t('x', 'q')])).toBeUndefined();
    expect(findMatch({ id: 'a', spaceId: 's' }, [])).toBeUndefined();
  });

  it('T-TEAM-14 update keeps ids and createdBy of matches', () => {
    const src = sourceSpace();
    src.matchups[0] = { ...src.matchups[0]!, name: 'edited', seed: 99, version: 2 };
    const target = records({
      plays: [play('tp1', { spaceId: 'team', originId: 'p1', createdBy: 'u1', version: 4 })],
      matchups: [
        {
          ...matchup(
            'tm1',
            'tp1',
            'old',
            {},
            { spaceId: 'team', originId: 'm1', createdBy: 'owner', version: 7 },
          ),
          createdAt: 100,
          updatedAt: 200,
        },
      ],
    });
    const seen: { kind: RecordKind; createdBy?: string }[] = [];
    const plan = planCopy({
      root: { kind: 'matchup', id: 'm1' },
      src,
      target,
      targetSpaceId: 'team',
      userId: 'u1',
      mode: 'update',
      canWrite: (r) => {
        seen.push({ kind: r.kind, createdBy: r.createdBy });
        return true;
      },
      newId: counter('n'),
      now: 500,
    });
    expect(seen).toContainEqual({ kind: 'matchup', createdBy: 'owner' });
    expect(seen).toContainEqual({ kind: 'play', createdBy: 'u1' });
    expect(plan.topMatch).toBe('tm1');
    expect(plan.blocked).toEqual([]);
    expect(plan.update.matchups).toHaveLength(1);
    const m = plan.update.matchups[0]!;
    expect(m.id).toBe('tm1');
    expect(m.createdBy).toBe('owner');
    expect(m.originId).toBe('m1');
    expect(m.spaceId).toBe('team');
    expect(m.version).toBe(7);
    expect(m.createdAt).toBe(100);
    expect(m.updatedAt).toBe(500);
    expect(m.name).toBe('edited');
    expect(m.seed).toBe(99);
    expect(m.offensePlayId).toBe('tp1');
    const p2 = plan.create.plays.find((p) => p.originId === 'p2')!;
    expect(m.defensePlayId).toBe(p2.id);
    expect(m.offenseLineupId).toBe(plan.create.lineups.find((l) => l.originId === 'l1')!.id);

    const up = plan.update.plays;
    expect(ids(up)).toEqual(['tp1']);
    expect(up[0]!.createdBy).toBe('u1');
    expect(up[0]!.version).toBe(4);
    expect(up[0]!.name).toBe('play p1');
    expect(plan.create.matchups).toEqual([]);
    expect(plan.create.plays.some((p) => p.originId === 'p1')).toBe(false);

    // Update needs a top-level match.
    expect(() =>
      planCopy({
        root: { kind: 'matchup', id: 'm2' },
        src,
        target,
        targetSpaceId: 'team',
        userId: 'u1',
        mode: 'update',
        canWrite: allWrite,
        newId: counter('n'),
        now: 500,
      }),
    ).toThrow();
  });

  it('T-TEAM-15 update lists unwritable matches as blocked and leaves them', () => {
    const src = sourceSpace();
    const target = records({
      plays: [
        play('tp1', { spaceId: 'team', originId: 'p1', createdBy: 'u2' }),
        play('tp2', { spaceId: 'team', originId: 'p2', createdBy: 'u1' }),
      ],
      matchups: [matchup('tm1', 'tp1', 'tp2', {}, { spaceId: 'team', originId: 'm1', createdBy: 'u1' })],
    });
    const plan = planCopy({
      root: { kind: 'matchup', id: 'm1' },
      src,
      target,
      targetSpaceId: 'team',
      userId: 'u1',
      mode: 'update',
      canWrite: (r) => r.createdBy === 'u1',
      newId: counter('n'),
      now: 500,
    });
    expect(plan.blocked).toEqual([{ kind: 'play', id: 'tp1' }]);
    expect(ids(plan.update.plays)).toEqual(['tp2']);
    expect(ids(plan.update.matchups)).toEqual(['tm1']);
    expect(plan.update.matchups[0]!.offensePlayId).toBe('tp1');
    expect(plan.update.matchups[0]!.defensePlayId).toBe('tp2');
    expect(plan.create.plays).toEqual([]);
    expect(plan.reuse).toEqual({ p1: 'tp1' });

    // The root's own match unwritable: update is not offered, and no partial plan is produced.
    expect(() =>
      planCopy({
        root: { kind: 'matchup', id: 'm1' },
        src,
        target,
        targetSpaceId: 'team',
        userId: 'u2',
        mode: 'update',
        canWrite: (r) => r.createdBy === 'u2',
        newId: counter('n'),
        now: 500,
      }),
    ).toThrow();
  });

  it('T-SYNC-30 rekey replaces seed ids and rewrites references', () => {
    const nano = (i: number, k: string): ID => `${k}${String(i).padStart(20, '0')}`;
    // Three id styles. Expected rule, written independently of the implementation: only 'nano' ids are kept;
    // every `seed-…` id is replaced, including 21-character ones that look like a nanoid.
    // Seed ids deliberately repeat across kinds ('seed-0' can be a play and an athlete).
    type Style = 'seed' | 'seed21' | 'nano';
    const style = fc.constantFrom<Style>('seed', 'seed21', 'nano');
    const portable = new Set<ID>();
    const idArb = (k: string) => (i: number, st: Style) => {
      if (st === 'seed') return `seed-${i}`;
      if (st === 'seed21') return `seed-x${String(i).padStart(15, '0')}`; // 21 chars, nanoid-shaped
      const id = nano(i, k);
      portable.add(id);
      return id;
    };
    const spec = fc.record({
      plays: fc.array(style, { minLength: 1, maxLength: 5 }),
      athletes: fc.array(style, { maxLength: 5 }),
      lineups: fc.array(
        fc.tuple(style, fc.array(fc.option(fc.nat(), { nil: undefined }), { maxLength: 4 })),
        {
          maxLength: 3,
        },
      ),
      matchups: fc.array(
        fc.tuple(
          style,
          fc.nat(),
          fc.nat(),
          fc.option(fc.nat(), { nil: undefined }),
          fc.option(fc.nat(), { nil: undefined }),
        ),
        { maxLength: 4 },
      ),
      installs: fc.array(fc.tuple(style, fc.array(fc.nat(), { maxLength: 4 })), { maxLength: 3 }),
    });

    fc.assert(
      fc.property(spec, (s) => {
        portable.clear();
        const pick = <T>(arr: T[], n: number): T | undefined =>
          arr.length ? arr[n % arr.length] : undefined;
        const plays = s.plays.map((seed, i) => play(idArb('P')(i, seed)));
        const athletes = s.athletes.map((seed, i) => athlete(idArb('A')(i, seed)));
        const lineups = s.lineups.map(([seed, slots], i) =>
          lineup(
            idArb('L')(i, seed),
            slots.map((n) => (n === undefined ? undefined : pick(athletes, n)?.id)),
          ),
        );
        const matchups = s.matchups.map(([seed, o, d, ol, dl], i) =>
          matchup(idArb('M')(i, seed), pick(plays, o)!.id, pick(plays, d)!.id, {
            ...(ol !== undefined && lineups.length ? { offenseLineupId: pick(lineups, ol)!.id } : {}),
            ...(dl !== undefined && lineups.length ? { defenseLineupId: pick(lineups, dl)!.id } : {}),
          }),
        );
        const installs = s.installs.map(([seed, ms], i) =>
          install(idArb('I')(i, seed), matchups.length ? ms.map((n) => pick(matchups, n)!.id) : []),
        );
        const recs = records({ plays, athletes, lineups, matchups, installs });
        const before = JSON.stringify(recs);

        const { recs: out, idMap } = rekeyRecords(recs, counter('new-'));
        expect(JSON.stringify(recs)).toBe(before);

        const tables = ['plays', 'matchups', 'installs', 'lineups', 'athletes'] as const;
        for (const t of tables) {
          const a = recs[t] as { id: ID }[];
          const b = out[t] as { id: ID }[];
          expect(b).toHaveLength(a.length);
          a.forEach((r, i) => {
            if (portable.has(r.id)) expect(b[i]!.id).toBe(r.id);
            else {
              expect(b[i]!.id).not.toBe(r.id);
              expect(idMap[r.id]).toBeDefined();
            }
          });
        }
        // Server ids are global (one `records` table): no two output records share an id, across kinds too.
        const allOut = tables.flatMap((t) => ids(out[t] as { id: ID }[]));
        expect(new Set(allOut).size).toBe(allOut.length);

        // Every reference points at the output record that sat where the source's target sat.
        const at = (t: (typeof tables)[number], srcId: ID): ID => {
          const i = (recs[t] as { id: ID }[]).findIndex((r) => r.id === srcId);
          expect(i).toBeGreaterThanOrEqual(0);
          return (out[t] as { id: ID }[])[i]!.id;
        };
        out.matchups.forEach((m, i) => {
          const sm = recs.matchups[i]!;
          expect(m.offensePlayId).toBe(at('plays', sm.offensePlayId));
          expect(m.defensePlayId).toBe(at('plays', sm.defensePlayId));
          if (sm.offenseLineupId) expect(m.offenseLineupId).toBe(at('lineups', sm.offenseLineupId));
          if (sm.defenseLineupId) expect(m.defenseLineupId).toBe(at('lineups', sm.defenseLineupId));
        });
        out.installs.forEach((ins, i) =>
          ins.items.forEach((it, j) =>
            expect(it.matchupId).toBe(at('matchups', recs.installs[i]!.items[j]!.matchupId)),
          ),
        );
        out.lineups.forEach((l, i) =>
          l.slots.forEach((sl, j) => {
            const a = recs.lineups[i]!.slots[j]!.athleteId;
            if (a === undefined) expect(sl.athleteId).toBeUndefined();
            else expect(sl.athleteId).toBe(at('athletes', a));
          }),
        );
        for (const t of tables) for (const r of out[t] as RecordMeta[]) expect(r.originId).toBeUndefined();
      }),
    );

    // References to records outside the set stay as they are; a custom `keep` is honoured.
    const { recs: out, idMap } = rekeyRecords(
      records({ plays: [play('seed-a')], matchups: [matchup('keep-me', 'seed-a', 'seed-outside')] }),
      counter('k'),
      (id) => id.startsWith('keep'),
    );
    expect(idMap).toEqual({ 'seed-a': 'k1' });
    expect(out.matchups[0]).toMatchObject({
      id: 'keep-me',
      offensePlayId: 'k1',
      defensePlayId: 'seed-outside',
    });
  });
});
