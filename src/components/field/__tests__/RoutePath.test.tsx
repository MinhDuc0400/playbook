import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import { FieldSvg } from '../FieldSvg';
import { RoutePath, type RoutePathProps } from '../RoutePath';
import { defaultViewport, toScreen } from '../viewport';

const field = createDefaultFields()['5v5'];
const ballSpot = { x: 0, yardLine: 15 };
const viewport = defaultViewport(900, 700, field, ballSpot);
const path = [
  { x: 0, y: 10 },
  { x: 5, y: 10 },
  { x: 5, y: 15 },
];

function renderPath(props: Partial<RoutePathProps> = {}) {
  return render(
    <FieldSvg field={field} ballSpot={ballSpot} viewport={viewport}>
      <RoutePath from={{ x: 0, y: 0 }} path={path} variant="route" testId="rp" slotId="s1" {...props} />
    </FieldSvg>,
  );
}

const line = () => screen.getByTestId('rp').querySelector('[data-part="line"]') as SVGPathElement;

describe('RoutePath (§12.2)', () => {
  it('route: solid line with an arrowhead and slot hooks', () => {
    renderPath();
    const g = screen.getByTestId('rp');
    expect(g).toHaveAttribute('data-slot-id', 's1');
    expect(g.querySelector('polygon[data-part="arrowhead"]')).not.toBeNull();
    expect(line()).not.toHaveAttribute('stroke-dasharray');
    expect(Number(line().getAttribute('stroke-width'))).toBe(2);
  });

  it('T-BLK-01 block route: a T bar across the end instead of an arrowhead (D-58)', () => {
    renderPath({ block: true });
    const g = screen.getByTestId('rp');
    expect(g.querySelector('[data-part="arrowhead"]')).toBeNull();
    const bar = g.querySelector('line[data-part="block-bar"]')!;
    expect(bar).not.toBeNull();
    // The last segment runs straight up the screen, so the bar is horizontal and centred on the end point.
    const { x: ex, y: ey } = toScreen({ x: 5, y: 15 }, viewport);
    expect(Number(bar.getAttribute('y1'))).toBeCloseTo(ey, 5);
    expect(Number(bar.getAttribute('y2'))).toBeCloseTo(ey, 5);
    expect((Number(bar.getAttribute('x1')) + Number(bar.getAttribute('x2'))) / 2).toBeCloseTo(ex, 5);
    expect(Math.abs(Number(bar.getAttribute('x2')) - Number(bar.getAttribute('x1')))).toBeGreaterThan(8);
  });

  it('primary route is bolder', () => {
    const { unmount } = renderPath();
    const normal = Number(line().getAttribute('stroke-width'));
    unmount();
    renderPath({ primary: true });
    expect(Number(line().getAttribute('stroke-width'))).toBeGreaterThan(normal);
  });

  it('motion: dashed zigzag, no arrowhead', () => {
    renderPath({ variant: 'motion' });
    const g = screen.getByTestId('rp');
    expect(line()).toHaveAttribute('stroke-dasharray');
    // zigzag has many more vertices than the 4-point route polyline
    expect((line().getAttribute('d')?.match(/L/g) ?? []).length).toBeGreaterThan(10);
    expect(g.querySelector('polygon')).toBeNull();
  });

  it.each([
    ['option-man', 'M'],
    ['option-zone', 'Z'],
  ] as const)('%s shows the %s label and is dashed', (variant, text) => {
    renderPath({ variant });
    expect(screen.getByTestId('rp').querySelector('[data-part="option-label"]')).toHaveTextContent(text);
    expect(line()).toHaveAttribute('stroke-dasharray');
  });

  it('route has no option label', () => {
    renderPath();
    expect(screen.getByTestId('rp').querySelector('[data-part="option-label"]')).toBeNull();
  });

  it('man is thin and dashed without an arrow; rush is bold with an arrow', () => {
    const { unmount } = renderPath({ variant: 'man' });
    expect(Number(line().getAttribute('stroke-width'))).toBe(1);
    expect(line()).toHaveAttribute('stroke-dasharray');
    expect(screen.getByTestId('rp').querySelector('polygon')).toBeNull();
    unmount();
    renderPath({ variant: 'rush' });
    expect(Number(line().getAttribute('stroke-width'))).toBeGreaterThanOrEqual(3.5);
    expect(screen.getByTestId('rp').querySelector('polygon')).not.toBeNull();
  });

  it('smooth vertices render a Q curve; sharp ones do not', () => {
    const { unmount } = renderPath({ smooth: [false, false, false] });
    expect(line().getAttribute('d')).not.toContain('Q');
    unmount();
    renderPath({ smooth: [true, false, false] });
    expect(line().getAttribute('d')).toContain('Q');
  });

  it('segment hit paths carry data-kind and the end-point index', () => {
    renderPath();
    const segs = screen.getByTestId('rp').querySelectorAll('[data-kind="routeSegment"]');
    expect(Array.from(segs).map((s) => s.getAttribute('data-index'))).toEqual(['0', '1', '2']);
    segs.forEach((s) => {
      expect(s).toHaveAttribute('stroke', 'transparent');
      expect(s).toHaveAttribute('stroke-width', '10');
      expect(s).toHaveAttribute('pointer-events', 'stroke');
    });
  });

  it('handles appear only with showHandles; smooth = circle, sharp = square', () => {
    const { unmount } = renderPath({ smooth: [true, false, true] });
    expect(screen.getByTestId('rp').querySelectorAll('[data-kind="routePoint"]')).toHaveLength(0);
    unmount();
    renderPath({ smooth: [true, false, true], showHandles: true });
    const pts = Array.from(screen.getByTestId('rp').querySelectorAll('[data-kind="routePoint"]'));
    expect(pts.map((p) => p.getAttribute('data-index'))).toEqual(['0', '1', '2']);
    expect(pts.map((p) => p.tagName.toLowerCase())).toEqual(['circle', 'rect', 'circle']);
  });

  it('selected adds a highlight underlay', () => {
    const { unmount } = renderPath();
    expect(screen.getByTestId('rp').querySelector('[data-part="selection"]')).toBeNull();
    unmount();
    renderPath({ selected: true });
    expect(screen.getByTestId('rp').querySelector('[data-part="selection"]')).not.toBeNull();
  });

  it('renders nothing for an empty path', () => {
    renderPath({ path: [] });
    expect(screen.queryByTestId('rp')).toBeNull();
  });
});

