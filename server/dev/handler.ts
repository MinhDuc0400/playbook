// Local API for the Vite dev and preview servers (server/dev/vitePlugin.ts). Never deployed:
// the Vercel function goes through server/http/vercel.ts.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAuthPort } from '../auth/port';
import { createNeonDb } from '../db/client';
import type { Db } from '../db/client';
import { createPgliteDb } from '../db/pglite';
import { readEnv } from '../env';
import { createApp } from '../http/app';
import '../http/routeModules';

export type ApiHandler = (req: Request) => Promise<Response>;
type EnvSource = Record<string, string | undefined>;

export type LocalDbTarget = { kind: 'neon'; url: string } | { kind: 'pglite'; dataDir?: string };

/**
 * `FLAGBOOK_PGLITE=memory` wins (e2e must never reach a real database), then `DATABASE_URL`,
 * else PGlite on disk at `<root>/.data/pg`.
 */
export function localDbTarget(source: EnvSource, root: string): LocalDbTarget {
  if (source.FLAGBOOK_PGLITE === 'memory') return { kind: 'pglite' };
  if (source.DATABASE_URL) return { kind: 'neon', url: source.DATABASE_URL };
  return { kind: 'pglite', dataDir: resolve(root, '.data/pg') };
}

function targetKey(t: LocalDbTarget): string {
  return t.kind === 'neon' ? `neon:${t.url}` : `pglite:${t.dataDir ?? 'memory'}`;
}

// One database per target for the whole process: dev reloads this module on edits, and a PGlite
// data directory must not be opened twice.
const DBS = Symbol.for('flagbook.localApi.dbs');
type DbCache = Map<string, Promise<Db>>;

function dbCache(): DbCache {
  const g = globalThis as { [DBS]?: DbCache };
  return (g[DBS] ??= new Map());
}

function openDb(target: LocalDbTarget): Promise<Db> {
  const cache = dbCache();
  const key = targetKey(target);
  let db = cache.get(key);
  if (!db) {
    // createPgliteDb applies every migration; Neon is migrated by `pnpm db:migrate`.
    if (target.kind === 'pglite' && target.dataDir) mkdirSync(target.dataDir, { recursive: true });
    db = target.kind === 'neon' ? Promise.resolve(createNeonDb(target.url)) : createPgliteDb(target.dataDir);
    db.catch(() => cache.delete(key));
    cache.set(key, db);
  }
  return db;
}

/** The API app over the local database. Auth goes through `createAuthPort` and its env gate unchanged. */
export async function createLocalHandler(source: EnvSource, root: string): Promise<ApiHandler> {
  const env = readEnv(source);
  const db = await openDb(localDbTarget(source, root));
  return createApp({ db, auth: createAuthPort(db, env), env, now: () => new Date() });
}
