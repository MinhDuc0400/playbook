/**
 * Wristband diagram crop (FR-IO-09, D-56): just the area the play uses. Pure.
 * Points = every slot's start, motion, route, option stem and both branches (absolute, D-08); padded by
 * `CROP_PAD_YD`, x clamped to the sidelines, y widened outward to the 5-yd lines counted from the LOS.
 */
import { DEFAULT_BALL_SPOT, sidelineBounds } from '@/domain/field';
import type { FieldConfig, Play, Point } from '@/domain/types';

export const CROP_PAD_YD = 1.5;
export const YARD_STEP = 5;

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
  const minY = Math.floor(((pts.length ? Math.min(...ys) : 0) - CROP_PAD_YD) / YARD_STEP) * YARD_STEP;
  const maxY = Math.ceil(((pts.length ? Math.max(...ys) : 0) + CROP_PAD_YD) / YARD_STEP) * YARD_STEP;
  return { minX, maxX, minY, maxY };
}