describe('RoutePath arrowSize (wristband, D-68)', () => {
  const nums = (s: string): number[] => s.split(/[\s,]+/).map(Number);
  it('T-WB-52 a set arrowSize draws that long a head and stops the line inside it, so no stub pokes past the tip', () => {
    renderPath({ arrowSize: 6 });
    const g = screen.getByTestId('rp');
    const [tx, ty, ax, ay, bx, by] = nums(
      g.querySelector('[data-part="arrowhead"]')!.getAttribute('points')!,
    );
    const tip = { x: tx!, y: ty! };
    const base = { x: (ax! + bx!) / 2, y: (ay! + by!) / 2 };
    expect(Math.hypot(tip.x - base.x, tip.y - base.y)).toBeCloseTo(6, 1);
    const d = line().getAttribute('d')!;
    const end = nums(d.replace(/[MLQ]/g, ' ').trim()).slice(-2);
    const back = Math.hypot(tip.x - end[0]!, tip.y - end[1]!);
    expect(back).toBeGreaterThan(2);
    expect(back).toBeLessThan(6);
    // Same tip as without arrowSize.
    const want = toScreen(path[path.length - 1]!, viewport);
    expect(tip.x).toBeCloseTo(want.x, 1);
    expect(tip.y).toBeCloseTo(want.y, 1);
  });
});
