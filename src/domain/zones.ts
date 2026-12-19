/**
 * Zone presets (SRS §5.3 ZonePresetId, FR-DEF-03). Polygons are ball-relative yards for a field of width W:
 * the x values below are for W = 30 and scale by W / 30; y values are fixed depths from the LOS.
 *
 * | id | x range (W=30) | y range | default dropPoint |
 * | deep-half-L | [−15, 0] | [10, 30] | (−7.5, 15) |      deep-half-R mirrored
 * | deep-third-L | [−15, −5] | [10, 30] | (−10, 15) |   deep-third-R mirrored
 * | deep-third-M | [−5, 5] | [10, 30] | (0, 16) |
 * | deep-middle | [−15, 15] | [10, 30] | (0, 14) |   single-high safety, whole width (D-70)
 * | flat-L | [−15, −8] | [0, 7] | (−10, 5) |            flat-R mirrored
 * | hook-L | [−8, −1] | [3, 10] | (−4, 7) |             hook-R mirrored
 * | hook-M | [−4, 4] | [3, 10] | (0, 6) |
 * | shallow-half-L | [−15, 0] | [3, 10] | (−7.5, 7) |   shallow-half-R mirrored (half the field, not a quarter)
 * | curl-flat-L | [−15, −4] | [0, 12] | (−9, 7) |       curl-flat-R mirrored
 * | quarter-out-L | [−15, −7.5] | [0, 30] | (−11.25, 5) | quarter-out-R mirrored (D-49)
 * | quarter-mid-L | [−7.5, 0] | [0, 30] | (−3.75, 5) |   quarter-mid-R mirrored
 * | under-L | [−15, −5] | [0, 7] | (−10, 5) |            under-R mirrored (D-82: the deep-third columns)
 * | under-M | [−5, 5] | [0, 7] | (0, 5) |                 3 under zones that tile LOS → 7 yd with no gap
 * Polygons are axis-aligned rectangles listed counter-clockwise from the bottom-left corner.
 */
import { ZONE_MENU_IDS, ZONE_PRESET_IDS } from './types';
import type { FieldConfig, LateralSide, Point, ZoneAction, ZonePresetId } from './types';

export type ZoneKind = 'deep' | 'flat' | 'hook' | 'curl' | 'custom';

export interface ZoneShape {
  polygon: Point[];
  dropPoint: Point;
}

interface PresetSpec {
  /** x range for W = 30 (left presets / middle presets as listed). */
  x: [number, number];
  y: [number, number];
  drop: Point;
}

/** Left / middle specs; right presets mirror the left ones across x = 0. */
const SPECS: Record<ZonePresetId, PresetSpec> = {
  'deep-half-L': { x: [-15, 0], y: [10, 30], drop: { x: -7.5, y: 15 } },
  'deep-half-R': { x: [0, 15], y: [10, 30], drop: { x: 7.5, y: 15 } },
  'deep-third-L': { x: [-15, -5], y: [10, 30], drop: { x: -10, y: 15 } },
  'deep-third-M': { x: [-5, 5], y: [10, 30], drop: { x: 0, y: 16 } },
  'deep-third-R': { x: [5, 15], y: [10, 30], drop: { x: 10, y: 15 } },
  'deep-middle': { x: [-15, 15], y: [10, 30], drop: { x: 0, y: 14 } },
  'flat-L': { x: [-15, -8], y: [0, 7], drop: { x: -10, y: 5 } },
  'flat-R': { x: [8, 15], y: [0, 7], drop: { x: 10, y: 5 } },
  'hook-L': { x: [-8, -1], y: [3, 10], drop: { x: -4, y: 7 } },
  'hook-R': { x: [1, 8], y: [3, 10], drop: { x: 4, y: 7 } },
  'hook-M': { x: [-4, 4], y: [3, 10], drop: { x: 0, y: 6 } },
  'shallow-half-L': { x: [-15, 0], y: [3, 10], drop: { x: -7.5, y: 7 } },
  'shallow-half-R': { x: [0, 15], y: [3, 10], drop: { x: 7.5, y: 7 } },
  'curl-flat-L': { x: [-15, -4], y: [0, 12], drop: { x: -9, y: 7 } },
  'curl-flat-R': { x: [4, 15], y: [0, 12], drop: { x: 9, y: 7 } },
  'quarter-out-L': { x: [-15, -7.5], y: [0, 30], drop: { x: -11.25, y: 5 } },
  'quarter-mid-L': { x: [-7.5, 0], y: [0, 30], drop: { x: -3.75, y: 5 } },
  'quarter-mid-R': { x: [0, 7.5], y: [0, 30], drop: { x: 3.75, y: 5 } },
  'under-L': { x: [-15, -5], y: [0, 7], drop: { x: -10, y: 5 } },
  'under-M': { x: [-5, 5], y: [0, 7], drop: { x: 0, y: 5 } },
  'under-R': { x: [5, 15], y: [0, 7], drop: { x: 10, y: 5 } },
  'quarter-out-R': { x: [7.5, 15], y: [0, 30], drop: { x: 11.25, y: 5 } },
};

