import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import type { Action, Play, PlayerSlot } from '@/domain/types';
import { BACK_YD, CROP_PAD_YD, diagramExtent, TOP_YD, topOverflow } from '../extent';

const field = createDefaultFields()['5v5'];
const half = field.width / 2;
const slot = (id: string, x: number, y: number, actions: Action[] = []): PlayerSlot => ({
  id,
  role: id === 'q' ? 'QB' : 'WR',
  label: id.toUpperCase(),
  start: { x, y },
  actions,
});
const play = (players: PlayerSlot[]): Play => ({
  id: 'p',
  schemaVersion: 3,
  name: 'p',
  side: 'offense',
  format: '5v5',
  formation: 'f',
  strength: 'right',
  players,
  tags: [],
  createdAt: 0,
  updatedAt: 0,
});

describe('wristband diagram crop (FR-IO-09, D-62)', () => {
  it('T-WB-06 every play shows LOS − 10 to LOS + 10 yd; x padded', () => {
    expect(CROP_PAD_YD).toBe(1.5);
    expect(TOP_YD).toBe(10);
    expect(BACK_YD).toBe(10);
    const e = diagramExtent(
      play([
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 9.2 }], endBehavior: 'stop' }]),
        slot('z', 4, -1),
      ]),
      field,
    );
    expect(e).toEqual({ minX: -4.5, maxX: 5.5, minY: -10, maxY: 10 });
  });

  it('T-WB-07 motion and option branches extend the box; x clamped to the sidelines', () => {
    const e = diagramExtent(
      play([
        slot('x', -3, -1, [
          { type: 'motion', path: [{ x: 2, y: -1 }], duration: 1 },
          {
            type: 'option',
            stem: [{ x: 2, y: 4 }],
            vsMan: [{ x: 6, y: 6 }],
            vsZone: [{ x: -half - 2, y: 9.5 }],
            decideAtStemEnd: true,
          },
        ]),
      ]),
      field,
    );
    expect(e.minX).toBe(-half);
    expect(e.maxX).toBe(7.5);
  });

  it('T-WB-08 the same window with nothing drawn, or with a back behind the QB', () => {
    expect(diagramExtent(play([slot('q', 0, -5), slot('c', 0, -0.5)]), field)).toMatchObject({
      minY: -10,
      maxY: 10,
    });
    expect(diagramExtent(play([slot('q', 0, -5), slot('r', 2, -7)]), field)).toMatchObject({
      minY: -10,
      maxY: 10,
    });
  });

  it('T-WB-37 x only counts the part of a route below LOS + 10', () => {
    const e = diagramExtent(
      play([
        slot('x', 0, -2, [
          {
            type: 'route',
            path: [
              { x: 0, y: 4 },
              { x: 12, y: 16 },
            ],
            endBehavior: 'continue',
          },
        ]),
      ]),
      field,
    );
    // Crosses y = 10 at x = 6.
    expect(e.maxX).toBe(7.5);
  });

  it('T-WB-41 topOverflow: where a path leaves the top, and the depth of its first point past it', () => {
    // Post: stem to 12, break at 12 → "12" where the stem crosses 10.
    expect(
      topOverflow({ x: 0, y: -1 }, [
        { x: 0, y: 12 },
        { x: -6, y: 18 },
      ]),
    ).toEqual({ x: 0, depth: 12 });
    // Crosses on a diagonal: x interpolated at y = 10.
    expect(topOverflow({ x: 0, y: 4 }, [{ x: 12, y: 16 }])).toEqual({ x: 6, depth: 16 });
    // Stays inside: none.
    expect(
      topOverflow({ x: 0, y: -1 }, [
        { x: 0, y: 10 },
        { x: 5, y: 10 },
      ]),
    ).toBeNull();
    // Depth rounds to whole yards.
    expect(topOverflow({ x: 0, y: -1 }, [{ x: 0, y: 14.6 }])?.depth).toBe(15);
  });
});
