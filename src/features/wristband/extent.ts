/**
 * Wristband diagram crop (FR-IO-09, D-56): just the area the play uses. Pure.
 * Points = every slot's start, motion, route, option stem and both branches (absolute, D-08). x: padded by
 * `CROP_PAD_YD`, clamped to the sidelines. y (D-60): from `Y_PAD_YD` below the lowest point (the QB, usually) up to
 * LOS + `TOP_YD`, or further when a route goes deeper.
 */
import { DEFAULT_BALL_SPOT, sidelineBounds } from '@/domain/field';
import type { FieldConfig, Play, Point } from '@/domain/types';

export const CROP_PAD_YD = 1.5;
export const YARD_STEP = 5;
/** Every diagram shows the field up to here (yd past the LOS). */
export const TOP_YD = 15;
/** Room below the lowest player (token radius ≈ 0.9 yd) and above a route deeper than `TOP_YD`. */
export const Y_PAD_YD = 1;

export interface ExtentYd {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function playPoints(play: Play): Point[] {
  const pts: Point[] = [];
  for (const slot of play.players) {
    pts.push(slot.start);
    for (const a of slot.actions) {
      if (a.type === 'motion' || a.type === 'route') pts.push(...a.path);
      else if (a.type === 'option') pts.push(...a.stem, ...a.vsMan, ...a.vsZone);
    }
  }
  return pts;
}

export function diagramExtent(play: Play, field: FieldConfig): ExtentYd {
  const pts = playPoints(play);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const side = sidelineBounds(field, DEFAULT_BALL_SPOT);
  const minX = Math.max(side.minX, (pts.length ? Math.min(...xs) : 0) - CROP_PAD_YD);
  const maxX = Math.min(side.maxX, (pts.length ? Math.max(...xs) : 0) + CROP_PAD_YD);
  const minY = (pts.length ? Math.min(...ys) : 0) - Y_PAD_YD;
  const deepest = pts.length ? Math.max(...ys) : 0;
  const maxY = deepest > TOP_YD ? deepest + Y_PAD_YD : TOP_YD;
  return { minX, maxX, minY, maxY };
}
