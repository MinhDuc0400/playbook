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
  sheetGrid,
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

  it('T-WB-49 sheetGrid: cells as tall as header + drawing at full width; as many rows as fit', () => {
    // A6 landscape, 4 columns, a 27 × 16 yd frame, no option labels.
    const g = sheetGrid({ ...DEFAULT_LAYOUT, cols: 4 }, 16 / 27, false);
    const w = (148 - 10) / 4; // 34.5 mm, below the reference width: scale 1
    expect(g.scale).toBe(1);
    expect(g.headerMm).toBeCloseTo(6 * 1.3, 9);
    const drawWu = (w - 2) * PX_PER_MM;
    const drawHmm = ((drawWu - 8) * (16 / 27) + 8) / PX_PER_MM;
    const h = 2 + 6 * 1.3 + drawHmm;
    expect(g.cells).toHaveLength(4 * Math.floor(95 / h)); // 3 rows → 12
    expect(g.cells).toHaveLength(12);
    expect(g.cells[0]).toEqual({ x: 5, y: 5, w, h: expect.closeTo(h, 9) as number });
    // Rows touch: no stretching.
    expect(g.cells[4]!.y).toBeCloseTo(5 + h, 9);
  });

  it('T-WB-50 sheetGrid: a drawing taller than the page is held to one row of page height', () => {
    const g = sheetGrid({ ...DEFAULT_LAYOUT, cols: 1 }, 2, true);
    expect(g.cells).toHaveLength(1);
    expect(g.cells[0]!.h).toBeCloseTo(95, 9);
  });
});
