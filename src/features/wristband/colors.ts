/**
 * Wristband colours (FR-IO-09, D-59): one colour per player letter, the same on every cell of the sheet, so a
 * player finds their route by colour alone. Saturated hues with ≥ 3:1 contrast on white paper, kept apart in hue
 * (no yellow: it vanishes in sunlight). Known letters keep a fixed colour; other letters take the next free one.
 */
import type { Play } from '@/domain/types';

export const WB_LABEL_COLORS: Readonly<Record<string, string>> = {
  X: '#D91E2B', // red
  Y: '#1F4FD6', // blue
  Z: '#0A8A3C', // green
  C: '#E36A00', // orange
  H: '#7B2CC9', // purple
  Q: '#111111', // black
  F: '#8A4B14', // brown
  W: '#E0409A', // pink
};

/** Fixed colours first, then extras for letters outside the map. */
export const WB_PALETTE: readonly string[] = [...Object.values(WB_LABEL_COLORS), '#0E8A96' /* teal */];

/** Letter → colour for every player on the sheet. Past the palette, colours repeat. */
export function wristbandColors(plays: readonly Play[]): Map<string, string> {
  const labels: string[] = [];
  for (const p of plays) for (const s of p.players) if (!labels.includes(s.label)) labels.push(s.label);
  const colors = new Map<string, string>();
  const used = new Set<string>();
  for (const l of labels) {
    const c = WB_LABEL_COLORS[l];
    if (c) {
      colors.set(l, c);
      used.add(c);
    }
  }
  const free = [...WB_PALETTE.filter((c) => !used.has(c)), ...WB_PALETTE];
  for (const l of labels) if (!colors.has(l)) colors.set(l, free.shift()!);
  return colors;
}
