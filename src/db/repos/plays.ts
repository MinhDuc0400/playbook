import { nanoid } from 'nanoid';
import { stripMeta } from '@/domain/spaces';
import type { ID, Play, Side } from '@/domain/types';
import { getActiveSpaceId } from '../activeSpace';
import { withDbErrors } from '../errors';
import { getDb } from '../schema';
import { createRepo, inSpace, putRecord, type Repo } from './base';

export interface PlaysRepo extends Repo<Play> {
  listBySide(side: Side): Promise<Play[]>;
  /** multiEntry index query on tags. */
  listByTag(tag: string): Promise<Play[]>;
  /** Distinct tags across all plays, sorted. */
  allTags(): Promise<string[]>;
  /** Copy with new id, name + " (bản sao)", fresh createdAt/updatedAt; slot ids kept. Saved. */
  duplicate(id: ID): Promise<Play>;
}

export const playsRepo: PlaysRepo = {
  ...createRepo<Play>(() => getDb().plays),
  listBySide: (side) =>
    withDbErrors(() => {
      const spaceId = getActiveSpaceId();
      return getDb()
        .plays.where('spaceId')
        .equals(spaceId)
        .and((p) => p.side === side)
        .toArray();
    }),
  listByTag: (tag) =>
    withDbErrors(() => {
      const spaceId = getActiveSpaceId();
      return getDb()
        .plays.where('tags')
        .equals(tag)
        .and((p) => p.spaceId === spaceId)
        .distinct()
        .toArray();
    }),
  allTags: () =>
    withDbErrors(async () => {
      const tags = new Set<string>();
      await getDb()
        .plays.where('spaceId')
        .equals(getActiveSpaceId())
        .each((p) => p.tags.forEach((t) => tags.add(t)));
      return [...tags].sort();
    }),
  duplicate: (id) =>
    withDbErrors(async () => {
      const db = getDb();
      const spaceId = getActiveSpaceId();
      return db.transaction('rw', db.plays, db.outbox, async (tx) => {
        const src = inSpace(await db.plays.get(id), spaceId);
        if (!src) throw new Error(`play not found: ${id}`);
        const now = Date.now();
        const copy: Play = {
          ...structuredClone(stripMeta(src)),
          id: nanoid(),
          name: `${src.name} (bản sao)`,
          createdAt: now,
          updatedAt: now,
        };
        return putRecord(tx, db.plays, copy, spaceId);
      });
    }),
};
