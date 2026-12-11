import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { apiMiddleware, flagbookApi } from '../vitePlugin';

type ApiHandler = (req: Request) => Promise<Response>;

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

/** HTTP server running the middleware; non-API requests fall through to a plain 404 text. */
async function serve(load: () => Promise<ApiHandler>): Promise<string> {
  const mw = apiMiddleware(load);
  server = createServer((req, res) =>
    mw(req, res, () => {
      res.statusCode = 404;
      res.end('next');
    }),
  );
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('flagbookApi middleware', () => {
  it('passes method, path, query, headers and body through as a Web Request', async () => {
    let seen: {
      method: string;
      url: string;
      type: string | null;
      cookie: string | null;
      body: string;
    } | null = null;
    const base = await serve(() =>
      Promise.resolve(async (req: Request) => {
        seen = {
          method: req.method,
          url: req.url,
          type: req.headers.get('content-type'),
          cookie: req.headers.get('cookie'),
          body: await req.text(),
        };
        return new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json' } });
      }),
    );
    const res = await fetch(`${base}/api/sync/push?x=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'a=1' },
      body: '{"n":2}',
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(seen).toEqual({
      method: 'POST',
      url: `${base}/api/sync/push?x=1`,
      type: 'application/json',
      cookie: 'a=1',
      body: '{"n":2}',
    });
  });

  it('forwards every set-cookie header', async () => {
    const base = await serve(() =>
      Promise.resolve(() => {
        const headers = new Headers();
        headers.append('set-cookie', 'a=1; Path=/');
        headers.append('set-cookie', 'b=2; Path=/');
        return Promise.resolve(new Response(null, { status: 204, headers }));
      }),
    );
    const res = await fetch(`${base}/api/me`);
    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  it('leaves non-API paths to the next middleware without loading the API', async () => {
    let loads = 0;
    const base = await serve(() => {
      loads += 1;
      return Promise.reject(new Error('should not load'));
    });
    for (const path of ['/', '/install', '/api', '/apis/x']) {
      const res = await fetch(`${base}${path}`);
      expect(await res.text()).toBe('next');
    }
    expect(loads).toBe(0);
  });

  it('answers 500 JSON when the API fails to load', async () => {
    const base = await serve(() => Promise.reject(new Error('no db')));
    const res = await fetch(`${base}/api/me`);
    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toBe('application/json');
  });

  it('hooks both the dev and the preview server', () => {
    const plugin = flagbookApi();
    expect(plugin.name).toBe('flagbook-api');
    expect(typeof plugin.configureServer).toBe('function');
    expect(typeof plugin.configurePreviewServer).toBe('function');
  });
});
