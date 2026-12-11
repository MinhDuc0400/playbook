// Entry bundled into api/_bundle/app.mjs. Route modules register themselves through registerRoutes;
// ./routeModules imports all of them so the bundle contains them. Neon only: PGlite (server/db/pglite.ts) is a
// dev dependency and must never reach this bundle (scripts/build-server.mjs fails the build if it does).
import { createAuthPort } from '../auth/port';
import { createNeonDb } from '../db/client';
import { readEnv } from '../env';
import { createApp } from './app';
import './routeModules';

type Handler = (req: Request) => Promise<Response>;

let handler: Promise<Handler> | undefined;

async function build(): Promise<Handler> {
  const env = readEnv();
  if (!env.databaseUrl) throw new Error('DATABASE_URL is not set');
  const db = createNeonDb(env.databaseUrl);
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