/** `v * k` without producing -0. */
function sx(v: number, k: number): number {
  const r = v * k;
  return r === 0 ? 0 : r;
}

export function zonePreset(id: ZonePresetId, field: FieldConfig): ZoneShape {
  const spec = SPECS[id];
  const k = field.width / 30;
  const x0 = sx(spec.x[0], k);
  const x1 = sx(spec.x[1], k);
  const [y0, y1] = spec.y;
  return {
    polygon: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    dropPoint: { x: sx(spec.drop.x, k), y: spec.drop.y },
  };
}

/**
 * Polygon of a ZoneAction zone (preset → zonePreset polygon; custom → its polygon copy). A preset `offset`
 * shifts it (D-29), cut at the sidelines and the LOS. Custom polygons store their real position and ignore it.
 */
export function zonePolygon(
  zone: Exclude<ZoneAction['zone'], 'lane'>,
  field: FieldConfig,
  offset?: Point,
): Point[] {
  if (typeof zone !== 'string') return zone.polygon.map((p) => ({ x: p.x, y: p.y }));
  const { polygon } = zonePreset(zone, field);
  if (!offset) return polygon;
  const half = field.width / 2;
  return polygon.map((p) => ({
    x: Math.min(half, Math.max(-half, p.x + offset.x)),
    y: Math.max(0, p.y + offset.y),
  }));
}

/** Preset placed on a defender at `at` (D-29): its drop point lands on the defender. Zero shift → no offset. */
export function zoneAt(
  id: ZonePresetId,
  at: Point,
  field: FieldConfig,
): Pick<ZoneAction, 'dropPoint' | 'offset'> {
  const { dropPoint } = zonePreset(id, field);
  const x = at.x - dropPoint.x;
  const y = at.y - dropPoint.y;
  return x === 0 && y === 0 ? { dropPoint } : { dropPoint: { x: at.x, y: at.y }, offset: { x, y } };
}

/** deep-*, flat-*, hook-*, curl-flat-* → kind; custom polygon → 'deep' when its min y ≥ 8, else 'custom'. */
export function zoneKind(zone: ZoneAction['zone']): ZoneKind {
  // D-51: a lane zone runs from the LOS 10 yd deep, like the lane rectangle it replaced.
  if (zone === 'lane') return 'custom';
  if (typeof zone === 'string') {
    if (zone.startsWith('deep-')) return 'deep';
    if (zone.startsWith('flat-')) return 'flat';
    // D-82: the outside under zones play like flats, the middle one like a hook.
    if (zone === 'under-L' || zone === 'under-R') return 'flat';
    if (zone === 'under-M') return 'hook';
    if (zone.startsWith('hook-') || zone.startsWith('shallow-')) return 'hook';
    // D-49 quarters start at the LOS: they play the closest receiver, like curl-flat.
    if (zone.startsWith('quarter-')) return 'curl';
    return 'curl';
  }
  if (zone.polygon.length === 0) return 'custom';
  const minY = Math.min(...zone.polygon.map((p) => p.y));
  return minY >= 8 ? 'deep' : 'custom';
}

/** §8.6 zone pha 2: deep zones pick the deepest receiver, shallow ones the closest. */
export function isDeepZone(zone: ZoneAction['zone']): boolean {
  return zoneKind(zone) === 'deep';
}

/**
 * §8.2.3 fallback: the shallow zone on the same side as x (D-70: x < −0.25 → shallow-half-L, x > 0.25 →
 * shallow-half-R, else hook-M), the 5v5 underneath split instead of the tackle hook-L / hook-R.
 */
export function hookZoneForX(x: number): ZonePresetId {
  if (x < -0.25) return 'shallow-half-L';
  if (x > 0.25) return 'shallow-half-R';
  return 'hook-M';
}

/** Side of a preset (-L → 'left', -R → 'right', middle → null). */
export function zoneSide(id: ZonePresetId): LateralSide | null {
  if (id.endsWith('-L')) return 'left';
  if (id.endsWith('-R')) return 'right';
  return null;
}

/** The 5v5 zone menu (D-70), led by the current preset when an older play uses one that is off it. */
export function zoneMenu(current: unknown): ZonePresetId[] {
  const preset = (ZONE_PRESET_IDS as readonly unknown[]).includes(current) ? (current as ZonePresetId) : null;
  return preset && !ZONE_MENU_IDS.includes(preset) ? [preset, ...ZONE_MENU_IDS] : [...ZONE_MENU_IDS];
}
