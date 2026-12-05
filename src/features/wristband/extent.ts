/**
 * Wristband diagram crop (FR-IO-09, D-56, D-62). Pure.
 * y: the same window for every play, LOS − `BACK_YD` to LOS + `TOP_YD`. Paths past the top are cut there and
 * marked with a yard number (`topOverflow`). x: the visible part of every slot's start, motion, route, option stem
 * and branches (absolute, D-08), padded by `CROP_PAD_YD`, clamped to the sidelines.
 */
import { DEFAULT_BALL_SPOT, sidelineBounds } from '@/domain/field';
import type { FieldConfig, Play, Point } from '@/domain/types';

export const CROP_PAD_YD = 1.5;
export const YARD_STEP = 5;
/** Yards shown past the LOS; deeper paths are cut at this line. */
export const TOP_YD = 10;
/** Yards shown behind the LOS. */
export const BACK_YD = 10;

export interface ExtentYd {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface Overflow {
  /** Where the path crosses y = top. */
  x: number;
  /** Depth of the path's first point past the top (its break, or its end), whole yards. */
  depth: number;
}

/** Where a path (from, ...path) first leaves through y = top, or null if it never does. */
export function topOverflow(from: Point, path: readonly Point[], top = TOP_YD): Overflow | null {
  let prev = from;
  for (const p of path) {
    if (p.y > top + 1e-9) {
      const t = prev.y >= top ? 0 : (top - prev.y) / (p.y - prev.y);
      return { x: prev.x + t * (p.x - prev.x), depth: Math.round(p.y) };
    }
    prev = p;
  }
  return null;
}

/** The polylines a play draws, each as [from, ...path]. */
function playPolylines(play: Play): Point[][] {
  const lines: Point[][] = [];
  for (const slot of play.players) {
    lines.push([slot.start]);
    let from = slot.start;
    for (const a of slot.actions) {
      if (a.type === 'motion') {
        lines.push([slot.start, ...a.path]);
        from = a.path[a.path.length - 1] ?? from;
      }
    }
    for (const a of slot.actions) {
      if (a.type === 'route') lines.push([from, ...a.path]);
      else if (a.type === 'option') {
        lines.push([from, ...a.stem]);
        const stemEnd = a.stem[a.stem.length - 1] ?? from;
        lines.push([stemEnd, ...a.vsMan], [stemEnd, ...a.vsZone]);
      }
    }
  }
  return lines;
}

/** Points of a polyline at or below y = top, plus where it crosses top. */
function visiblePoints(line: readonly Point[], top: number): Point[] {
  const out: Point[] = [];
  line.forEach((p, i) => {
    const prev = line[i - 1];
    if (prev && prev.y > top !== p.y > top) {
      const t = (top - prev.y) / (p.y - prev.y);
      out.push({ x: prev.x + t * (p.x - prev.x), y: top });
    }
    if (p.y <= top) out.push(p);
  });
  return out;
}

export function diagramExtent(play: Play, field: FieldConfig): ExtentYd {
  const xs = playPolylines(play).flatMap((l) => visiblePoints(l, TOP_YD).map((p) => p.x));
  const side = sidelineBounds(field, DEFAULT_BALL_SPOT);
  const minX = Math.max(side.minX, (xs.length ? Math.min(...xs) : 0) - CROP_PAD_YD);
  const maxX = Math.min(side.maxX, (xs.length ? Math.max(...xs) : 0) + CROP_PAD_YD);
  return { minX, maxX, minY: -BACK_YD, maxY: TOP_YD };
}
