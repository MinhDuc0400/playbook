/** Space fixtures for feature tests (they cannot reach the schema, NFR-ARC-04). */
import type { SpaceInfo } from '@/api/contract';
import { resetDb } from '../schema';

/** Fresh empty DB holding these `spaces` rows. */
export async function freshDbWithSpaces(spaces: SpaceInfo[]): Promise<void> {
  const db = await resetDb();
  await db.spaces.bulkPut(spaces);
}
