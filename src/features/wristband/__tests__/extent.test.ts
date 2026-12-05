import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import type { Action, Play, PlayerSlot } from '@/domain/types';
import {
  BACK_LINE_YD,
  CROP_PAD_YD,
  diagramExtent,
  sheetExtent,
  squeezeDeep,
  SQUEEZE_FROM_YD,
  TOP_YD,
  Y_PAD_YD,
} from '../extent';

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
  it('T-WB-06 every play shows LOS − 6 to LOS + 10 yd; x padded', () => {
    expect(CROP_PAD_YD).toBe(1.5);
    expect(TOP_YD).toBe(10);
    expect(BACK_LINE_YD).toBe(5);
    expect(Y_PAD_YD).toBe(1);
    const e = diagramExtent(
      play([
        slot('x', -3, -1, [{ type: 'route', path: [{ x: -3, y: 9.2 }], endBehavior: 'stop' }]),
        slot('z', 4, -1),
      ]),
      field,
    );
    // The 5-yd line behind the LOS stays, plus 1 yd for a token on it.
    expect(e).toEqual({ minX: -4.5, maxX: 5.5, minY: -6, maxY: 10 });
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

  it('T-WB-08 a QB on the 5-yd line gets 1 yd below; a back deeper pulls the bottom down', () => {
    expect(diagramExtent(play([slot('q', 0, -5), slot('c', 0, -0.5)]), field)).toMatchObject({
      minY: -6,
      maxY: 10,
    });
    expect(diagramExtent(play([slot('q', 0, -5), slot('r', 2, -7)]), field)).toMatchObject({
      minY: -8,
      maxY: 10,
    });
  });

  it('T-WB-37 x counts the whole route, deep part included', () => {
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
    expect(e.maxX).toBe(13.5);
  });

  it('T-WB-41 squeezeDeep: a post keeps 0–5 yd, fits the rest into 5–10, and marks its break', () => {
    expect(SQUEEZE_FROM_YD).toBe(5);
    const { lines, mark } = squeezeDeep([
      [
        { x: 0, y: -1 },
        { x: 0, y: 12 },
        { x: -6, y: 18 },
      ],
    ]);
    const [from, brk, end] = lines[0]!;
    expect(from).toEqual({ x: 0, y: -1 });
    expect(brk!.x).toBe(0);
    expect(brk!.y).toBeCloseTo(5 + (7 * 5) / 13, 9);
    expect(end).toEqual({ x: -6, y: 10 });
    // Depth is the run's: from the player's start (−1) to the break (12).
    expect(mark).toEqual({ at: brk, depth: 13, next: end });
  });

  it('T-WB-43 squeezeDeep: a corner is marked at its break on the vertical, not at its end', () => {
    const { lines, mark } = squeezeDeep([
      [
        { x: 0, y: -1 },
        { x: 0, y: 10 },
        { x: 7, y: 17 },
      ],
    ]);
    expect(mark?.depth).toBe(11);
    expect(mark?.at).toEqual(lines[0]![1]);
    expect(mark?.at.y).toBeCloseTo(5 + (5 * 5) / 12, 9);
  });

  it('T-WB-45 squeezeDeep: a straight run (go) is squeezed with no number; a short route is left alone', () => {
    expect(
      squeezeDeep([
        [
          { x: 0, y: -1 },
          { x: 0, y: 15 },
        ],
      ]),
    ).toEqual({
      lines: [
        [
          { x: 0, y: -1 },
          { x: 0, y: 10 },
        ],
      ],
      mark: null,
    });
    // A break at 5 yd is drawn true to scale: no number either.
    expect(
      squeezeDeep([
        [
          { x: 0, y: -1 },
          { x: 0, y: 5 },
          { x: 6, y: 12 },
        ],
      ]).mark,
    ).toBeNull();
    const short = [
      [
        { x: 0, y: -1 },
        { x: 0, y: 6 },
        { x: 4, y: 10 },
      ],
    ];
    expect(squeezeDeep(short)).toEqual({ lines: short, mark: null });
  });

  it('T-WB-44 squeezeDeep: an option stem and its branches share one scale; the stem end is the mark', () => {
    const stemEnd = { x: 0, y: 8 };
    const { lines, mark } = squeezeDeep([
      [{ x: 0, y: -1 }, stemEnd],
      [stemEnd, { x: 4, y: 15 }],
      [stemEnd, { x: -4, y: 9 }],
    ]);
    expect(lines[0]![1]!.y).toBeCloseTo(6.5, 9);
    expect(lines[1]![0]).toEqual(lines[0]![1]);
    expect(lines[1]![1]).toEqual({ x: 4, y: 10 });
    expect(mark?.depth).toBe(9);
    expect(mark?.at).toEqual(lines[0]![1]);
  });

  it('T-WB-47 sheetExtent: one window for the whole sheet, centred on the ball', () => {
    const fields = createDefaultFields();
    const narrow = play([slot('y', 2, -1), slot('z', 5, -1)]);
    const wide = play([slot('x', -12, -1), slot('z', 8, -1)]);
    // Widest reach is 12 yd (left), padded 1.5, on both sides.
    expect(sheetExtent([narrow, wide], fields)).toEqual({ minX: -13.5, maxX: 13.5, minY: -6, maxY: 10 });
    // The bottom follows the deepest play on the sheet.
    const back = play([slot('q', 0, -5), slot('r', 2, -7)]);
    expect(sheetExtent([narrow, back], fields).minY).toBe(-8);
    // Clamped to the sidelines.
    const edge = play([slot('x', -half, -1)]);
    expect(sheetExtent([edge], fields)).toEqual({ minX: -half, maxX: half, minY: -6, maxY: 10 });
  });

  it('T-WB-51 sheetExtent: at least 10 yd each side, so an empty or narrow sheet keeps a sensible shape', () => {
    const fields = createDefaultFields();
    expect(sheetExtent([], fields)).toMatchObject({ minX: -10, maxX: 10 });
    expect(sheetExtent([play([slot('y', 2, -1)])], fields)).toMatchObject({ minX: -10, maxX: 10 });
  });
});
