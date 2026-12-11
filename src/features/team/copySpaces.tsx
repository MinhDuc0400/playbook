/**
 * Spaces the copy actions need (FR-TEAM-05, FR-TEAM-06): the active space, the personal space and the teams of
 * the signed-in session. Signed out (or the `local` space) `active` is undefined, so no copy action shows.
 *
 * Read once per page: `CopySpacesProvider` runs the one live query and every copy button under it reads the
 * context, so a playbook of 200 cards holds one subscription, not 400. Providers nest for free (an inner one
 * reuses the outer value), and a button with no provider above it brings its own.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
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

const CopySpacesContext = createContext<CopySpaces | null>(null);

function OwnQuery({ children }: { children: ReactNode }): JSX.Element {
  const activeId = useActiveSpaceId();
  const spaces = useSpaces();
  const value = useMemo<CopySpaces>(() => {
    const list = spaces ?? [];
    return {
      active: list.find((s) => s.id === activeId),
      personal: list.find((s) => s.kind === 'personal'),
      teams: list.filter((s) => s.kind === 'team'),
      loading: spaces === undefined,
    };
  }, [spaces, activeId]);
  return <CopySpacesContext.Provider value={value}>{children}</CopySpacesContext.Provider>;
}

/** Reads the session's spaces once for everything below; inside another provider it adds nothing. */
export function CopySpacesProvider({ children }: { children: ReactNode }): JSX.Element {
  const outer = useContext(CopySpacesContext);
  return outer ? <>{children}</> : <OwnQuery>{children}</OwnQuery>;
}

/** The spaces from the nearest CopySpacesProvider (the copy buttons wrap themselves in one). */
export function useCopySpaces(): CopySpaces {
  const value = useContext(CopySpacesContext);
  if (!value) throw new Error('useCopySpaces needs a CopySpacesProvider');
  return value;
}

/** Route that opens a copied record: editor, matchup page or install detail. */
export function pathOf(kind: RecordRef['kind'], id: ID): string {
  const base = kind === 'play' ? '/play' : kind === 'matchup' ? '/matchup' : '/install';
  return `${base}/${encodeURIComponent(id)}`;
}
