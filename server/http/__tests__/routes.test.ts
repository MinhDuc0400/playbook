import { describe, expect, it } from 'vitest';
import { API } from '@/api/routes';
import { call, createTestApp } from '../../test/client';
import { createApp, missingRoutes, registeredRoutes } from '../app';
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

  it('a route without its implementation answers 501, not 404', async () => {
    const { app } = await createTestApp();
    // pull stays a 501 stub until its task lands; pick another pending route then
    const res = await call(app, 'POST', '/api/sync/pull', { user: ALICE, body: {} });
    expect(res.status).toBe(501);
    expect(res.headers.get('content-type')).toBe('application/json');
  });

  it('the 501 stubs still require a session', async () => {
    const { app } = await createTestApp();
    const res = await call(app, 'GET', '/api/shares');
    expect(res.status).toBe(401);
  });
});
