// Entry bundled into api/_bundle/app.mjs. Route modules register themselves through registerRoutes;
// ./routeModules imports all of them so the bundle contains them.
import { createAuthPort } from '../auth/port';
import { createNeonDb, createPgliteDb } from '../db/client';
import type { Db } from '../db/client';
import { readEnv } from '../env';
import { createApp } from './app';
import './routeModules';

type Handler = (req: Request) => Promise<Response>;

let handler: Promise<Handler> | undefined;

function isProduction(): boolean {
  const { NODE_ENV, VERCEL_ENV } = process.env;
  return NODE_ENV === 'production' || VERCEL_ENV === 'production' || VERCEL_ENV === 'preview';
}

async function build(): Promise<Handler> {
  const env = readEnv();
  let db: Db;
  if (process.env.FLAGBOOK_PGLITE === 'memory' && !isProduction()) {
    db = await createPgliteDb();
  } else if (env.databaseUrl) {
    db = createNeonDb(env.databaseUrl);
  } else {
    throw new Error('DATABASE_URL is not set');
  }
  return createApp({ db, auth: createAuthPort(db, env), env, now: () => new Date() });
}

export async function fetchHandler(req: Request): Promise<Response> {
  try {
    handler ??= build();
    return await (
      await handler
    )(req);
  } catch (err) {
    handler = undefined;
    console.error('flagbook api failed', err);
    return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } });
  }
}
