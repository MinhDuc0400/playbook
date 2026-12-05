/**
 * Wristband diagram crop (FR-IO-09, D-56, D-62). Pure.
 * y: LOS + `TOP_YD` at the top; at the bottom the 5-yd line behind the LOS (or the deepest player, if deeper) plus
 * `Y_PAD_YD` for a token on it (D-66). Deeper paths are squeezed into it and
 * marked with their real depth (`squeezeDeep`, D-63). x: every slot's start, motion, route, option stem and branches
 * (absolute, D-08), padded by `CROP_PAD_YD`, clamped to the sidelines.
 */
import { DEFAULT_BALL_SPOT, sidelineBounds } from '@/domain/field';
import type { FieldConfig, Format, Play, Point } from '@/domain/types';

export const CROP_PAD_YD = 1.5;
export const YARD_STEP = 5;
/** Yards shown past the LOS; deeper paths are squeezed under this line. */
export const TOP_YD = 10;
/** The line behind the LOS that is always shown (the QB's usual spot). */
export const BACK_LINE_YD = 5;
/** Room below the deepest player, so a token on that line is not cut. */
export const Y_PAD_YD = 1;

/** Bottom of the crop for these plays: LOS − 5 or the deepest point, whichever is lower, minus `Y_PAD_YD`. */
function bottomY(plays: readonly Play[]): number {
  const ys = plays.flatMap((p) => playPolylines(p).flatMap((l) => l.map((q) => q.y)));
  return Math.min(-BACK_LINE_YD, ...ys) - Y_PAD_YD;
}

export interface ExtentYd {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Deep paths keep 0 → this depth as drawn; above it they are squeezed so the deepest point lands on `TOP_YD`. */
export const SQUEEZE_FROM_YD = 5;

export interface DepthMark {
  /** Where the number goes: the squeezed position of the route's break. */
  at: Point;
  /** The run's depth at the break: from where the route starts (the first line's first point), whole yards. */
  depth: number;
  /** The squeezed point after it (null if none), so the number can sit on the free side. */
  next: Point | null;
}

/**
 * Fit polylines that go past LOS + `TOP_YD` into the window (D-63): y above `SQUEEZE_FROM_YD` is scaled linearly from
 * [SQUEEZE_FROM_YD, deepest] to [SQUEEZE_FROM_YD, TOP_YD]; x is kept. One scale for all the lines given (an option
 * stem and its branches). Lines that stay inside come back as they are, with no mark.
 * The mark (D-64) is the route's break: its first turning point deeper than `SQUEEZE_FROM_YD` (drawn off scale),
 * not an end. An option's stem end counts as a turning point. A squeezed straight run (a go) gets no mark.
 */
export function squeezeDeep(lines: readonly (readonly Point[])[]): {
  lines: Point[][];
  mark: DepthMark | null;
} {
  const deepest = Math.max(...lines.flat().map((p) => p.y));
  if (!(deepest > TOP_YD + 1e-9)) return { lines: lines.map((l) => [...l]), mark: null };
  const k = (TOP_YD - SQUEEZE_FROM_YD) / (deepest - SQUEEZE_FROM_YD);
  const fit = (p: Point): Point =>
    p.y <= SQUEEZE_FROM_YD ? p : { x: p.x, y: SQUEEZE_FROM_YD + (p.y - SQUEEZE_FROM_YD) * k };
  // A line's last point is a turning point when another line starts there (option stem → branches).
  const starts = lines.slice(1).map((l) => l[0]);
  const runFrom = lines[0]?.[0]?.y ?? 0;
  let mark: DepthMark | null = null;
  for (const l of lines) {
    for (let i = 1; i < l.length && !mark; i += 1) {
      const p = l[i]!;
      const isEnd = i === l.length - 1;
      const next = isEnd ? lines.find((o) => o[0] === p)?.[1] : l[i + 1];
      if ((isEnd && !starts.includes(p)) || p.y <= SQUEEZE_FROM_YD + 1e-9) continue;
      mark = { at: fit(p), depth: Math.round(p.y - runFrom), next: next ? fit(next) : null };
    }
  }
  return { lines: lines.map((l) => l.map(fit)), mark };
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

export function diagramExtent(play: Play, field: FieldConfig): ExtentYd {
  const xs = playPolylines(play).flatMap((l) => l.map((p) => p.x));
  const side = sidelineBounds(field, DEFAULT_BALL_SPOT);
  const minX = Math.max(side.minX, (xs.length ? Math.min(...xs) : 0) - CROP_PAD_YD);
  const maxX = Math.min(side.maxX, (xs.length ? Math.max(...xs) : 0) + CROP_PAD_YD);
  return { minX, maxX, minY: bottomY([play]), maxY: TOP_YD };
}

/** Narrowest half-width of a sheet window, so a sheet of narrow plays (or none) keeps a sensible cell shape. */
export const MIN_REACH_YD = 10;

/**
 * One window for every cell of a sheet (D-65), so all diagrams share scale, LOS and ball spot: x reaches the widest
 * play's farthest point on both sides of the ball (each play padded and clamped as in `diagramExtent`); the bottom
 * fits the deepest play on the sheet.
 */
export function sheetExtent(plays: readonly Play[], fields: Record<Format, FieldConfig>): ExtentYd {
  const reach = Math.max(
    MIN_REACH_YD,
    ...plays.map((p) => {
      const e = diagramExtent(p, fields[p.format]);
      return Math.max(-e.minX, e.maxX);
    }),
  );
  return { minX: -reach, maxX: reach, minY: bottomY(plays), maxY: TOP_YD };
}
