import { describe, expect, it } from 'vitest';
import { API } from '@/api/routes';
import { call, createTestApp } from '../../test/client';
import { createApp, missingRoutes, registerRoutes, registeredRoutes } from '../app';
import type { Handler, RouteKey } from '../app';

const ALICE = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const ALL = Object.keys(API) as RouteKey[];
const ok: Handler = () => Promise.resolve(new Response(null, { status: 204 }));

describe('route registry', () => {
  it('every key in API has a registered handler', () => {
    expect(missingRoutes(registeredRoutes())).toEqual([]);
    expect(Object.keys(registeredRoutes()).sort()).toEqual([...ALL].sort());
  });

  it('missingRoutes lists the keys without a handler', () => {
    expect(missingRoutes({})).toEqual(ALL);
    expect(missingRoutes({ me: ok, testSignIn: ok })).toEqual(
      ALL.filter((k) => k !== 'me' && k !== 'testSignIn'),
    );
  });

  it('createApp starts with the full route table', async () => {
    const { deps } = await createTestApp();
    expect(() => createApp(deps)).not.toThrow();
  });

  it('createApp throws when an API key has no handler', async () => {
    const { deps } = await createTestApp();
    const original = registeredRoutes().myShares;
    registerRoutes({ myShares: undefined });
    try {
      expect(() => createApp(deps)).toThrow('API routes without a handler: myShares');
    } finally {
      registerRoutes({ myShares: original });
    }
    expect(() => createApp(deps)).not.toThrow();
  });

  it('share routes need a session, except the public read', async () => {
    const { app } = await createTestApp();
    expect((await call(app, 'GET', '/api/shares')).status).toBe(401);
    expect((await call(app, 'POST', '/api/shares', { body: {} })).status).toBe(401);
    expect((await call(app, 'DELETE', '/api/shares/abc', { body: {} })).status).toBe(401);
    const pub = await call(app, 'GET', '/api/shares/abc');
    expect(pub.status).toBe(404);
    expect(await pub.json()).toEqual({ error: 'not-found' });
  });

  it('GET /api/shares lists mine and GET /api/shares/:id is the public read', async () => {
    const { app } = await createTestApp();
    const mine = await call(app, 'GET', '/api/shares', { user: ALICE });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual([]);
    const one = await call(app, 'GET', '/api/shares/abc', { user: ALICE });
    expect(one.status).toBe(404);
    expect(one.headers.get('cache-control')).toBe('no-store');
  });
});
