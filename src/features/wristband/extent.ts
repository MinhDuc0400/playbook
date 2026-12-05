/**
 * Wristband diagram crop (FR-IO-09, D-56): just the area the play uses. Pure.
 * Points = every slot's start, motion, route, option stem and both branches (absolute, D-08). x: padded by
 * `CROP_PAD_YD`, clamped to the sidelines. y (D-60): from `Y_PAD_YD` below the lowest point (the QB, usually) up to
 * LOS + `TOP_YD`, or further when a route goes deeper. When something is behind the QB (a back, a swing), the
 * bottom drops to `BEHIND_QB_YD` behind the QB and the top to LOS + `TOP_BEHIND_YD`, keeping about the same depth.
 */
import { DEFAULT_BALL_SPOT, sidelineBounds } from '@/domain/field';
import type { FieldConfig, Play, Point } from '@/domain/types';

export const CROP_PAD_YD = 1.5;
export const YARD_STEP = 5;
/** Every diagram shows the field up to here (yd past the LOS). */
export const TOP_YD = 15;
/** Room below the lowest player (token radius ≈ 0.9 yd) and above a route deeper than `TOP_YD`. */
export const Y_PAD_YD = 1;
/** With content behind the QB: room kept behind the QB, and the lower top. */
export const BEHIND_QB_YD = 5;
export const TOP_BEHIND_YD = 10;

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
  const lowest = pts.length ? Math.min(...ys) : 0;
  const deepest = pts.length ? Math.max(...ys) : 0;
  const qb = play.players.find((s) => s.role === 'QB');
  const behind = qb !== undefined && lowest < qb.start.y - 1e-6;
  const minY = behind ? Math.min(qb.start.y - BEHIND_QB_YD, lowest - Y_PAD_YD) : lowest - Y_PAD_YD;
  const top = behind ? TOP_BEHIND_YD : TOP_YD;
  const maxY = deepest > top ? deepest + Y_PAD_YD : top;
  return { minX, maxX, minY, maxY };
}
