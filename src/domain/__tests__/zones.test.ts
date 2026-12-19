import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '../field';
import { pointInPolygon } from '../geometry';
import { ZONE_MENU_IDS, ZONE_PRESET_IDS, type Point, type ZonePresetId } from '../types';
import { hookZoneForX, isDeepZone, zoneAt, zoneKind, zonePolygon, zonePreset, zoneSide } from '../zones';

const fields = createDefaultFields();
const F5 = fields['5v5'];
const F7 = fields['7v7'];

/** [x0, x1, y0, y1, dropX, dropY] for W = 30 (SRS table). */
const TABLE: Record<ZonePresetId, [number, number, number, number, number, number]> = {
  'deep-half-L': [-15, 0, 10, 30, -7.5, 15],
  'deep-half-R': [0, 15, 10, 30, 7.5, 15],
  'deep-third-L': [-15, -5, 10, 30, -10, 15],
  'deep-third-M': [-5, 5, 10, 30, 0, 16],
  'deep-third-R': [5, 15, 10, 30, 10, 15],
  'deep-middle': [-15, 15, 10, 30, 0, 14],
  'flat-L': [-15, -8, 0, 7, -10, 5],
  'flat-R': [8, 15, 0, 7, 10, 5],
  'shallow-half-L': [-15, 0, 3, 10, -7.5, 7],
  'shallow-half-R': [0, 15, 3, 10, 7.5, 7],
  'hook-L': [-8, -1, 3, 10, -4, 7],
  'hook-R': [1, 8, 3, 10, 4, 7],
  'hook-M': [-4, 4, 3, 10, 0, 6],
  'curl-flat-L': [-15, -4, 0, 12, -9, 7],
  'curl-flat-R': [4, 15, 0, 12, 9, 7],
  'quarter-out-L': [-15, -7.5, 0, 30, -11.25, 5],
  'quarter-mid-L': [-7.5, 0, 0, 30, -3.75, 5],
  'quarter-mid-R': [0, 7.5, 0, 30, 3.75, 5],
  'quarter-out-R': [7.5, 15, 0, 30, 11.25, 5],
  'under-L': [-15, -5, 0, 7, -10, 5],
  'under-M': [-5, 5, 0, 7, 0, 5],
  'under-R': [5, 15, 0, 7, 10, 5],
};

describe('zonePreset (FR-DEF-03)', () => {
  it('table covers every preset id', () => {
    expect(Object.keys(TABLE).sort()).toEqual([...ZONE_PRESET_IDS].sort());
  });

  it.each(ZONE_PRESET_IDS)('%s matches the SRS table on 5v5', (id) => {
    const [x0, x1, y0, y1, dx, dy] = TABLE[id];
    const z = zonePreset(id, F5);
    expect(z.polygon).toEqual([
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ]);
    expect(z.dropPoint).toEqual({ x: dx, y: dy });
    expect(pointInPolygon(z.dropPoint, z.polygon)).toBe(true);
  });

  it.each(ZONE_PRESET_IDS)('%s scales x by 4/3 on 7v7 and keeps y', (id) => {
    const a = zonePreset(id, F5);
    const b = zonePreset(id, F7);
    b.polygon.forEach((p, i) => {
      const q = a.polygon[i] as Point;
      expect(p.x).toBeCloseTo((q.x * 4) / 3, 9);
      expect(p.y).toBe(q.y);
    });
    expect(b.dropPoint.x).toBeCloseTo((a.dropPoint.x * 4) / 3, 9);
    expect(b.dropPoint.y).toBe(a.dropPoint.y);
    expect(pointInPolygon(b.dropPoint, b.polygon)).toBe(true);
  });

  it('polygons are counter-clockwise from the bottom-left corner', () => {
    for (const id of ZONE_PRESET_IDS) {
      const [p0, p1, p2, p3] = zonePreset(id, F5).polygon as [Point, Point, Point, Point];
      expect(p0.x).toBeLessThan(p1.x);
      expect(p0.y).toBe(p1.y);
      expect(p2.y).toBeGreaterThan(p1.y);
      expect(p3.x).toBe(p0.x);
    }
  });

  it('-L and -R presets mirror each other', () => {
    const pairs: [ZonePresetId, ZonePresetId][] = [
      ['deep-half-L', 'deep-half-R'],
      ['deep-third-L', 'deep-third-R'],
      ['flat-L', 'flat-R'],
      ['hook-L', 'hook-R'],
      ['curl-flat-L', 'curl-flat-R'],
    ];
    const xs = (pts: Point[]): number[] => pts.map((p) => p.x + 0).sort((a, b) => a - b);
    for (const field of [F5, F7]) {
      for (const [l, r] of pairs) {
        const zl = zonePreset(l, field);
        const zr = zonePreset(r, field);
        expect(xs(zr.polygon)).toEqual(xs(zl.polygon.map((p) => ({ x: -p.x + 0, y: p.y }))));
        expect(zr.dropPoint.x).toBeCloseTo(-zl.dropPoint.x, 9);
        expect(zr.dropPoint.y).toBe(zl.dropPoint.y);
      }
    }
  });

  it('never produces -0', () => {
    for (const id of ZONE_PRESET_IDS) {
      const z = zonePreset(id, F5);
      for (const p of [...z.polygon, z.dropPoint]) {
        expect(Object.is(p.x, -0)).toBe(false);
        expect(Object.is(p.y, -0)).toBe(false);
      }
    }
  });

  it('returns fresh objects each call', () => {
    const a = zonePreset('hook-M', F5);
    a.polygon[0] = { x: 99, y: 99 };
    expect(zonePreset('hook-M', F5).polygon[0]).toEqual({ x: -4, y: 3 });
  });
});

