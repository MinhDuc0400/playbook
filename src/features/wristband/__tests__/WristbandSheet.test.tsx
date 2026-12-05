import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import type { Action, Play, PlayerSlot } from '@/domain/types';
import { CSS_PX_PER_MM, DEFAULT_LAYOUT } from '../layout';
import { WristbandSheet } from '../WristbandSheet';

const fields = createDefaultFields();
const slot = (id: string, x: number, actions: Action[] = []): PlayerSlot => ({
  id,
  role: 'WR',
  label: id.toUpperCase(),
  start: { x, y: -1 },
  actions,
});
const play = (id: string, name: string, players: PlayerSlot[] = [slot('x', -3)]): Play => ({
  id,
  schemaVersion: 3,
  name,
  side: 'offense',
  format: '5v5',
  formation: 'f',
  strength: 'right',
  players,
  tags: [],
  createdAt: 0,
  updatedAt: 0,
});

describe('WristbandSheet (FR-IO-09)', () => {
  it('T-WB-11 numbers continue across pages', () => {
    const plays = Array.from({ length: 7 }, (_, i) => play(`p${i}`, `Play ${i}`));
    render(<WristbandSheet plays={plays} layout={DEFAULT_LAYOUT} fields={fields} />);
    const pages = screen.getAllByTestId('wb-page');
    expect(pages).toHaveLength(2);
    expect(within(pages[0]!).getAllByTestId('wb-cell')).toHaveLength(6);
    expect(screen.getAllByTestId('wb-number').map((n) => n.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ]);
    expect(pages[0]!.style.width).toBe('148mm');
    expect(pages[0]!.style.height).toBe('105mm');
  });

  it('T-WB-12 a Vietnamese name keeps its diacritics', () => {
    render(<WristbandSheet plays={[play('a', 'Chéo sâu')]} layout={DEFAULT_LAYOUT} fields={fields} />);
    expect(screen.getByTestId('wb-name')).toHaveTextContent('Chéo sâu');
  });

  it('T-WB-13 names hidden when showName is off; cut lines follow the toggle', () => {
    const { rerender } = render(
      <WristbandSheet
        plays={[play('a', 'A')]}
        layout={{ ...DEFAULT_LAYOUT, showName: false }}
        fields={fields}
      />,
    );
    expect(screen.queryByTestId('wb-name')).toBeNull();
    expect(screen.getAllByTestId('wb-cut-line').length).toBeGreaterThan(0);
    rerender(
      <WristbandSheet
        plays={[play('a', 'A')]}
        layout={{ ...DEFAULT_LAYOUT, cutLines: false }}
        fields={fields}
      />,
    );
    expect(screen.queryByTestId('wb-cut-line')).toBeNull();
  });

  it('T-WB-14 motion and option routes are drawn, with M / Z labels', () => {
    const p = play('a', 'A', [
      slot('x', -3, [
        { type: 'motion', path: [{ x: 1, y: -1 }], duration: 1 },
        {
          type: 'option',
          stem: [{ x: 1, y: 4 }],
          vsMan: [{ x: 4, y: 6 }],
          vsZone: [{ x: -2, y: 7 }],
          decideAtStemEnd: true,
        },
      ]),
    ]);
    render(<WristbandSheet plays={[p]} layout={DEFAULT_LAYOUT} fields={fields} />);
    expect(screen.getByTestId('wb-motion-X')).toBeInTheDocument();
    expect(screen.getByTestId('wb-option-stem-X')).toBeInTheDocument();
    expect(screen.getByText('M')).toBeInTheDocument();
    expect(screen.getByText('Z')).toBeInTheDocument();
  });

  it('T-WB-30 option labels stay inside the cell when a branch ends on the sideline', () => {
    // 5v5 sidelines at x = ±15; the vsMan branch ends on the right sideline, the play is width-bound.
    const p = play('a', 'A', [
      slot('l', -10),
      slot('x', 12, [
        {
          type: 'option',
          stem: [{ x: 12, y: 4 }],
          vsMan: [{ x: 15, y: 6 }],
          vsZone: [{ x: 9, y: 7 }],
          decideAtStemEnd: true,
        },
      ]),
    ]);
    render(<WristbandSheet plays={[p]} layout={DEFAULT_LAYOUT} fields={fields} />);
    const svg = screen.getByTestId('wb-cell').querySelector('svg')!;
    const [, , vbW, vbH] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    // 13 px bold glyph, centred on (x, y): about 5 px either side horizontally, 7 px vertically.
    for (const label of ['M', 'Z']) {
      const t = screen.getByText(label);
      const x = Number(t.getAttribute('x'));
      const y = Number(t.getAttribute('y'));
      expect(x - 5).toBeGreaterThanOrEqual(0);
      expect(x + 5).toBeLessThanOrEqual(vbW);
      expect(y - 7).toBeGreaterThanOrEqual(0);
      expect(y + 7).toBeLessThanOrEqual(vbH);
    }
  });

  it('T-WB-15 a line every 5 yd from LOS − 5 to LOS + 10, the LOS on its own', () => {
    const p = play('a', 'A', [
      slot('x', -3, [{ type: 'route', path: [{ x: -3, y: 9.2 }], endBehavior: 'stop' }]),
    ]);
    render(<WristbandSheet plays={[p]} layout={DEFAULT_LAYOUT} fields={fields} />);
    // Crop y ∈ [−6, 10]: lines at −5, 5, 10 and the LOS.
    expect(screen.getAllByTestId('wb-yard-line')).toHaveLength(3);
    expect(screen.getAllByTestId('wb-los')).toHaveLength(1);
  });

  it('pages always render light, with no dark: classes inside', () => {
    document.documentElement.classList.add('dark');
    const { container } = render(
      <WristbandSheet plays={[play('a', 'A')]} layout={DEFAULT_LAYOUT} fields={fields} />,
    );
    document.documentElement.classList.remove('dark');
    const classes = [...container.querySelectorAll('[class]')].map((e) => e.getAttribute('class') ?? '');
    expect(classes.filter((c) => c.includes('dark:'))).toEqual([]);
    expect(screen.getByTestId('wb-page').style.background).toMatch(/#fff|white|rgb\(255, 255, 255\)/);
  });

  it('T-WB-29 big cells scale the number and the drawing up (A1 3×2)', () => {
    render(
      <WristbandSheet
        plays={[play('a', 'A')]}
        layout={{ ...DEFAULT_LAYOUT, paper: 'a1', orientation: 'portrait' }}
        fields={fields}
      />,
    );
    const size = parseFloat(screen.getByTestId('wb-number').style.fontSize);
    expect(size).toBeGreaterThan(6 * 3);
    const svg = screen.getByTestId('wb-cell').querySelector('svg')!;
    const vbW = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
    expect(Number(svg.getAttribute('width')) / vbW).toBeGreaterThan(3);
  });
});

describe('WristbandSheet colours (FR-IO-09, D-59)', () => {
  it('T-WB-36 a player’s route, motion, option and token share the player’s colour', () => {
    const p = play('a', 'A', [
      slot('x', -3, [
        { type: 'motion', path: [{ x: 1, y: -1 }], duration: 1 },
        { type: 'route', path: [{ x: 1, y: 6 }], endBehavior: 'stop' },
      ]),
      slot('y', 5, [
        {
          type: 'option',
          stem: [{ x: 5, y: 4 }],
          vsMan: [{ x: 8, y: 6 }],
          vsZone: [{ x: 2, y: 7 }],
          decideAtStemEnd: true,
        },
      ]),
    ]);
    render(<WristbandSheet plays={[p]} layout={DEFAULT_LAYOUT} fields={fields} />);
    const color = (el: Element | null): string | undefined => (el as SVGElement | null)?.style.color;
    const red = 'rgb(217, 30, 43)';
    expect(color(screen.getByTestId('wb-route-X'))).toBe(red);
    expect(color(screen.getByTestId('wb-motion-X'))).toBe(red);
    expect(screen.getByTestId('token-X').querySelector('[data-part="body"]')!.getAttribute('fill')).toBe(
      '#D91E2B',
    );
    const blue = 'rgb(31, 79, 214)';
    expect(color(screen.getByTestId('wb-option-stem-Y'))).toBe(blue);
    expect(color(screen.getByText('M').closest('g'))).toBe(blue);
    expect(color(screen.getByText('Z').closest('g'))).toBe(blue);
  });

  it('T-WB-40 the diagram fills the cell and is drawn over the number and name', () => {
    render(<WristbandSheet plays={[play('a', 'A')]} layout={DEFAULT_LAYOUT} fields={fields} />);
    const cell = screen.getByTestId('wb-cell');
    const header = screen.getByTestId('wb-number').parentElement!;
    expect(header.style.position).toBe('absolute');
    // The drawing is painted over the header, not under it.
    const drawing = cell.querySelector('svg')!.parentElement!;
    expect(Number(drawing.style.zIndex)).toBeGreaterThan(Number(header.style.zIndex));
    expect(drawing.style.position).toBe('relative');
    expect(cell.querySelector('svg > rect[fill="#fff"]')).toBeNull();
    const svg = cell.querySelector('svg')!;
    // DEFAULT_LAYOUT cell height minus 1 mm padding top and bottom, in CSS px.
    const cellHmm = parseFloat(cell.style.height);
    expect(Number(svg.getAttribute('height'))).toBeCloseTo((cellHmm - 2) * CSS_PX_PER_MM, 3);
  });

  it('T-WB-42 a route past LOS + 10 is squeezed, keeps its arrow, shows its break depth; a go shows none', () => {
    const p = play('a', 'A', [
      slot('x', -3, [
        {
          type: 'route',
          path: [
            { x: -3, y: 12 },
            { x: 3, y: 18 },
          ],
          endBehavior: 'continue',
        },
      ]),
      // A go to 15: squeezed, straight, so no number.
      slot('y', 4, [{ type: 'route', path: [{ x: 4, y: 15 }], endBehavior: 'continue' }]),
    ]);
    render(<WristbandSheet plays={[p]} layout={DEFAULT_LAYOUT} fields={fields} />);
    const depth = screen.getByTestId('wb-depth-X');
    // The run's depth: X starts at y = −1, breaks at 12.
    expect(depth).toHaveTextContent('13');
    expect(depth.getAttribute('fill')).toBe('#D91E2B');
    expect(screen.queryByTestId('wb-depth-Y')).toBeNull();
    // Every point of the route stays at or below the 10-yd line (screen y ≥ that line's y).
    const top = Math.min(...screen.getAllByTestId('wb-yard-line').map((l) => Number(l.getAttribute('y1'))));
    const route = screen.getByTestId('wb-route-X');
    const ys = [
      ...route
        .querySelector('[data-part="line"]')!
        .getAttribute('d')!
        .matchAll(/-?[\d.]+ (-?[\d.]+)/g),
    ].map((m) => Number(m[1]));
    for (const y of ys) expect(y).toBeGreaterThanOrEqual(top - 0.01);
    expect(route.querySelector('[data-part="arrowhead"]')).not.toBeNull();
  });

  it('T-WB-46 every cell is laid out the same: same scale, same LOS, same ball spot', () => {
    const bunch = play('a', 'Bunch', [slot('y', 2), slot('z', 4), slot('h', 3)]);
    const wide = play('b', 'Wide', [
      slot('x', -12),
      slot('z', 12, [
        {
          type: 'option',
          stem: [{ x: 12, y: 4 }],
          vsMan: [{ x: 14, y: 6 }],
          vsZone: [{ x: 9, y: 7 }],
          decideAtStemEnd: true,
        },
      ]),
    ]);
    render(<WristbandSheet plays={[bunch, wide]} layout={DEFAULT_LAYOUT} fields={fields} />);
    const los = screen.getAllByTestId('wb-los');
    const geo = (l: Element): string[] => ['x1', 'x2', 'y1'].map((a) => l.getAttribute(a)!);
    expect(geo(los[0]!)).toEqual(geo(los[1]!));
    const yards = (i: number): string[] =>
      Array.from(screen.getAllByTestId('wb-cell')[i]!.querySelectorAll('[data-testid="wb-yard-line"]')).map(
        (l) => l.getAttribute('y1')!,
      );
    expect(yards(0)).toEqual(yards(1));
  });

  it('T-WB-48 the drawing sits on the bottom of the cell; spare height goes to the top, under the name', () => {
    render(
      <WristbandSheet
        plays={[play('a', 'A', [slot('x', -12), slot('z', 12)])]}
        layout={DEFAULT_LAYOUT}
        fields={fields}
      />,
    );
    const svg = screen.getByTestId('wb-cell').querySelector('svg')!;
    const vbH = Number(svg.getAttribute('viewBox')!.split(' ')[3]);
    const los = Number(screen.getByTestId('wb-los').getAttribute('y1'));
    const back = Math.max(...screen.getAllByTestId('wb-yard-line').map((l) => Number(l.getAttribute('y1'))));
    const perYd = (back - los) / 5;
    // Crop bottom = LOS − 6 lands 4 px (the padding) above the cell bottom.
    expect(back + perYd).toBeCloseTo(vbH - 4, 3);
  });
});
