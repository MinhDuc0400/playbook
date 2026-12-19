/**
 * The part of a Play that a board edit changes (D-81): used to tell whether a Freestyle side still equals
 * the saved play it was loaded from. Pure TS.
 */
import type { SpaceId } from './spaces';
import type { ID, Play, Side } from './types';

export type PlayContent = Pick<
  Play,
  'players' | 'formation' | 'strength' | 'strengthOverridden' | 'progression' | 'readPlan' | 'alignTo'
>;

/** Which saved play a board side came from, and what it looked like at load / last save. */
export interface PlaySource {
  playId: ID;
  name: string;
  spaceId: SpaceId;
  baseline: PlayContent;
}

export type BoardSources = Partial<Record<Side, PlaySource>>;

/** Deep copy of the content fields; keys that are undefined are omitted. */
export function playContent(play: Play): PlayContent {
  const { players, formation, strength, strengthOverridden, progression, readPlan, alignTo } = play;
  // JSON round-trip: Play is JSON-like data, and it drops undefined keys at every depth.
  return JSON.parse(
    JSON.stringify({ players, formation, strength, strengthOverridden, progression, readPlan, alignTo }),
  ) as PlayContent;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const rb = b as Record<string, unknown>;
  return ka.every((k) => k in rb && deepEqual((a as Record<string, unknown>)[k], rb[k]));
}

/** True when `play`'s content differs from `baseline`. Ignores id, name, tags, notes, timestamps, meta. */
export function boardDiffers(baseline: PlayContent, play: Play): boolean {
  return !deepEqual(baseline, playContent(play));
}