describe('D-49 quarter zones (Cover 4 / Bangkok split): LOS to the back', () => {
  const field30 = createDefaultFields()['5v5'];
  const xs = (id: ZonePresetId) => zonePreset(id, field30).polygon.map((p) => p.x);
  const ys = (id: ZonePresetId) => zonePreset(id, field30).polygon.map((p) => p.y);

  it('four quarters of the field width, out left → out right, from the LOS to y 30', () => {
    const ids: ZonePresetId[] = ['quarter-out-L', 'quarter-mid-L', 'quarter-mid-R', 'quarter-out-R'];
    const ranges = ids.map((id) => [Math.min(...xs(id)), Math.max(...xs(id))]);
    const half = field30.width / 2;
    expect(ranges).toEqual([
      [-half, -half / 2],
      [-half / 2, 0],
      [0, half / 2],
      [half / 2, half],
    ]);
    for (const id of ids) {
      expect(Math.min(...ys(id))).toBe(0);
      expect(Math.max(...ys(id))).toBe(30);
      expect(ZONE_PRESET_IDS).toContain(id);
    }
  });

  it('drop point at the quarter centre, 5 yd deep; sides; not a deep zone (closest receiver)', () => {
    expect(zonePreset('quarter-mid-R', field30).dropPoint).toEqual({ x: field30.width / 8, y: 5 });
    expect(zoneSide('quarter-out-L')).toBe('left');
    expect(zoneSide('quarter-mid-R')).toBe('right');
    expect(isDeepZone('quarter-out-R')).toBe(false);
  });
});

describe('D-82 under zones: three underneath thirds, LOS to 7 yd', () => {
  const ids: ZonePresetId[] = ['under-L', 'under-M', 'under-R'];
  const rangeX = (id: ZonePresetId, field = F5) => {
    const xs = zonePreset(id, field).polygon.map((p) => p.x);
    return [Math.min(...xs), Math.max(...xs)];
  };

  it('tile the full width with no gap and no overlap, from the LOS to 7 yd', () => {
    for (const field of [F5, F7]) {
      const half = field.width / 2;
      const ranges = ids.map((id) => rangeX(id, field));
      expect(ranges[0]![0]).toBe(-half);
      expect(ranges[0]![1]).toBeCloseTo(ranges[1]![0]!, 9);
      expect(ranges[1]![1]).toBeCloseTo(ranges[2]![0]!, 9);
      expect(ranges[2]![1]).toBe(half);
      for (const id of ids) {
        const ys = zonePreset(id, field).polygon.map((p) => p.y);
        expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, 7]);
      }
    }
  });

  it('line up with the deep thirds', () => {
    expect(rangeX('under-L')).toEqual(rangeX('deep-third-L'));
    expect(rangeX('under-M')).toEqual(rangeX('deep-third-M'));
    expect(rangeX('under-R')).toEqual(rangeX('deep-third-R'));
  });

  it('are in the 5v5 menu, with sides', () => {
    for (const id of ids) expect(ZONE_MENU_IDS).toContain(id);
    expect(zoneSide('under-L')).toBe('left');
    expect(zoneSide('under-M')).toBeNull();
    expect(zoneSide('under-R')).toBe('right');
  });
});

describe('zonePolygon', () => {
  it('preset → zonePreset polygon', () => {
    expect(zonePolygon('flat-R', F5)).toEqual(zonePreset('flat-R', F5).polygon);
    expect(zonePolygon('flat-R', F7)).toEqual(zonePreset('flat-R', F7).polygon);
  });

  it('custom → copy of its polygon', () => {
    const polygon = [
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 4 },
    ];
    const out = zonePolygon({ polygon }, F5);
    expect(out).toEqual(polygon);
    expect(out).not.toBe(polygon);
    expect(out[0]).not.toBe(polygon[0]);
  });
});

