import { describe, expect, it } from 'vitest';
import type { Play } from '@/domain/types';
import { WB_LABEL_COLORS, WB_PALETTE, wristbandColors } from '../colors';

const play = (labels: string[]): Play => ({
  id: labels.join(''),
  schemaVersion: 3,
  name: 'p',
  side: 'offense',
  format: '5v5',
  formation: 'f',
  strength: 'right',
  players: labels.map((label, i) => ({
    id: `s${i}`,
    role: 'WR',
    label,
    start: { x: i, y: -1 },
    actions: [],
  })),
  tags: [],
  createdAt: 0,
  updatedAt: 0,
});

/** WCAG relative luminance of #rrggbb. */
function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('wristband colours (FR-IO-09, D-59)', () => {
  it('T-WB-33 each known letter keeps its own colour on every play', () => {
    const colors = wristbandColors([play(['Q', 'C', 'X', 'Y', 'Z']), play(['Q', 'C', 'H', 'Y', 'Z'])]);
    expect(colors.get('X')).toBe(WB_LABEL_COLORS.X);
    expect(colors.get('Y')).toBe(WB_LABEL_COLORS.Y);
    expect(colors.get('Z')).toBe(WB_LABEL_COLORS.Z);
    expect(colors.get('C')).toBe(WB_LABEL_COLORS.C);
    expect(colors.get('H')).toBe(WB_LABEL_COLORS.H);
    expect(colors.get('Q')).toBe(WB_LABEL_COLORS.Q);
  });

  it('T-WB-34 a 7v7 sheet and unknown letters still get all-different colours', () => {
    const colors = wristbandColors([play(['Q', 'C', 'X', 'H', 'Z', 'Y', 'F']), play(['Q', 'C', 'A1', 'B2'])]);
    const used = [...colors.values()];
    expect(new Set(used).size).toBe(used.length);
    expect(colors.get('A1')).toBeDefined();
    expect(colors.get('B2')).toBeDefined();
  });

  it('T-WB-35 every colour reads on white paper (contrast ≥ 3:1) and none repeats', () => {
    expect(new Set(WB_PALETTE).size).toBe(WB_PALETTE.length);
    for (const c of WB_PALETTE) expect(1.05 / (luminance(c) + 0.05)).toBeGreaterThanOrEqual(3);
  });
});
