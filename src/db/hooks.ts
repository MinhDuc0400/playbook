/**
 * Live-query hooks for components (dexie-react-hooks useLiveQuery over the repositories).
 * Each returns undefined while loading. Every query re-runs when the active space changes (FR-SYNC-02).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import type { Athlete, DbSnapshot, ID, Install, Lineup, Matchup, Play, Settings } from '@/domain/types';
import { useActiveSpaceId } from './activeSpace';
import { athletesRepo } from './repos/athletes';
import { loadDbSnapshot, loadMatchupBundle, type MatchupBundle } from './repos/bundle';
import { installsRepo } from './repos/installs';
import { lineupsRepo } from './repos/lineups';
import { matchupsRepo } from './repos/matchups';
import { playsRepo } from './repos/plays';
import { settingsRepo } from './repos/settings';
import type { SpaceInfo } from '@/api/contract';
import { getSpaceKind, listSessionSpaces, type SpaceKindOrLocal } from './spaces';

export function usePlays(): Play[] | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => playsRepo.list(), [space]);
}
/** null when the play does not exist. */
export function usePlay(id: ID | undefined): Play | null | undefined {
  const space = useActiveSpaceId();
  const found = useLiveQuery(
    async () => (id === undefined ? null : ((await playsRepo.get(id)) ?? null)),
    [id, space],
  );
  return id === undefined ? null : found;
}
export function useAllTags(): string[] | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => playsRepo.allTags(), [space]);
}
export function useMatchups(): Matchup[] | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => matchupsRepo.list(), [space]);
}
export function useMatchupBundle(id: ID | undefined): MatchupBundle | undefined {
  const space = useActiveSpaceId();
  const bundle = useLiveQuery(
    async () => (id === undefined ? undefined : await loadMatchupBundle(id)),
    [id, space],
  );
  return id === undefined ? undefined : bundle;
}
export function useMatchupCountByPlay(): Record<ID, number> | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => matchupsRepo.countByPlay(), [space]);
}
export function useInstalls(): Install[] | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => installsRepo.list(), [space]);
}
/** null when the install does not exist. */
export function useInstall(id: ID | undefined): Install | null | undefined {
  const space = useActiveSpaceId();
  const found = useLiveQuery(
    async () => (id === undefined ? null : ((await installsRepo.get(id)) ?? null)),
    [id, space],
  );
  return id === undefined ? null : found;
}
export function useAthletes(): Athlete[] | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => athletesRepo.list(), [space]);
}
export function useLineups(): Lineup[] | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => lineupsRepo.list(), [space]);
}
/** Stored settings or defaults. `enabled: false` reads nothing (the DB is not opened) and stays undefined. */
export function useSettings(enabled = true): Settings | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => (enabled ? settingsRepo.getOrDefault() : undefined), [space, enabled]);
}
export function useDbSnapshot(): DbSnapshot | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => loadDbSnapshot(), [space]);
}
/** Kind of the active space ('local', 'personal' or 'team'); undefined while loading. */
export function useActiveSpaceKind(): SpaceKindOrLocal | undefined {
  const space = useActiveSpaceId();
  return useLiveQuery(() => getSpaceKind(space), [space]);
}
/** Synced spaces of the current session (never another account's leftovers); undefined while loading. */
export function useSpaces(): SpaceInfo[] | undefined {
  return useLiveQuery(() => listSessionSpaces(), []);
}
