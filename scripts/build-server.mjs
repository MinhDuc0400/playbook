// Bundles the API (server/http/vercel.ts) into one ESM file for the Vercel function.
// Usage: node scripts/build-server.mjs [--outfile <path>]
import { build } from 'esbuild';
import { cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flag = process.argv.indexOf('--outfile');
const outfile = resolve(flag > -1 ? process.argv[flag + 1] : resolve(root, 'api/_bundle/app.mjs'));

await build({
  entryPoints: [resolve(root, 'server/http/vercel.ts')],
  outfile,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  bundle: true,
  alias: { '@': resolve(root, 'src') },
  // PGlite loads wasm/data files at runtime, so it stays external (dev only, in-memory test path).
  external: ['@electric-sql/pglite'],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});

// server/db/client.ts resolves migrations relative to the bundle (used by the PGlite path).
cpSync(resolve(root, 'server/db/migrations'), resolve(dirname(outfile), 'migrations'), {
  recursive: true,
});
