import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

interface VercelJson {
  rewrites: { source: string; destination: string }[];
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
