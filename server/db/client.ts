import { Pool, neonConfig } from '@neondatabase/serverless';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';

/** Drizzle database; the same type serves Neon and PGlite (and transactions). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url));

/** Pool over WebSocket: unlike neon-http it supports transactions. */
export function createNeonPool(url: string): Pool {
  if (typeof globalThis.WebSocket !== 'undefined') {
    neonConfig.webSocketConstructor ??=
      globalThis.WebSocket as unknown as typeof neonConfig.webSocketConstructor;
  }
  return new Pool({ connectionString: url });
}

export function createNeonDb(url: string): Db {
  return drizzleNeon(createNeonPool(url), { schema }) as unknown as Db;
}

/** PGlite database with all migrations applied. In memory when `dataDir` is omitted. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const db = drizzlePglite(new PGlite(dataDir), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

/** Rows of an `execute()` result, for both drivers. */
export function rowsOf<T>(res: unknown): T[] {
  return (Array.isArray(res) ? res : (res as { rows: T[] }).rows) as T[];
}

/**
 * Next record version (FR-SYNC-05). Call it inside the writing transaction, as the last step before the write:
 * UPDATE ... RETURNING locks the single counter row until commit, so concurrent writers serialize here and
 * versions commit in increasing order (a pull cursor never passes a version that commits later). A rolled back
 * transaction gives its version back.
 */
export async function nextVersion(tx: Db): Promise<number> {
  const [row] = await tx
    .update(schema.recordVersionCounter)
    .set({ v: sql`${schema.recordVersionCounter.v} + 1` })
    .where(eq(schema.recordVersionCounter.id, 1))
    .returning({ v: schema.recordVersionCounter.v });
  if (!row) throw new Error('record_version_counter has no row');
  return Number(row.v);
}
