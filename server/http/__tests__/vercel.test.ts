import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

interface VercelJson {
  rewrites: { source: string; destination: string }[];
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  buildCommand?: string;
}

const tmp = mkdtempSync(join(tmpdir(), 'flagbook-bundle-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('vercel function entry', () => {
  it('T-SRV-20 SPA rewrite excludes /api', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as VercelJson;
    const spa = cfg.rewrites.find((r) => r.destination === '/index.html');
    expect(spa).toBeDefined();
    const re = new RegExp(`^${spa!.source}$`);
    for (const p of ['/wristband', '/s/abc', '/join/x', '/']) expect(re.test(p)).toBe(true);
    for (const p of ['/api/me', '/api/teams/1']) expect(re.test(p)).toBe(false);
  });

  it('T-SRV-22 share pages are not indexed: X-Robots-Tag noindex on /s/*, not elsewhere', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as VercelJson;
    // Vercel path patterns: `(.*)` is a regex group; anchored like the rewrite above
    const noindex = (path: string): boolean =>
      (cfg.headers ?? []).some(
        (h) =>
          new RegExp(`^${h.source}$`).test(path) &&
          h.headers.some((x) => x.key.toLowerCase() === 'x-robots-tag' && x.value === 'noindex'),
      );
    for (const p of ['/s/', '/s/abc', '/s/a/b']) expect(noindex(p)).toBe(true);
    for (const p of ['/', '/play/x', '/api/shares/abc', '/settings']) expect(noindex(p)).toBe(false);
  });

  it('T-SRV-26 every /api path, however deep, reaches the one function (Vercel has no [...path] catch-all)', () => {
    // Production showed /api/me working but /api/auth/callback/google and /api/sync/pull as Vercel NOT_FOUND:
    // outside Next.js a `[...path]` file only matches one segment. The entry is api/index.ts and a rewrite sends
    // every /api/* path to it; the function still sees the original URL and routes on it.
    expect(existsSync('api/index.ts')).toBe(true);
    expect(existsSync('api/[...path].ts')).toBe(false);
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as VercelJson;
    const first = (path: string) => cfg.rewrites.find((r) => new RegExp(`^${r.source}$`).test(path));
    for (const p of [
      '/api/me',
      '/api/sync/pull',
      '/api/auth/callback/google',
      '/api/shares/abc',
      '/api/teams/1/invites',
    ])
      expect(first(p)?.destination).toBe('/api');
    expect(first('/wristband')?.destination).toBe('/index.html');
  });

  it('T-SRV-27 a production deploy migrates Neon after the build; previews and local builds never do (D-78)', async () => {
    // The first production deploy failed with `relation "verification" does not exist`: nobody had run
    // `pnpm db:migrate` against Neon. Vercel has DATABASE_URL at build time, so the deploy applies migrations
    // itself and nobody has to handle the connection string. Preview builds share the same database, so they
    // must never migrate it with schema from an unmerged branch.
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as VercelJson;
    expect(cfg.buildCommand).toBe('node scripts/vercel-build.mjs');
    const { buildSteps } = (await import(pathToFileURL('scripts/vercel-build.mjs').href)) as {
      buildSteps: (env: Record<string, string | undefined>) => string[][];
    };
    expect(buildSteps({ VERCEL_ENV: 'production' })).toEqual([
      ['pnpm', 'build'],
      ['pnpm', 'db:migrate'],
    ]);
    for (const env of [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }, {}])
      expect(buildSteps(env)).toEqual([['pnpm', 'build']]);
  });

  it('T-SRV-25 public privacy page for the Google consent screen (D-76)', () => {
    // A static file in public/: Vercel serves it before the SPA rewrite, and it never opens the app or the DB.
    const html = readFileSync('public/privacy.html', 'utf8');
    expect(html).toContain('<html lang="vi">');
    for (const part of ['Google', 'email', 'Neon', 'link chia sẻ', 'xoá']) expect(html).toContain(part);
    // The page is public: no personal email address in it.
    expect(html).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });

  it('T-SRV-24 package.json requires Node >= 22 (the Neon pool uses the global WebSocket)', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { engines?: { node?: string } };
    expect(pkg.engines?.node).toBe('>=22');
  });

  // Built once for both bundle tests (esbuild takes a few seconds).
  let bundle: string | undefined;
  function buildBundle(): string {
    if (bundle) return bundle;
    const outfile = join(tmp, 'app.mjs');
    execFileSync(process.execPath, ['scripts/build-server.mjs', '--outfile', outfile], {
      stdio: 'pipe',
    });
    bundle = outfile;
    return outfile;
  }

  it(
    'T-SRV-21 bundle answers GET /api/me with 401 over a (dummy) Neon DATABASE_URL',
    { timeout: 60_000 },
    async () => {
      const outfile = buildBundle();
      const saved = { url: process.env.DATABASE_URL, pglite: process.env.FLAGBOOK_PGLITE };
      // never connected: /api/me without a session cookie answers before any query
      process.env.DATABASE_URL = 'postgres://user:pass@db.invalid/flagbook';
      delete process.env.FLAGBOOK_PGLITE;
      try {
        const mod = (await import(/* @vite-ignore */ pathToFileURL(outfile).href)) as {
          fetchHandler: (req: Request) => Promise<Response>;
        };
        const res = await mod.fetchHandler(new Request('http://localhost/api/me'));
        expect(res.status).toBe(401);
      } finally {
        if (saved.url === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = saved.url;
        if (saved.pglite !== undefined) process.env.FLAGBOOK_PGLITE = saved.pglite;
      }
    },
  );

  it('T-SRV-23 the function bundle never contains PGlite (dev/test only)', { timeout: 60_000 }, () => {
    const text = readFileSync(buildBundle(), 'utf8');
    for (const needle of ['@electric-sql/pglite', 'drizzle-orm/pglite', 'FLAGBOOK_PGLITE'])
      expect(text.includes(needle), `bundle contains ${needle}`).toBe(false);
  });
});
