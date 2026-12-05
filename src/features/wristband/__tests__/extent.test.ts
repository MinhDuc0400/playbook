import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import type { Action, Play, PlayerSlot } from '@/domain/types';
import { CROP_PAD_YD, diagramExtent, TOP_YD, Y_PAD_YD } from '../extent';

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

describe('wristband diagram crop (FR-IO-09)', () => {
  it('T-WB-06 y runs from just below the lowest player to LOS + 15 yd; x padded', () => {
    expect(CROP_PAD_YD).toBe(1.5);
    expect(TOP_YD).toBe(15);
    expect(Y_PAD_YD).toBe(1);
    const e = diagramExtent(
      play([
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 9.2 }], endBehavior: 'stop' }]),
        slot('z', 4, -1),
      ]),
      field,
    );
    expect(e).toEqual({ minX: -4.5, maxX: 5.5, minY: -2, maxY: 15 });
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

  it('T-WB-08 no actions: from just below the QB up to LOS + 15 yd', () => {
    const e = diagramExtent(play([slot('q', 0, -5), slot('c', 0, -0.5)]), field);
    expect(e.minY).toBe(-6);
    expect(e.maxY).toBe(15);
    expect(e.minX).toBeLessThan(e.maxX);
  });

  it('T-WB-37 a route deeper than 15 yd still fits: the top follows it', () => {
    const e = diagramExtent(
      play([
        slot('q', 0, -3),
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 22 }], endBehavior: 'stop' }]),
      ]),
      field,
    );
    expect(e.minY).toBe(-4);
    expect(e.maxY).toBe(23);
  });

  it('T-WB-38 something behind the QB: 5 yd behind the QB, top cut to LOS + 10 yd', () => {
    const e = diagramExtent(
      play([
        slot('q', 0, -5),
        slot('r', 2, -6),
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 8 }], endBehavior: 'stop' }]),
      ]),
      field,
    );
    expect(e.minY).toBe(-10);
    expect(e.maxY).toBe(10);
  });

  it('T-WB-39 behind the QB and a route past 10 yd: the top follows the route', () => {
    const e = diagramExtent(
      play([
        slot('q', 0, -5, [
          {
            type: 'route',
            path: [
              { x: 3, y: -7 },
              { x: 8, y: 0 },
            ],
            endBehavior: 'stop',
          },
        ]),
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 13 }], endBehavior: 'stop' }]),
      ]),
      field,
    );
    expect(e.minY).toBe(-10);
    expect(e.maxY).toBe(14);
  });
});
