import type { SessionUser } from '@/api/contract';
import type { Db } from '../db/client';
import { createTestAuthPort } from '../auth/testAuth';
import { createApp } from '../http/app';
import type { AppDeps } from '../http/app';
import '../http/routeModules';
import { readEnv } from '../env';
import { createTestDb } from './testDb';

export type App = (req: Request) => Promise<Response>;

export interface TestApp {
  app: App;
  db: Db;
  deps: AppDeps;
}

/** App over a fresh PGlite database with the test auth port. */
export async function createTestApp(): Promise<TestApp> {
  const db = await createTestDb();
  const env = readEnv({ NODE_ENV: 'test', FLAGBOOK_TEST_AUTH: '1' });
  const deps: AppDeps = {
    db,
    auth: createTestAuthPort(db, env),
    env,
    now: () => new Date(),
  };
  return { app: createApp(deps), db, deps };
}

/** Sign in through the test port and return the session cookie header value. */
export async function signIn(app: App, user: SessionUser): Promise<string> {
  const res = await app(
    new Request('http://localhost/api/test/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(user),
    }),
  );
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error(`test sign-in failed: ${res.status}`);
  return cookie;
}

export async function call(
  app: App,
  method: string,
  path: string,
  opts: { user?: SessionUser; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.user) headers.cookie = await signIn(app, opts.user);
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] ??= 'application/json';
  }
  return app(new Request(`http://localhost${path}`, { method, headers, body }));
}
