/** Freestyle draft persistence in localStorage (FR-FS-09, D-27). Every access is guarded. */
import { areaMatchToRules } from '@/domain/areaMatchToRules';
import { liveLaneZones } from '@/domain/areaRules';
import type { BoardSources, PlaySource } from '@/domain/playContent';
import type { BallSpot, Play, Side } from '@/domain/types';
import { PlaySchema } from '@/lib/io/schemas';

/** D-48: drafts saved before area rules carry `areaMatch`; D-51: frozen lane rectangles. Convert before validating. */
function converted(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as Play).players)) return raw;
  return liveLaneZones(areaMatchToRules(raw as Play));
}

export const DRAFT_KEY = 'flagbook.freestyle.v1';

export interface Draft {
  v: 1;
  offense: Play;
  defense: Play;
  activeSide: Side;
  /** D-81: which saved play each side came from. Absent in drafts saved before sources existed. */
  sources?: BoardSources;
}

function validSource(raw: unknown): PlaySource | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const b = r.baseline as Record<string, unknown> | null | undefined;
  if (typeof r.playId !== 'string' || typeof r.name !== 'string' || typeof r.spaceId !== 'string')
    return null;
  if (typeof b !== 'object' || b === null || !Array.isArray(b.players)) return null;
  return raw as PlaySource;
}

function validSources(raw: unknown): BoardSources {
  const out: BoardSources = {};
  if (typeof raw !== 'object' || raw === null) return out;
  const r = raw as Record<string, unknown>;
  for (const side of ['offense', 'defense'] as const) {
    const src = validSource(r[side]);
    if (src) out[side] = src;
  }
  return out;
}

/** Stored draft, or null when absent, unreadable or invalid in any way. */
export function loadDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    const d = data as Record<string, unknown>;
    if (d.v !== 1) return null;
    if (d.activeSide !== 'offense' && d.activeSide !== 'defense') return null;
    const offense = PlaySchema.safeParse(converted(d.offense));
    const defense = PlaySchema.safeParse(converted(d.defense));
    if (!offense.success || !defense.success) return null;
    if (offense.data.side !== 'offense' || defense.data.side !== 'defense') return null;
    return {
      v: 1,
      offense: offense.data,
      defense: defense.data,
      activeSide: d.activeSide,
      sources: validSources(d.sources),
    };
  } catch {
    return null;
  }
}

/** Best-effort write; returns false when storage is unavailable or full. */
export function saveDraft(draft: Draft): boolean {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // storage unavailable: nothing to clear
  }
}

/** Freestyle ball spot (LOS position), kept apart from the board draft so "Mới" keeps it. */
export const BALL_KEY = 'flagbook.freestyle.ball.v1';

export function loadBallSpot(): BallSpot | null {
  try {
    const raw = localStorage.getItem(BALL_KEY);
    if (raw === null) return null;
    const d = JSON.parse(raw) as Record<string, unknown> | null;
    if (!d || typeof d.x !== 'number' || typeof d.yardLine !== 'number') return null;
    if (!Number.isFinite(d.x) || !Number.isFinite(d.yardLine)) return null;
    return { x: d.x, yardLine: d.yardLine };
  } catch {
    return null;
  }
}

export function saveBallSpot(ballSpot: BallSpot): void {
  try {
    localStorage.setItem(BALL_KEY, JSON.stringify(ballSpot));
  } catch {
    // storage unavailable: the LOS just won't survive a reload
  }
}
