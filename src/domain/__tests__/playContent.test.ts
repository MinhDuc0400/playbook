import { describe, expect, it } from 'vitest';
import { boardDiffers, playContent } from '../playContent';
import { SCHEMA_VERSION, type Play } from '../types';

function mk(over: Partial<Play> = {}): Play {
  return {
    id: 'p1',
    schemaVersion: SCHEMA_VERSION,
    name: 'Play',
    side: 'offense',
    format: '5v5',
    formation: 'Trips',
    strength: 'right',
    tags: ['a'],
    players: [
      {
        id: 's1',
        role: 'WR',
        label: 'X',
        start: { x: 2, y: 0 },
        actions: [
          {
            kind: 'route',
            path: [
              { x: 2, y: 0 },
              { x: 2, y: 8 },
            ],
            smooth: [false, false],
          },
        ] as unknown as Play['players'][number]['actions'],
      },
    ],
    createdAt: 1,
    updatedAt: 2,
    ...over,
  };
}

describe('playContent', () => {
  it('boardDiffers is false for the same play with a new id, name, tags, notes, timestamps and meta', () => {
    const base = mk();
    const baseline = playContent(base);
    const other = {
      ...structuredClone(base),
      id: 'zzz',
      name: 'Other',
      tags: ['b', 'c'],
      notes: 'hello',
      createdAt: 99,
      updatedAt: 100,
      spaceId: 'local',
      version: 3,
    } as Play;
    expect(boardDiffers(baseline, other)).toBe(false);
  });

  it('boardDiffers is true when a player moves, a route changes, or the formation changes', () => {
    const base = mk();
    const baseline = playContent(base);
    const moved = structuredClone(base);
    moved.players[0]!.start = { x: 3, y: 0 };
    expect(boardDiffers(baseline, moved)).toBe(true);

    const rerouted = structuredClone(base);
    (rerouted.players[0]!.actions[0] as unknown as { path: { y: number }[] }).path[1]!.y = 9;
    expect(boardDiffers(baseline, rerouted)).toBe(true);

    expect(boardDiffers(baseline, { ...base, formation: 'Bunch' })).toBe(true);
  });

  it('playContent omits undefined keys', () => {
    const base = mk({ readPlan: undefined, progression: undefined });
    const content = playContent(base);
    expect('readPlan' in content).toBe(false);
    expect('progression' in content).toBe(false);
    expect(boardDiffers(playContent(mk()), base)).toBe(false);
  });

  it('playContent is a deep copy', () => {
    const base = mk();
    const content = playContent(base);
    content.players[0]!.start.x = 50;
    expect(base.players[0]!.start.x).toBe(2);
  });
});