describe('D-29 zones follow the defender', () => {
  it('an offset shifts a preset without changing its size', () => {
    // deep-middle now spans the width (D-70), so the narrower deep-third-M shows the shift.
    expect(zonePolygon('deep-third-M', F5, { x: -2, y: -6 })).toEqual([
      { x: -7, y: 4 },
      { x: 3, y: 4 },
      { x: 3, y: 24 },
      { x: -7, y: 24 },
    ]);
  });

  it('cuts the shifted preset at the sidelines and the LOS', () => {
    const half = F5.width / 2;
    const out = zonePolygon('flat-L', F5, { x: -10, y: -3 });
    expect(Math.min(...out.map((p) => p.x))).toBe(-half);
    expect(Math.min(...out.map((p) => p.y))).toBe(0);
  });

  it('ignores the offset for a custom polygon', () => {
    const polygon = [
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 4 },
    ];
    expect(zonePolygon({ polygon }, F5, { x: 5, y: 5 })).toEqual(polygon);
  });

  it('zoneAt puts the drop point on the defender and the zone around it', () => {
    const at = { x: -5, y: 8 };
    const { dropPoint, offset } = zoneAt('deep-middle', at, F5);
    expect(dropPoint).toEqual(at);
    expect(pointInPolygon(at, zonePolygon('deep-middle', F5, offset))).toBe(true);
  });

  it('zoneAt at the standard spot needs no offset', () => {
    const std = zonePreset('deep-middle', F5).dropPoint;
    expect(zoneAt('deep-middle', std, F5)).toEqual({ dropPoint: std });
  });
});

describe('zoneKind / isDeepZone (§8.6)', () => {
  const expected: Record<ZonePresetId, ReturnType<typeof zoneKind>> = {
    'deep-half-L': 'deep',
    'deep-half-R': 'deep',
    'deep-third-L': 'deep',
    'deep-third-M': 'deep',
    'deep-third-R': 'deep',
    'deep-middle': 'deep',
    'flat-L': 'flat',
    'flat-R': 'flat',
    'hook-L': 'hook',
    'hook-R': 'hook',
    'hook-M': 'hook',
    'shallow-half-L': 'hook',
    'shallow-half-R': 'hook',
    'curl-flat-L': 'curl',
    'curl-flat-R': 'curl',
    'quarter-out-L': 'curl',
    'quarter-mid-L': 'curl',
    'quarter-mid-R': 'curl',
    'quarter-out-R': 'curl',
    'under-L': 'flat',
    'under-M': 'hook',
    'under-R': 'flat',
  };

  it.each(ZONE_PRESET_IDS)('%s', (id) => {
    expect(zoneKind(id)).toBe(expected[id]);
    expect(isDeepZone(id)).toBe(expected[id] === 'deep');
  });

  it('custom polygon: deep when min y >= 8, else custom', () => {
    const deep = {
      polygon: [
        { x: 0, y: 8 },
        { x: 5, y: 8 },
        { x: 5, y: 20 },
      ],
    };
    const shallow = {
      polygon: [
        { x: 0, y: 7.9 },
        { x: 5, y: 8 },
        { x: 5, y: 20 },
      ],
    };
    expect(zoneKind(deep)).toBe('deep');
    expect(isDeepZone(deep)).toBe(true);
    expect(zoneKind(shallow)).toBe('custom');
    expect(isDeepZone(shallow)).toBe(false);
  });
});

describe('hookZoneForX (§8.2.3)', () => {
  it('picks the hook zone on the same side', () => {
    expect(hookZoneForX(-10)).toBe('shallow-half-L');
    expect(hookZoneForX(-0.26)).toBe('shallow-half-L');
    expect(hookZoneForX(-0.25)).toBe('hook-M');
    expect(hookZoneForX(0)).toBe('hook-M');
    expect(hookZoneForX(0.25)).toBe('hook-M');
    expect(hookZoneForX(0.26)).toBe('shallow-half-R');
    expect(hookZoneForX(12)).toBe('shallow-half-R');
  });
});

describe('zoneSide', () => {
  it('maps -L/-R to sides and middle zones to null', () => {
    expect(zoneSide('deep-half-L')).toBe('left');
    expect(zoneSide('curl-flat-R')).toBe('right');
    expect(zoneSide('hook-M')).toBeNull();
    expect(zoneSide('deep-third-M')).toBeNull();
    expect(zoneSide('deep-middle')).toBeNull();
  });
});

describe('5v5 zone menu (D-70)', () => {
  it('T-ZONE-70 the menu drops the tackle-only zones and keeps the 18 that fit 5v5 (D-82 adds the 3 under zones)', () => {
    for (const z of ['curl-flat-L', 'curl-flat-R', 'hook-L', 'hook-R'] as const)
      expect(ZONE_MENU_IDS).not.toContain(z);
    expect(ZONE_MENU_IDS).toHaveLength(18);
    for (const z of ZONE_MENU_IDS) expect(ZONE_PRESET_IDS).toContain(z);
  });
});
