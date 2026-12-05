import { describe, expect, it } from 'vitest';
import { placeDepthLabel, type LabelObstacles } from '../depthLabel';

const FONT = 9;
const box = (c: { x: number; y: number }, text: string) => {
  const hw = 0.3 * FONT * text.length + 1;
  const hh = FONT / 2;
  return { x0: c.x - hw, x1: c.x + hw, y0: c.y - hh, y1: c.y + hh };
};

describe('placeDepthLabel (FR-IO-09, D-68)', () => {
  // C: stem up from (100,100) to the break at (100,50), then up-right. X runs up close on the left at x = 90.
  const at = { x: 100, y: 50 };
  const obstacles: LabelObstacles = {
    segments: [
      { a: { x: 100, y: 100 }, b: at },
      { a: at, b: { x: 140, y: 20 } },
      { a: { x: 90, y: 100 }, b: { x: 90, y: 0 } },
    ],
    circles: [],
  };
  const bounds = { w: 200, h: 120 };

  it('T-WB-53 sits right beside the break, in the open space away from a neighbour route', () => {
    const c = placeDepthLabel(at, '8', FONT, obstacles, bounds);
    expect(Math.hypot(c.x - at.x, c.y - at.y)).toBeLessThan(12);
    const b = box(c, '8');
    // Not across X's line at x = 90, not across its own lines.
    expect(b.x0 > 90 || b.x1 < 90).toBe(true);
    expect(b.x0).toBeGreaterThan(100); // right of its own stem
    expect(c.y).toBeGreaterThan(at.y); // below the diagonal, beside the stem
  });

  it('T-WB-54 stays inside the drawing', () => {
    const edge = { x: 196, y: 3 };
    const c = placeDepthLabel(
      edge,
      '12',
      FONT,
      { segments: [{ a: { x: 196, y: 100 }, b: edge }], circles: [] },
      bounds,
    );
    const b = box(c, '12');
    expect(b.x0).toBeGreaterThanOrEqual(0);
    expect(b.x1).toBeLessThanOrEqual(bounds.w);
    expect(b.y0).toBeGreaterThanOrEqual(0);
    expect(b.y1).toBeLessThanOrEqual(bounds.h);
  });
});
