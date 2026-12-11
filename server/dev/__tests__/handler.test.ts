import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLocalHandler, localDbTarget } from '../handler';

const ROOT = '/repo';
const USER = { id: 'u-local', name: 'Local', email: 'local@example.com' };

function post(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('local API handler', () => {
  it('picks memory PGlite, then DATABASE_URL, then PGlite in .data/pg', () => {
    expect(localDbTarget({ FLAGBOOK_PGLITE: 'memory', DATABASE_URL: 'postgres://x' }, ROOT)).toEqual({
      kind: 'pglite',
    });
    expect(localDbTarget({ DATABASE_URL: 'postgres://x' }, ROOT)).toEqual({
      kind: 'neon',
      url: 'postgres://x',
    });
    expect(localDbTarget({}, ROOT)).toEqual({ kind: 'pglite', dataDir: '/repo/.data/pg' });
  });

  it('in-memory PGlite is migrated on startup and test sign-in works when the gate allows it', async () => {
    const app = await createLocalHandler(
      { FLAGBOOK_PGLITE: 'memory', FLAGBOOK_TEST_AUTH: '1', NODE_ENV: 'test' },
      ROOT,
    );
    expect((await app(new Request('http://localhost/api/me'))).status).toBe(401);
    const signIn = await app(post('/api/test/sign-in', USER));
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.get('set-cookie')?.split(';')[0] ?? '';
    const me = await app(new Request('http://localhost/api/me', { headers: { cookie } }));
    expect(me.status).toBe(200);
    expect(((await me.json()) as { spaces: unknown[] }).spaces).toHaveLength(1);
  });

  it('creates and migrates PGlite in <root>/.data/pg when nothing else is configured', async () => {
    const root = mkdtempSync(join(tmpdir(), 'flagbook-local-'));
    try {
      const app = await createLocalHandler({ FLAGBOOK_TEST_AUTH: '1', NODE_ENV: 'test' }, root);
      expect(existsSync(join(root, '.data/pg'))).toBe(true);
      expect((await app(post('/api/test/sign-in', USER))).status).toBe(200);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([{ NODE_ENV: 'production' }, { VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'production' }])(
    'test sign-in stays off under %o',
    async (extra) => {
      const app = await createLocalHandler(
        { FLAGBOOK_PGLITE: 'memory', FLAGBOOK_TEST_AUTH: '1', NODE_ENV: 'test', ...extra },
        ROOT,
      );
      expect((await app(post('/api/test/sign-in', USER))).status).toBe(404);
    },
  );
});
