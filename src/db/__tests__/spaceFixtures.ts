/** Space fixtures for feature tests (they cannot reach the schema, NFR-ARC-04). */
import type { SpaceInfo } from '@/api/contract';
import type { Play } from '@/domain/types';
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
