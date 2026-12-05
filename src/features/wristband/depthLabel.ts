/**
 * Where a wristband depth number goes (FR-IO-09, D-68): right beside its break, in the most open spot around it,
 * so it reads as that route's and not a neighbour's. Screen px. Pure.
 */
import type { ScreenPoint } from '@/components/field/viewport';

export interface LabelObstacles {
  /** Every drawn line on the cell (routes, motions, option branches, arrowhead edges). */
  segments: readonly { a: ScreenPoint; b: ScreenPoint }[];
  /** Player tokens. */
  circles: readonly { c: ScreenPoint; r: number }[];
}

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Gap between the break point and the nearest edge of the number. */
const GAP_PX = 1.5;
/** Clearance from any line that counts as fully open; more does not score higher. */
const OPEN_PX = 3;
/** Directions tried around the break. */
const DIRECTIONS = 16;
/** Rings tried outward from the closest fit, px. */
const RINGS = [0, 2, 4, 7, 10];

/** Centre (text-anchor middle, dominant-baseline central) of the number at `at`. */
export function placeDepthLabel(
  at: ScreenPoint,
  text: string,
  fontPx: number,
  obstacles: LabelObstacles,
  bounds: { w: number; h: number },
): ScreenPoint {
  const hw = 0.3 * fontPx * text.length + 1;
  const hh = fontPx / 2;
  let best: { c: ScreenPoint; open: number; r: number } | null = null;
  for (const ring of RINGS) {
    for (let k = 0; k < DIRECTIONS; k += 1) {
      const t = (2 * Math.PI * k) / DIRECTIONS;
      const ux = Math.cos(t);
      const uy = Math.sin(t);
      // Closest distance along (ux, uy) that keeps the box GAP_PX off the break point.
      const rx = Math.abs(ux) > 1e-9 ? (hw + GAP_PX) / Math.abs(ux) : Infinity;
      const ry = Math.abs(uy) > 1e-9 ? (hh + GAP_PX) / Math.abs(uy) : Infinity;
      const r = Math.min(rx, ry) + ring;
      const c = { x: at.x + ux * r, y: at.y + uy * r };
      const b = { x0: c.x - hw, x1: c.x + hw, y0: c.y - hh, y1: c.y + hh };
      if (b.x0 < 0 || b.y0 < 0 || b.x1 > bounds.w || b.y1 > bounds.h) continue;
      // Open space first (in half-px steps), then the closest to the break.
      const open = Math.floor(Math.min(clearance(b, obstacles), OPEN_PX) * 2) / 2;
      if (!best || open > best.open || (open === best.open && r < best.r - 1e-9)) best = { c, open, r };
    }
  }
  if (best) return best.c;
  // Nothing fits inside: clamp a spot beside the point.
  return {
    x: Math.min(Math.max(at.x + hw + GAP_PX, hw), bounds.w - hw),
    y: Math.min(Math.max(at.y, hh), bounds.h - hh),
  };
}

function clearance(b: Box, o: LabelObstacles): number {
  let m = Infinity;
  for (const s of o.segments) m = Math.min(m, boxSegDist(b, s.a, s.b));
  for (const t of o.circles) m = Math.min(m, boxPointDist(b, t.c) - t.r);
  return m;
}

function boxPointDist(b: Box, p: ScreenPoint): number {
  const dx = Math.max(b.x0 - p.x, 0, p.x - b.x1);
  const dy = Math.max(b.y0 - p.y, 0, p.y - b.y1);
  return Math.hypot(dx, dy);
}

function segPointDist(a: ScreenPoint, c: ScreenPoint, p: ScreenPoint): number {
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const l2 = vx * vx + vy * vy;
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
  return Math.hypot(a.x + vx * t - p.x, a.y + vy * t - p.y);
}

/** 0 when the segment touches the box, else the gap between them. */
function boxSegDist(b: Box, a: ScreenPoint, c: ScreenPoint): number {
  if (clipsBox(b, a, c)) return 0;
  const corners = [
    { x: b.x0, y: b.y0 },
    { x: b.x1, y: b.y0 },
    { x: b.x0, y: b.y1 },
    { x: b.x1, y: b.y1 },
  ];
  return Math.min(boxPointDist(b, a), boxPointDist(b, c), ...corners.map((k) => segPointDist(a, c, k)));
}

/** Liang–Barsky: does segment a→c cross the box? */
function clipsBox(b: Box, a: ScreenPoint, c: ScreenPoint): boolean {
  const dx = c.x - a.x;
  const dy = c.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a.x - b.x0],
    [dx, b.x1 - a.x],
    [-dy, a.y - b.y0],
    [dy, b.y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}
