import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

interface VercelJson {
  rewrites: { source: string; destination: string }[];
  headers?: { source: string; headers: { key: string; value: string }[] }[];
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

  it('T-SRV-21 bundle answers GET /api/me with 401', { timeout: 60_000 }, async () => {
    const outfile = join(tmp, 'app.mjs');
    execFileSync(process.execPath, ['scripts/build-server.mjs', '--outfile', outfile], {
      stdio: 'pipe',
    });
    process.env.FLAGBOOK_PGLITE = 'memory';
    delete process.env.DATABASE_URL;
    const mod = (await import(/* @vite-ignore */ pathToFileURL(outfile).href)) as {
      fetchHandler: (req: Request) => Promise<Response>;
    };
    const res = await mod.fetchHandler(new Request('http://localhost/api/me'));
    expect(res.status).toBe(401);
  });
});
