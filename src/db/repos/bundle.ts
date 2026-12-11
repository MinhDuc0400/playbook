/** Read helpers combining tables (FR-DAT-03, §7.2 DbSnapshot). */
import { createDefaultSettings, normalizeSettings } from '@/domain/defaults';
import type { Athlete, DbSnapshot, ID, Lineup, Matchup, Play } from '@/domain/types';
import { getActiveSpaceId } from '../activeSpace';
import { withDbErrors } from '../errors';
import { getDb } from '../schema';
import { inSpace, listInSpace } from './base';

export type MatchupBundle =
  | { status: 'ok'; matchup: Matchup; offense: Play; defense: Play }
  | { status: 'missing-matchup' }
  | {
      status: 'missing-play';
      matchup: Matchup;
      missing: ('offense' | 'defense')[];
      offense?: Play;
      defense?: Play;
    };

/**
 * Never throws for missing records; reports which side is missing (FR-DAT-03). Records outside the active
 * space count as missing.
 */
export async function loadMatchupBundle(matchupId: ID): Promise<MatchupBundle> {
  return withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    const matchup = inSpace(await db.matchups.get(matchupId), spaceId);
    if (!matchup) return { status: 'missing-matchup' };
    const [offense, defense] = (await db.plays.bulkGet([matchup.offensePlayId, matchup.defensePlayId])).map(
      (p) => inSpace(p, spaceId),
    );
    if (offense && defense) return { status: 'ok', matchup, offense, defense };
    const missing: ('offense' | 'defense')[] = [];
    if (!offense) missing.push('offense');
    if (!defense) missing.push('defense');
    const bundle: MatchupBundle = { status: 'missing-play', matchup, missing };
    if (offense) bundle.offense = offense;
    if (defense) bundle.defense = defense;
    return bundle;
  });
}

/** Settings (or defaults) + the active space's lineups and athletes keyed by id. */
export async function loadDbSnapshot(): Promise<DbSnapshot> {
  return withDbErrors(async () => {
    const db = getDb();
    const spaceId = getActiveSpaceId();
    const [settings, lineups, athletes] = await Promise.all([
      db.settings.get('app'),
      listInSpace(db.lineups, spaceId),
      listInSpace(db.athletes, spaceId),
    ]);
    const lineupsById: Record<ID, Lineup> = {};
    for (const l of lineups) lineupsById[l.id] = l;
    const athletesById: Record<ID, Athlete> = {};
    for (const a of athletes) athletesById[a.id] = a;
    return {
      settings: settings ? normalizeSettings(settings) : createDefaultSettings(),
      lineups: lineupsById,
      athletes: athletesById,
    };
  });
}
