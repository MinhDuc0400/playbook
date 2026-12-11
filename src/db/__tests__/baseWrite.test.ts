/** Shared write helpers never reach into another space (FR-SYNC-02). */
import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import type { Stored } from '@/domain/spaces';
import { setActiveSpaceId } from '../activeSpace';
import { listOutbox } from '../outbox';
import { playsRepo } from '../repos';
import { CrossSpaceIdError, putRecords } from '../repos/base';
import { getDb, resetDb } from '../schema';
import { makePlay } from './fixtures';

const TEAM = 'team-1';
const OTHER = 'team-2';

function stored<T extends object>(rec: T, spaceId: string, extra: Partial<Stored<T>> = {}): Stored<T> {
  return { ...rec, spaceId, ...extra } as Stored<T>;
}

beforeEach(async () => {
  localStorage.removeItem('flagbook.space');
  setActiveSpaceId(LOCAL_SPACE_ID);
  await resetDb();
});

describe('T-SYNC-40 baseVersion comes from the same-space previous row only', () => {
  it('a same-space row lends its version; a row of another space never does', async () => {
    const db = getDb();
    await db.plays.put(stored(makePlay('mine'), TEAM, { version: 7 }));
    await db.plays.put(stored(makePlay('theirs'), OTHER, { version: 9 }));
    await expect(
      db.transaction('rw', db.plays, db.outbox, (tx) =>
        putRecords(tx, db.plays, [makePlay('mine', { name: 'Edited' }), makePlay('theirs')], TEAM),
      ),
    ).rejects.toBeInstanceOf(CrossSpaceIdError);
    expect(await listOutbox()).toEqual([]);

    await db.transaction('rw', db.plays, db.outbox, (tx) =>
      putRecords(tx, db.plays, [makePlay('mine', { name: 'Edited' })], TEAM),
    );
    expect((await listOutbox()).map((r) => [r.recordId, r.baseVersion])).toEqual([['mine', 7]]);
  });
});

describe('T-SYNC-41 a put never overwrites a record of another space', () => {
  it('throws CrossSpaceIdError and leaves the other space row as it was', async () => {
    const db = getDb();
    const theirs = stored(makePlay('p', { name: 'team' }), TEAM, { version: 2, createdBy: 'u2' });
    await db.plays.put(theirs);
    await expect(playsRepo.put(makePlay('p', { name: 'local' }))).rejects.toBeInstanceOf(CrossSpaceIdError);
    await expect(playsRepo.bulkPut([makePlay('ok'), makePlay('p')])).rejects.toBeInstanceOf(
      CrossSpaceIdError,
    );
    expect(await db.plays.get('p')).toEqual(theirs);
    expect(await db.plays.get('ok')).toBeUndefined();

    setActiveSpaceId(OTHER);
    await expect(playsRepo.put(makePlay('p'))).rejects.toBeInstanceOf(CrossSpaceIdError);
    expect(await db.plays.get('p')).toEqual(theirs);
    expect(await listOutbox()).toEqual([]);
  });
});
