/**
 * Wristband picks and layout, remembered in Settings (`ui.wristband`, FR-IO-09). Picks that are no longer
 * offense plays (deleted, or changed side) are left out of `playIds`.
 */
import { useCallback, useMemo } from 'react';
import { usePlays, useSettings } from '@/db/hooks';
import { settingsRepo } from '@/db/repos';
import type { ID, WristbandLayout } from '@/domain/types';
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

function enqueueSave(patch: Partial<Saved>): void {
  queue = queue
    .then(async () => {
      const cur = await settingsRepo.getOrDefault();
      const prev = cur.ui.wristband ?? { playIds: [], layout: DEFAULT_LAYOUT };
      await settingsRepo.update({ ui: { ...cur.ui, wristband: { ...prev, ...patch } } });
    })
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
  const save = useCallback((patch: Partial<Saved>): void => enqueueSave(patch), []);

  const saved = settings?.ui.wristband;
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
