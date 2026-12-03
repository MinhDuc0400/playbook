import { describe, expect, it } from 'vitest';
import {
  cellRectsMm,
  cellScale,
  clampLayout,
  DEFAULT_LAYOUT,
  pageSizeMm,
  paginate,
  PAGE_MARGIN_MM,
  pixelRatioFor,
} from '../layout';

const PX_PER_MM = 96 / 25.4;

describe('wristband layout math (FR-IO-09)', () => {
  it('T-WB-01 page sizes', () => {
    expect(pageSizeMm('a6', 'landscape')).toEqual({ w: 148, h: 105 });
    expect(pageSizeMm('a1', 'portrait')).toEqual({ w: 594, h: 841 });
    expect(pageSizeMm('a4', 'portrait')).toEqual({ w: 210, h: 297 });
  });

  it('T-WB-02 cells fill the printable area row by row', () => {
    expect(DEFAULT_LAYOUT).toMatchObject({ paper: 'a6', orientation: 'landscape', cols: 3, rows: 2 });
    const cells = cellRectsMm(DEFAULT_LAYOUT);
    expect(PAGE_MARGIN_MM).toBe(5);
    expect(cells).toHaveLength(6);
    expect(cells[0]).toEqual({ x: 5, y: 5, w: 46, h: 47.5 });
    expect(cells[1]).toMatchObject({ x: 51, y: 5 });
    expect(cells[3]).toMatchObject({ x: 5, y: 52.5 });
  });

  it('T-WB-03 paginate', () => {
    expect(paginate([1, 2, 3, 4, 5, 6, 7], 6).map((p) => p.length)).toEqual([6, 1]);
    expect(paginate([], 6)).toEqual([]);
  });

  it('T-WB-04 pixel ratio: 300 dpi, capped for big sheets', () => {
    expect(pixelRatioFor(148, 105, PX_PER_MM)).toBeCloseTo(300 / 96, 2);
    const r = pixelRatioFor(594, 841, PX_PER_MM);
    const w = 594 * PX_PER_MM * r;
    const h = 841 * PX_PER_MM * r;
    expect(w * h).toBeLessThanOrEqual(16_000_000);
    expect(Math.max(w, h)).toBeLessThanOrEqual(16_384);
    expect(r).toBeLessThan(300 / 96);
  });

  it('T-WB-05 clamp columns and rows', () => {
    expect(clampLayout({ ...DEFAULT_LAYOUT, cols: 0, rows: 99 })).toMatchObject({ cols: 1, rows: 8 });
    expect(clampLayout({ ...DEFAULT_LAYOUT, cols: 9.6, rows: 2.2 })).toMatchObject({ cols: 6, rows: 2 });
  });

  it('T-WB-28 cell scale: 1 up to the A6 3×2 cell width, then grows with the cell', () => {
    expect(cellScale({ x: 0, y: 0, w: 46, h: 47.5 })).toBe(1);
    expect(cellScale({ x: 0, y: 0, w: 30, h: 20 })).toBe(1);
    expect(cellScale({ x: 0, y: 0, w: 92, h: 95 })).toBe(2);
    expect(cellScale({ x: 0, y: 0, w: 184, h: 40 })).toBe(1); // limited by the short side
  });
});
