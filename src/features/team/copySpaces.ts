/**
 * Spaces the copy actions need (FR-TEAM-05, FR-TEAM-06): the active space, the personal space and the teams of
 * the signed-in session. Signed out (or the `local` space) `active` is undefined, so no copy action shows.
 */
import { useMemo } from 'react';
import type { SpaceInfo } from '@/api/contract';
import { useActiveSpaceId } from '@/db/activeSpace';
import { useSpaces } from '@/db/hooks';
import type { RecordRef } from '@/domain/copy';
import type { ID } from '@/domain/types';

export interface CopySpaces {
  /** Row of the active space; undefined for `local`, while loading, or when signed out. */
  active: SpaceInfo | undefined;
  personal: SpaceInfo | undefined;
  teams: SpaceInfo[];
  /** The session's spaces are still being read. */
  loading: boolean;
}

export function useCopySpaces(): CopySpaces {
  const activeId = useActiveSpaceId();
  const spaces = useSpaces();
  return useMemo(() => {
    const list = spaces ?? [];
    return {
      active: list.find((s) => s.id === activeId),
      personal: list.find((s) => s.kind === 'personal'),
      teams: list.filter((s) => s.kind === 'team'),
      loading: spaces === undefined,
    };
  }, [spaces, activeId]);
}

/** Route that opens a copied record: editor, matchup page or install detail. */
export function pathOf(kind: RecordRef['kind'], id: ID): string {
  const base = kind === 'play' ? '/play' : kind === 'matchup' ? '/matchup' : '/install';
  return `${base}/${encodeURIComponent(id)}`;
}
