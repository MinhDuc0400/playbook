/** Space fixtures for feature tests (they cannot reach the schema, NFR-ARC-04). */
import type { SessionUser, SpaceInfo } from '@/api/contract';
import type { RecordMeta } from '@/domain/spaces';
import type { Install, Matchup, Play } from '@/domain/types';
import { vi } from 'vitest';
import { getDb, resetDb } from '../schema';

/** Fresh empty DB holding these `spaces` rows. */
export async function freshDbWithSpaces(spaces: SpaceInfo[]): Promise<void> {
  const db = await resetDb();
  await db.spaces.bulkPut(spaces);
}

/** Fresh empty DB. */
export async function freshDb(): Promise<void> {
  await resetDb();
}

/** The raw `spaces` row (not filtered by the session), or undefined. */
export async function getSpaceRow(id: string): Promise<SpaceInfo | undefined> {
  return getDb().spaces.get(id);
}

/** The raw stored play row in whatever space it sits, or undefined. */
export async function getPlayRow(id: string): Promise<(Play & { spaceId?: string }) | undefined> {
  return getDb().plays.get(id);
}

/** The signed-in session snapshot (what refreshSession saves) and its `spaces` rows, without a server. */
export async function setSessionSnapshot(user: SessionUser, spaces: SpaceInfo[]): Promise<void> {
  const db = getDb();
  await db.syncMeta.put({ key: 'session', value: { user, spaces } });
  await db.spaces.bulkPut(spaces);
}

type Meta = Pick<RecordMeta, 'spaceId'> & Partial<RecordMeta>;

/** Raw rows as a pull would leave them (space, createdBy, version), with no outbox entry. */
export async function putStored(rows: {
  plays?: (Play & Meta)[];
  matchups?: (Matchup & Meta)[];
  installs?: (Install & Meta)[];
}): Promise<void> {
  const db = getDb();
  if (rows.plays) await db.plays.bulkPut(rows.plays);
  if (rows.matchups) await db.matchups.bulkPut(rows.matchups);
  if (rows.installs) await db.installs.bulkPut(rows.installs);
}

/** Number of queued outbox rows (all spaces). */
export async function outboxCount(): Promise<number> {
  return getDb().outbox.count();
}

/**
 * Counts full reads of the `spaces` table, which only `listSessionSpaces` (the `useSpaces` query) does in the UI.
 * Call after freshDb (it spies on the current DB instance). Returns the counter and a reset.
 */
export function countSessionSpacesReads(): { count: () => number; reset: () => void } {
  const spy = vi.spyOn(getDb().spaces, 'toArray');
  return { count: () => spy.mock.calls.length, reset: () => spy.mockClear() };
}
