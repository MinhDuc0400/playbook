// PGlite (in-process Postgres) for tests, the local dev API and e2e. Never imported by the Vercel entry
// (server/http/vercel.ts): PGlite is a dev dependency and scripts/build-server.mjs refuses to bundle it.
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Db } from './client';
import { migrationsFolder } from './paths';
import * as schema from './schema';

/** PGlite database with all migrations applied. In memory when `dataDir` is omitted. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const db = drizzle(new PGlite(dataDir), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}
