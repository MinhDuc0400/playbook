/**
 * Public share view (FR-SHR-02, FR-SHR-04): the one function that decides what a share link shows. Allow-list,
 * not a strip-list: every object is built by copying named fields, never by spreading or deleting, so a field
 * added later to a record stays out of the link until it is named here. Never carries athletes, lineups, a
 * matchup's lineup ids or stat overrides, or the space's presets, tuning or route priors (no names, no stats).
 */
import type { PublicShare, ShareKind } from '@/api/contract';
import { createDefaultSettings } from '@/domain/defaults';
import type { FieldConfig, Format, Install, InstallItem, Matchup, Play, PlayerSlot } from '@/domain/types';
import type { SpaceSettingsData } from '../sync/validate';

/** Every `Play` field (src/domain/types.ts). A play holds slot labels only, never athlete ids or stats. */
export const PLAY_KEYS = [
  'id',
  'schemaVersion',
  'name',
  'side',
  'format',
  'formation',
  'strength',
  'strengthOverridden',
  'alignTo',
  'players',
  'progression',
  'readPlan',
  'tags',
  'notes',
  'createdAt',
  'updatedAt',
] as const satisfies readonly (keyof Play)[];

/** Every `PlayerSlot` field: id, role, label, geometry and defensive rules; no athlete reference. */
export const PLAYER_SLOT_KEYS = [
  'id',
  'role',
  'label',
  'start',
  'leverage',
  'actions',
  'matchRules',
] as const satisfies readonly (keyof PlayerSlot)[];

/** `Matchup` without `offenseLineupId`, `defenseLineupId` and `overrides`. */
export const MATCHUP_KEYS = [
  'id',
  'schemaVersion',
  'name',
  'offensePlayId',
  'offenseFlipped',
  'defensePlayId',
  'defenseFlip',
  'anticipation',
  'ballSpot',
  'seed',
  'noise',
  'notes',
  'createdAt',
  'updatedAt',
] as const satisfies readonly (keyof Matchup)[];

export const INSTALL_KEYS = [
  'id',
  'schemaVersion',
  'name',
  'description',
  'items',
  'createdAt',
  'updatedAt',
] as const satisfies readonly (keyof Install)[];

export const INSTALL_ITEM_KEYS = [
  'id',
  'matchupId',
  'order',
  'coachNote',
] as const satisfies readonly (keyof InstallItem)[];

export const FIELD_CONFIG_KEYS = [
  'format',
  'playersPerSide',
  'width',
  'length',
  'endZoneDepth',
  'lineToGain',
  'noRunZones',
  'rushLine',
  'maxRushers',
  'rusherGoesOnSnap',
  'qbCanCrossLOS',
  'centerEligible',
  'passClock',
  'catchBeyondLOS',
  'contact',
] as const satisfies readonly (keyof FieldConfig)[];

const FORMATS = ['5v5', '7v7', 'custom'] as const satisfies readonly Format[];

/** The share row fields the view needs. */
export interface ShareForView {
  title: string;
  kind: ShareKind;
  recordIds: readonly string[];
}

/** Live records of the share's space, as loaded; extra records are ignored. */
export interface ShareRecords {
  plays: readonly Play[];
  matchups: readonly Matchup[];
  install: Install | null;
  settings: SpaceSettingsData | null;
}

/** New object holding only `keys` of `src` that are set. */
function pick<T extends object, K extends keyof T>(src: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const k of keys) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  return out;
}

type PublicPlay = Pick<Play, (typeof PLAY_KEYS)[number]>;
type PublicMatchup = Pick<Matchup, (typeof MATCHUP_KEYS)[number]>;

function publicPlay(play: Play): PublicPlay {
  const out = pick(play, PLAY_KEYS);
  out.players = play.players.map((slot) => pick(slot, PLAYER_SLOT_KEYS));
  return out;
}

function publicMatchup(m: Matchup): PublicMatchup {
  const out = pick(m, MATCHUP_KEYS);
  out.ballSpot = { x: m.ballSpot.x, yardLine: m.ballSpot.yardLine };
  return out;
}

function publicField(settings: SpaceSettingsData | null): PublicShare['field'] {
  const defaults = createDefaultSettings();
  const stored = settings?.fields;
  const fields = {} as Record<Format, FieldConfig>;
  for (const f of FORMATS) fields[f] = pick(stored?.[f] ?? defaults.fields[f], FIELD_CONFIG_KEYS);
  return { fields, defaultFormat: settings?.defaultFormat ?? defaults.defaultFormat };
}

export function toPublicShare(share: ShareForView, recs: ShareRecords): PublicShare {
  const playById = new Map(recs.plays.map((p) => [p.id, p]));
  const field = publicField(recs.settings);

  if (share.kind === 'plays') {
    const plays: PublicPlay[] = [];
    for (const id of new Set(share.recordIds)) {
      const p = playById.get(id);
      if (p) plays.push(publicPlay(p));
    }
    return { title: share.title, kind: 'plays', plays, matchups: [], install: null, field };
  }

  const install = recs.install;
  if (!install) return { title: share.title, kind: 'install', plays: [], matchups: [], install: null, field };

  const matchupById = new Map(recs.matchups.map((m) => [m.id, m]));
  // an item stays only when its matchup and both of its plays are live: the viewer needs all three to play it
  const playable = (matchupId: string): boolean => {
    const m = matchupById.get(matchupId);
    return !!m && playById.has(m.offensePlayId) && playById.has(m.defensePlayId);
  };
  const items = install.items.filter((item) => playable(item.matchupId));

  const matchups: PublicMatchup[] = [];
  const plays: PublicPlay[] = [];
  const seenMatchups = new Set<string>();
  const seenPlays = new Set<string>();
  for (const item of [...items].sort((a, b) => a.order - b.order)) {
    if (seenMatchups.has(item.matchupId)) continue;
    seenMatchups.add(item.matchupId);
    const m = matchupById.get(item.matchupId);
    if (!m) continue;
    matchups.push(publicMatchup(m));
    for (const playId of [m.offensePlayId, m.defensePlayId]) {
      const p = playById.get(playId);
      if (!p || seenPlays.has(playId)) continue;
      seenPlays.add(playId);
      plays.push(publicPlay(p));
    }
  }

  const outInstall = pick(install, INSTALL_KEYS);
  outInstall.items = items.map((item) => pick(item, INSTALL_ITEM_KEYS));
  return { title: share.title, kind: 'install', plays, matchups, install: outInstall, field };
}
