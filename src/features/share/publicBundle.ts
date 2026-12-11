/**
 * What the public viewer feeds the engine (FR-SHR-02, FR-SHR-04): the app's default presets, tuning and route
 * priors with the share's field settings, no lineups and no athletes, so every slot runs the default preset.
 */
import { createDefaultSettings } from '@/domain/defaults';
import type { DbSnapshot, InstallItem, Matchup, Play } from '@/domain/types';
import { sortedItems } from '@/features/install/items';
import type { PublicShareData } from '@/sync/apiClient';

/** Default settings with `fields` / `defaultFormat` from the share; no lineups, no athletes. */
export function publicSnapshot(share: PublicShareData): DbSnapshot {
  const settings = createDefaultSettings();
  return {
    settings: { ...settings, fields: share.field.fields, defaultFormat: share.field.defaultFormat },
    lineups: {},
    athletes: {},
  };
}

/** One present-mode slide: the install item (order, coach note), its matchup and both plays. */
export interface PublicSlide {
  item: InstallItem;
  matchup: Matchup;
  offense: Play;
  defense: Play;
}

/** The matchup without lineup ids and with no stat overrides. */
function withoutStats(m: Matchup): Matchup {
  const { offenseLineupId: _o, defenseLineupId: _d, ...rest } = m;
  return { ...rest, overrides: [] };
}

/**
 * One slide per install item, in item order. Items whose matchup or either play is missing are skipped (the
 * server already drops them). A plays share, or a deleted install, has none.
 */
export function publicMatchups(share: PublicShareData): PublicSlide[] {
  if (share.kind !== 'install' || !share.install) return [];
  const matchups = new Map(share.matchups.map((m) => [m.id, m]));
  const plays = new Map(share.plays.map((p) => [p.id, p]));
  const out: PublicSlide[] = [];
  for (const item of sortedItems(share.install)) {
    const m = matchups.get(item.matchupId);
    const offense = m && plays.get(m.offensePlayId);
    const defense = m && plays.get(m.defensePlayId);
    if (!m || !offense || !defense) continue;
    out.push({ item, matchup: withoutStats(m), offense, defense });
  }
  return out;
}
