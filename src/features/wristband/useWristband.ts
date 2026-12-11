/**
 * Wristband picks and layout, remembered in Settings per space (`ui.wristbandBySpace`, FR-IO-09). Picks that are no longer
 * offense plays (deleted, or changed side) are left out of `playIds`.
 */
import { useCallback, useMemo } from 'react';
import { useActiveSpaceId } from '@/db/activeSpace';
import { usePlays, useSettings } from '@/db/hooks';
import { settingsRepo } from '@/db/repos';
import type { ID, WristbandLayout } from '@/domain/types';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { clampLayout, DEFAULT_LAYOUT } from './layout';

type Saved = { playIds: ID[]; layout: WristbandLayout };

export interface WristbandState {
  ready: boolean;
  playIds: ID[];
  layout: WristbandLayout;
  setPlayIds(ids: ID[]): void;
  setLayout(l: WristbandLayout): void;
}

/** Writes run one after another (across mounts), each on the latest stored value, so quick changes all stick. */
let queue: Promise<void> = Promise.resolve();

function enqueueSave(spaceId: string, patch: Partial<Saved>): void {
  queue = queue
    .then(() => settingsRepo.wristband(spaceId).update(patch))
    // The repo already reported the failure (DB error banner); keep the queue going.
    .catch(() => undefined);
}

/** Resolves once every save queued so far has finished. */
export function wristbandSaves(): Promise<void> {
  return queue;
}

export function useWristband(): WristbandState {
  const settings = useSettings();
  const plays = usePlays();
  const space = useActiveSpaceId();
  const save = useCallback((patch: Partial<Saved>): void => enqueueSave(space, patch), [space]);

  const saved =
    settings?.ui.wristbandBySpace?.[space] ?? (space === LOCAL_SPACE_ID ? settings?.ui.wristband : undefined);
  const playIds = useMemo(() => {
    const offense = new Set((plays ?? []).filter((p) => p.side === 'offense').map((p) => p.id));
    return (saved?.playIds ?? []).filter((id) => offense.has(id));
  }, [plays, saved?.playIds]);
  const layout = useMemo(() => clampLayout({ ...DEFAULT_LAYOUT, ...saved?.layout }), [saved?.layout]);

  return {
    ready: settings !== undefined && plays !== undefined,
    playIds,
    layout,
    setPlayIds: useCallback((ids: ID[]) => save({ playIds: [...ids] }), [save]),
    setLayout: useCallback((l: WristbandLayout) => save({ layout: clampLayout(l) }), [save]),
  };
}
