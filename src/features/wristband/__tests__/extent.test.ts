import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import type { Action, Play, PlayerSlot } from '@/domain/types';
import { CROP_PAD_YD, diagramExtent } from '../extent';

const field = createDefaultFields()['5v5'];
const half = field.width / 2;
const slot = (id: string, x: number, y: number, actions: Action[] = []): PlayerSlot => ({
  id,
  role: 'WR',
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

describe('wristband diagram crop (FR-IO-09)', () => {
  it('T-WB-06 routes only: padded, then widened to 5-yd lines', () => {
    expect(CROP_PAD_YD).toBe(1.5);
    const e = diagramExtent(
      play([
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 9.2 }], endBehavior: 'stop' }]),
        slot('z', 4, -1),
      ]),
      field,
    );
    expect(e).toEqual({ minX: -4.5, maxX: 5.5, minY: -5, maxY: 15 });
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
            vsZone: [{ x: -half - 2, y: 11.5 }],
            decideAtStemEnd: true,
          },
        ]),
      ]),
      field,
    );
    expect(e.minX).toBe(-half);
    expect(e.maxX).toBe(7.5);
    expect(e.maxY).toBe(15);
  });

  it('T-WB-08 no actions: a box around the starts on 5-yd lines', () => {
    const e = diagramExtent(play([slot('q', 0, -5), slot('c', 0, -0.5)]), field);
    expect(e.minY).toBe(-10);
    expect(e.maxY).toBe(5);
    expect(e.minX).toBeLessThan(e.maxX);
  });
});
