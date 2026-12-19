/** Freestyle board sources (D-81): turn a saved play into a board side and remember where it came from. */
import { nanoid } from 'nanoid';
import { getActiveSpaceId } from '@/db/activeSpace';
import { playContent, type PlaySource } from '@/domain/playContent';
import { stripMeta, type Stored } from '@/domain/spaces';
import type { Play } from '@/domain/types';

/** A copy of a saved play for the board: no sync meta, a fresh id, `updatedAt` = now. */
export function toBoard(saved: Play, now: number, idGen: () => string = nanoid): Play {
  const plain = stripMeta(saved as Stored<Play>);
  return { ...structuredClone(plain), id: idGen(), updatedAt: now };
}

export function sourceOf(saved: Stored<Play>): PlaySource {
  return {
    playId: saved.id,
    name: saved.name,
    spaceId: saved.spaceId ?? getActiveSpaceId(),
    baseline: playContent(saved),
  };
}
