/** Better Auth port over a real (PGlite) database: session lookup outcomes and session lifetime (FR-ACC-01). */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/api/contract';
import type { Db } from '../../db/client';
import { session, user } from '../../db/schema';
import { readEnv } from '../../env';
import { createApp } from '../../http/app';
import '../../http/routeModules';
import { createTestDb } from '../../test/testDb';
import { createBetterAuthPort } from '../betterAuth';

const SECRET = 'x'.repeat(32);
const DAY_MS = 86_400_000;
const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const env = readEnv({
  NODE_ENV: 'test',
  BETTER_AUTH_SECRET: SECRET,
  BETTER_AUTH_URL: 'http://localhost',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
});

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values({ id: alice.id, name: alice.name, email: alice.email });
});

/** The signed `better-auth.session_token` cookie Better Auth sets after sign-in (HMAC-SHA256, base64). */
async function sessionCookie(token: string, secret = SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return `better-auth.session_token=${encodeURIComponent(`${token}.${b64}`)}`;
}

async function addSession(token: string, expiresAt: Date): Promise<void> {
  await db.insert(session).values({ id: `s-${token}`, token, userId: alice.id, expiresAt });
}

function meRequest(cookie?: string): Request {
  return new Request('http://localhost/api/me', cookie ? { headers: { cookie } } : undefined);
}

describe('better auth port', () => {
  it('a valid session cookie resolves the user', async () => {
    await addSession('tok-ok', new Date(Date.now() + 60 * DAY_MS));
    const port = createBetterAuthPort(db, env);
    const res = await port.getUser(meRequest(await sessionCookie('tok-ok')));
    expect(res.user).toEqual(alice);
  });

  it('no cookie, a badly signed cookie, an unknown token and an expired session are signed out', async () => {
    await addSession('tok-old', new Date(Date.now() - DAY_MS));
    const port = createBetterAuthPort(db, env);
    expect((await port.getUser(meRequest())).user).toBeNull();
    expect((await port.getUser(meRequest(await sessionCookie('tok-ok', 'y'.repeat(32))))).user).toBeNull();
    expect((await port.getUser(meRequest(await sessionCookie('tok-none')))).user).toBeNull();
    expect((await port.getUser(meRequest(await sessionCookie('tok-old')))).user).toBeNull();
  });

  it('T-ACC-15 a database error during session lookup is a 500, not a sign-out (401)', async () => {
    await addSession('tok-ok', new Date(Date.now() + 60 * DAY_MS));
    const port = createBetterAuthPort(db, env);
    const cookie = await sessionCookie('tok-ok');
    await (db as unknown as { $client: { close(): Promise<void> } }).$client.close(); // the database goes away
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(port.getUser(meRequest(cookie))).rejects.toThrow();
      const app = createApp({ db, auth: port, env, now: () => new Date() });
      const res = await app(meRequest(cookie));
      expect(res.status).toBe(500);
    } finally {
      quiet.mockRestore();
    }
  });

  it('T-ACC-16 sessions last 90 days and roll forward once a day while used', async () => {
    // a session last refreshed over a day ago (expires in 30 days) is extended to 90 days from now
    await addSession('tok-roll', new Date(Date.now() + 30 * DAY_MS));
    const port = createBetterAuthPort(db, env);
    const before = Date.now();
    const res = await port.getUser(meRequest(await sessionCookie('tok-roll')));
    expect(res.user).toEqual(alice);
    const [row] = await db.select().from(session).where(eq(session.token, 'tok-roll'));
    expect(row!.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 90 * DAY_MS - 1000);
    expect(row!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 90 * DAY_MS + 1000);
    const cookie = (res.setCookies ?? []).find((c) => c.startsWith('better-auth.session_token='));
    expect(cookie).toMatch(/Max-Age=7776000/);

    // used again within a day: not rewritten
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() + 90 * DAY_MS - 3_600_000) })
      .where(eq(session.token, 'tok-roll'));
    const [kept] = await db.select().from(session).where(eq(session.token, 'tok-roll'));
    await port.getUser(meRequest(await sessionCookie('tok-roll')));
    const [after] = await db.select().from(session).where(eq(session.token, 'tok-roll'));
    expect(after!.expiresAt.getTime()).toBe(kept!.expiresAt.getTime());
  });
});
