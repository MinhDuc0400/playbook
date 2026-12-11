import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MeResponseSchema } from '@/api/contract';
import type { SessionUser } from '@/api/contract';
import { createBetterAuthPort } from '../../auth/betterAuth';
import { createAuthPort } from '../../auth/port';
import { createTestAuthPort } from '../../auth/testAuth';
import { readEnv } from '../../env';
import { spaces } from '../../db/schema';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';
import { createApp, registerRoutes, registeredRoutes } from '../app';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});

describe('server http app', () => {
  it('T-SRV-10 unknown route returns 404 not-found', async () => {
    const res = await call(t.app, 'GET', '/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not-found' });
  });

  it('T-SRV-11 POST without JSON content type returns 415', async () => {
    const res = await call(t.app, 'POST', '/api/teams', {
      user: alice,
      headers: { 'content-type': 'text/plain' },
    });
    expect(res.status).toBe(415);
    expect(await res.json()).toMatchObject({ error: 'unsupported-media-type' });
  });

  it('T-SRV-12 body over 2 MB returns 413', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024 + 1);
    const res = await call(t.app, 'POST', '/api/teams', { user: alice, body: { name: big } });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: 'too-large' });
    // also when content-length is absent
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    const req = new Request('http://localhost/api/teams', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect((await t.app(req)).status).toBe(413);
  });

  it('T-ACC-01 /api/me signed out returns 401', async () => {
    const res = await call(t.app, 'GET', '/api/me');
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'unauthorized' });
  });

  it('T-ACC-02 /api/me creates the personal space once', async () => {
    const [a, b] = await Promise.all([
      call(t.app, 'GET', '/api/me', { user: alice }),
      call(t.app, 'GET', '/api/me', { user: alice }),
    ]);
    expect(a.status).toBe(200);
    const ma = MeResponseSchema.parse(await a.json());
    const mb = MeResponseSchema.parse(await b.json());
    expect(ma.user).toEqual(alice);
    expect(ma.spaces).toHaveLength(1);
    expect(ma.spaces[0]).toMatchObject({
      kind: 'personal',
      name: 'Của tôi',
      role: 'owner',
      ownerId: alice.id,
    });
    expect(mb.spaces).toEqual(ma.spaces);
    const rows = await t.db.select().from(spaces).where(eq(spaces.ownerId, alice.id));
    expect(rows).toHaveLength(1);
  });

  it('T-ACC-03 test sign-in refused when nodeEnv is production', async () => {
    const env = readEnv({
      NODE_ENV: 'production',
      FLAGBOOK_TEST_AUTH: '1',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      BETTER_AUTH_URL: 'http://localhost',
    });
    const auth = createAuthPort(t.db, env);
    expect(auth).not.toBe(undefined);
    const app = createApp({ db: t.db, auth, env, now: () => new Date() });
    const res = await call(app, 'POST', '/api/test/sign-in', { body: alice });
    expect(res.status).toBe(404);
    // and the port is the Better Auth one: it ignores the test cookie
    const me = await app(
      new Request('http://localhost/api/me', { headers: { cookie: 'fb_test_user=u-alice' } }),
    );
    expect(me.status).toBe(401);
  });

  it('createBetterAuthPort constructs and getUser without cookie is null', async () => {
    const env = readEnv({
      NODE_ENV: 'production',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      BETTER_AUTH_URL: 'http://localhost',
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
    });
    const port = createBetterAuthPort(t.db, env);
    expect((await port.getUser(new Request('http://localhost/api/me'))).user).toBeNull();
  });

  it('forwards refreshed-session cookies from the auth port', async () => {
    const auth = {
      getUser: () => Promise.resolve({ user: alice, setCookies: ['a=b'] }),
      handle: () => Promise.resolve(new Response(null, { status: 404 })),
    };
    await call(t.app, 'GET', '/api/me', { user: alice }); // creates the user row
    const app = createApp({ ...t.deps, auth });
    const res = await call(app, 'GET', '/api/me');
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBe('a=b');
  });

  it('malformed path param returns 400', async () => {
    const res = await call(t.app, 'DELETE', '/api/teams/%E0', { user: alice, body: {} });
    expect(res.status).toBe(400);
  });

  it('a throwing handler returns 500 and resolves', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // the route table is module state: put the real handler back so later tests see it
    const original = registeredRoutes().myShares;
    registerRoutes({ myShares: () => Promise.reject(new Error('boom')) });
    try {
      const res = await call(t.app, 'GET', '/api/shares', { user: alice });
      expect(res.status).toBe(500);
      expect(spy).toHaveBeenCalled();
    } finally {
      registerRoutes({ myShares: original });
      spy.mockRestore();
    }
    const after = await call(t.app, 'GET', '/api/shares', { user: alice });
    expect(after.status).toBe(200);
  });

  it('malformed test cookie is treated as signed out', async () => {
    const res = await call(t.app, 'GET', '/api/me', { headers: { cookie: 'fb_test_user=%E0' } });
    expect(res.status).toBe(401);
  });

  it('test auth gate: production-like envs disable it', () => {
    const base = {
      FLAGBOOK_TEST_AUTH: '1',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      BETTER_AUTH_URL: 'http://localhost',
    };
    expect(readEnv({ ...base, VERCEL_ENV: 'production' }).testAuth).toBe(false);
    expect(readEnv({ ...base, VERCEL_ENV: 'preview' }).testAuth).toBe(false);
    expect(readEnv({ ...base, NODE_ENV: 'production' }).testAuth).toBe(false);
    expect(readEnv({ ...base, NODE_ENV: 'test' }).testAuth).toBe(true);
    expect(() => createTestAuthPort(t.db, readEnv({ NODE_ENV: 'development' }))).toThrow();
  });

  it('createAuthPort picks the port from env', async () => {
    const base = { BETTER_AUTH_SECRET: 'x'.repeat(32), BETTER_AUTH_URL: 'http://localhost' };
    const cookie = { headers: { cookie: 'fb_test_user=u-alice' } };
    const mk = (src: Record<string, string>) => createAuthPort(t.db, readEnv({ ...base, ...src }));
    await call(t.app, 'GET', '/api/me', { user: alice });
    const req = () => new Request('http://localhost/api/me', cookie);
    expect((await mk({ FLAGBOOK_TEST_AUTH: '1', VERCEL_ENV: 'production' }).getUser(req())).user).toBeNull();
    expect((await mk({ NODE_ENV: 'development' }).getUser(req())).user).toBeNull();
    expect((await mk({ NODE_ENV: 'test', FLAGBOOK_TEST_AUTH: '1' }).getUser(req())).user).toEqual(alice);
  });
});
