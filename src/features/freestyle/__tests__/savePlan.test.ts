import { describe, expect, it } from 'vitest';
import { makePlay } from '@/db/__tests__/fixtures';
import { createPlay } from '@/domain/formations';
import { playContent, type PlaySource } from '@/domain/playContent';
import { buildRoute, type RouteTemplateId } from '@/domain/routeTree';
import type { Play, PlayerSlot } from '@/domain/types';
import { freestyleName, freshPlay, overwritten, planSave } from '../savePlan';

const NOW = new Date(2026, 11, 19, 9, 5).getTime();
const empty = (side: 'offense' | 'defense'): Play => makePlay(`e-${side}`, { side, players: [] });
const off = (): Play =>
  createPlay({ side: 'offense', format: '5v5', formationId: '5v5-off-2x1', now: 1, idGen: () => 'x' });
const tree = (label: string, x: number, id: RouteTemplateId, depth: number, outward?: 1 | -1): PlayerSlot => {
  const start = { x, y: x === 0 ? -0.5 : -1 };
  return {
    id: label,
    role: x === 0 ? 'C' : 'WR',
    label,
    start,
    actions: [buildRoute(id, start, { depth, outward })],
  };
};
const smash = (): Play => ({
  ...makePlay('s', { side: 'offense', formation: '2x1' }),
  players: [
    {
      id: 'q',
      role: 'QB',
      label: 'Q',
      start: { x: 0, y: -5 },
      actions: [{ type: 'qbDrop', depth: 2, style: 'shotgun' }],
    },
    tree('C', 0, 'flat', 1, -1),
    tree('Z', 12, 'hitch', 5),
    tree('Y', 7, 'corner', 10),
    tree('X', -12, 'slant', 3),
  ],
});
const def = (): Play => makePlay('d1', { side: 'defense' });

const ctx = (over: Partial<Parameters<typeof planSave>[2]> = {}): Parameters<typeof planSave>[2] => ({
  activeSpaceId: 'local',
  original: (side) => (side === 'offense' ? off() : def()),
  canWrite: () => true,
  ...over,
});
const srcOf = (play: Play, spaceId = 'local'): PlaySource => ({
  playId: play.id,
  name: 'Orig',
  spaceId,
  baseline: playContent(play),
});

describe('planSave', () => {
  it('fresh for a side with players and no source; no row for an empty side', () => {
    const rows = planSave({ offense: off(), defense: empty('defense') }, {}, ctx(), NOW, []);
    expect(rows.map((r) => [r.side, r.mode, r.block])).toEqual([['offense', 'fresh', null]]);
  });

  it('unchanged when the board equals the baseline, edited after a move', () => {
    const o = off();
    const sources = { offense: srcOf(o) };
    expect(planSave({ offense: o, defense: null }, sources, ctx(), NOW, [])[0]?.mode).toBe('unchanged');
    const moved = structuredClone(o);
    moved.players[0]!.start = { x: 9, y: -3 };
    expect(planSave({ offense: moved, defense: null }, sources, ctx(), NOW, [])[0]?.mode).toBe('edited');
  });

  it('block order: otherSpace, deleted, notWritable', () => {
    const o = off();
    const edited = structuredClone(o);
    edited.players[0]!.start = { x: 9, y: -3 };
    const plan = (src: PlaySource, c: ReturnType<typeof ctx>) =>
      planSave({ offense: edited, defense: null }, { offense: src }, c, NOW, [])[0]!;
    expect(plan(srcOf(o, 'team-1'), ctx({ original: () => o, canWrite: () => false })).block).toBe(
      'otherSpace',
    );
    expect(plan(srcOf(o), ctx({ original: () => undefined, canWrite: () => false })).block).toBe('deleted');
    expect(plan(srcOf(o), ctx({ canWrite: () => false })).block).toBe('notWritable');
    expect(plan(srcOf(o), ctx()).block).toBeNull();
  });

  it('default names', () => {
    const rows = planSave({ offense: smash(), defense: def() }, {}, ctx(), NOW, []);
    expect(rows[0]?.defaultName).toBe('2x1 Smash');
    expect(rows[1]?.defaultName).toBe(`${freestyleName(NOW)} · Phòng thủ`);
    const plain = planSave(
      { offense: makePlay('o', { side: 'offense' }), defense: null },
      {},
      ctx(),
      NOW,
      [],
    );
    expect(plain[0]?.defaultName).toBe('Freestyle 19/12 09:05 · Tấn công');
  });
});

describe('overwritten / freshPlay', () => {
  it('overwritten keeps identity fields and takes the board content', () => {
    const original = { ...off(), id: 'orig', name: 'Keep', tags: ['a'], notes: 'n', createdAt: 5 };
    const board = structuredClone(off());
    board.players[0]!.start = { x: 8, y: -4 };
    const out = overwritten(original, board, 99);
    expect(out).toMatchObject({
      id: 'orig',
      name: 'Keep',
      tags: ['a'],
      notes: 'n',
      createdAt: 5,
      updatedAt: 99,
    });
    expect(out.players).toEqual(board.players);
    expect(out.formation).toBe(board.formation);
  });

  it('overwritten drops optional content keys the board does not have', () => {
    const original = { ...off(), readPlan: { primary: 'x' }, progression: ['a'] } as unknown as Play;
    const board = { ...off() } as Play;
    delete board.readPlan;
    delete board.progression;
    const out = overwritten(original, board, 9);
    expect('readPlan' in out).toBe(false);
    expect('progression' in out).toBe(false);
  });

  it('freshPlay gets a new id, the freestyle tag once and no meta', () => {
    const board = { ...off(), tags: ['freestyle'], spaceId: 'team-1', version: 3 } as Play;
    const out = freshPlay(board, 'N', 7, () => 'new-id') as Play & { spaceId?: string; version?: number };
    expect(out).toMatchObject({ id: 'new-id', name: 'N', createdAt: 7, updatedAt: 7 });
    expect(out.tags.filter((x) => x === 'freestyle')).toHaveLength(1);
    expect(out.spaceId).toBeUndefined();
    expect(out.version).toBeUndefined();
  });
});
