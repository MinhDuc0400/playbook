import { createPgliteDb } from '../db/pglite';
import type { Db } from '../db/client';

/** Fresh in-memory PGlite database with migrations applied. */
export function createTestDb(): Promise<Db> {
  return createPgliteDb();
}
