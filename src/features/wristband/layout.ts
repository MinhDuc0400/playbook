/** Wristband sheet math (FR-IO-09, D-56): paper sizes, equal cells inside a margin, pages, export pixel ratio. Pure. */
import type { NumberSize, Paper, WristbandLayout } from '@/domain/types';

export type { NumberSize, Paper, WristbandLayout } from '@/domain/types';

export const PAGE_MARGIN_MM = 5;
/** CSS pixels per millimetre (96 dpi). */
export const CSS_PX_PER_MM = 96 / 25.4;
export const MAX_COLS = 6;
export const MAX_ROWS = 8;

export const DEFAULT_LAYOUT: WristbandLayout = {
  paper: 'a6',
  orientation: 'landscape',
  cols: 3,
  rows: 2,
  numberSize: 'md',
  showName: true,
  cutLines: true,
};

export const PAPERS: readonly Paper[] = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];

/** Portrait width × height in mm. */
const PORTRAIT_MM: Record<Paper, { w: number; h: number }> = {
  a1: { w: 594, h: 841 },
  a2: { w: 420, h: 594 },
  a3: { w: 297, h: 420 },
  a4: { w: 210, h: 297 },
  a5: { w: 148, h: 210 },
  a6: { w: 105, h: 148 },
};

export function pageSizeMm(
  paper: Paper,
  orientation: WristbandLayout['orientation'],
): { w: number; h: number } {
  const p = PORTRAIT_MM[paper];
  return orientation === 'portrait' ? { ...p } : { w: p.h, h: p.w };
}

export interface RectMm {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Cells row by row, equal size, filling the page inside the margin. */
export function cellRectsMm(layout: WristbandLayout): RectMm[] {
  const { cols, rows } = clampLayout(layout);
  const page = pageSizeMm(layout.paper, layout.orientation);
  const w = (page.w - 2 * PAGE_MARGIN_MM) / cols;
  const h = (page.h - 2 * PAGE_MARGIN_MM) / rows;
  const out: RectMm[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) out.push({ x: PAGE_MARGIN_MM + c * w, y: PAGE_MARGIN_MM + r * h, w, h });
  }
  return out;
}

export function paginate<T>(items: readonly T[], perPage: number): T[][] {
  const n = Math.max(1, Math.floor(perPage));
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += n) pages.push(items.slice(i, i + n));
  return pages;
}

const TARGET_DPI = 300;
const MAX_AREA_PX = 16_000_000;
const MAX_SIDE_PX = 16_384;

/** html-to-image pixel ratio for a page of `wMm` × `hMm` drawn at `cssPxPerMm`: 300 dpi, within canvas limits. */
export function pixelRatioFor(wMm: number, hMm: number, cssPxPerMm: number): number {
  const cssW = wMm * cssPxPerMm;
  const cssH = hMm * cssPxPerMm;
  const target = TARGET_DPI / 25.4 / cssPxPerMm;
  const byArea = Math.sqrt(MAX_AREA_PX / (cssW * cssH));
  const bySide = MAX_SIDE_PX / Math.max(cssW, cssH);
  // Rounded down so the canvas (whole pixels) stays inside the caps.
  return Math.floor(Math.min(target, byArea, bySide) * 1000) / 1000;
}

/** The A6 landscape 3 × 2 cell (mm): numbers and drawings are sized for it and grow with bigger cells. */
export const REF_CELL_MM = { w: 46, h: 47.5 };

/** How much bigger than the reference cell this one is (never below 1). */
export function cellScale(cell: RectMm): number {
  return Math.max(1, Math.min(cell.w / REF_CELL_MM.w, cell.h / REF_CELL_MM.h));
}

const clampInt = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : lo)));

export function clampLayout(l: WristbandLayout): WristbandLayout {
  return { ...l, cols: clampInt(l.cols, 1, MAX_COLS), rows: clampInt(l.rows, 1, MAX_ROWS) };
}

/** Number size steps (mm) for the reference cell; the header strip is `HEADER_LINE` × that. */
export const NUMBER_FONT_MM: Record<NumberSize, number> = { sm: 4, md: 6, lg: 9 };
export const HEADER_LINE = 1.3;
export const CELL_PAD_MM = 1;
/** Drawing margin (diagram units) around the field window; wider when option M / Z labels must fit. */
export const DRAW_PAD_PX = 4;
export const LABEL_PAD_PX = 20;

export interface SheetGrid {
  cells: RectMm[];
  /** How much the number and the drawing's lines / tokens grow (≥ 1). */
  scale: number;
  headerMm: number;
}

/**
 * Cells for a sheet (D-67): the user's columns; each cell exactly as tall as its header strip plus the drawing at
 * full cell width (`aspect` = window height / width), capped at the page; then as many rows as fit. Rows touch, the
 * rest of the page stays blank at the bottom.
 */
export function sheetGrid(layout: WristbandLayout, aspect: number, labelRoom: boolean): SheetGrid {
  const { cols } = clampLayout(layout);
  const page = pageSizeMm(layout.paper, layout.orientation);
  const availW = page.w - 2 * PAGE_MARGIN_MM;
  const availH = page.h - 2 * PAGE_MARGIN_MM;
  const w = availW / cols;
  const scale = Math.max(1, w / REF_CELL_MM.w);
  const headerMm = NUMBER_FONT_MM[layout.numberSize] * scale * HEADER_LINE;
  const pad = labelRoom ? LABEL_PAD_PX : DRAW_PAD_PX;
  const drawWu = ((w - 2 * CELL_PAD_MM) * CSS_PX_PER_MM) / scale;
  const drawHmm = (((drawWu - 2 * pad) * aspect + 2 * pad) * scale) / CSS_PX_PER_MM;
  const h = Math.min(availH, 2 * CELL_PAD_MM + headerMm + drawHmm);
  const rows = Math.max(1, Math.floor(availH / h + 1e-9));
  const cells: RectMm[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) cells.push({ x: PAGE_MARGIN_MM + c * w, y: PAGE_MARGIN_MM + r * h, w, h });
  }
  return { cells, scale, headerMm };
}
