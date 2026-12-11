// Bundles the API (server/http/vercel.ts) into one ESM file for the Vercel function.
// Usage: node scripts/build-server.mjs [--outfile <path>]
// PGlite is dev/test only (server/db/pglite.ts). The bundle must never import it: on Vercel it is either missing
// (devDependency, the function fails to load and every /api/* returns 500) or ~27 MB. The build fails if any
// module tries to pull it in, and the output is checked once more after the build.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flag = process.argv.indexOf('--outfile');
const outfile = resolve(flag > -1 ? process.argv[flag + 1] : resolve(root, 'api/_bundle/app.mjs'));

/** Module ids that must never reach the function bundle. */
const FORBIDDEN = /^(@electric-sql\/pglite|drizzle-orm\/pglite)(\/|$)/;

const noPglite = {
  name: 'no-pglite',
  setup(b) {
    b.onResolve({ filter: FORBIDDEN }, (args) => ({
      errors: [
        {
          text: `${args.path} imported by ${args.importer}: PGlite is dev/test only, import it from server/db/pglite.ts and keep that out of server/http/vercel.ts`,
        },
      ],
    }));
  },
};

await build({
  entryPoints: [resolve(root, 'server/http/vercel.ts')],
  outfile,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  bundle: true,
  alias: { '@': resolve(root, 'src') },
  plugins: [noPglite],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});

const text = readFileSync(outfile, 'utf8');
for (const needle of ['@electric-sql/pglite', 'drizzle-orm/pglite']) {
  if (text.includes(needle))
    throw new Error(
      `build-server: ${outfile} contains "${needle}"; PGlite must not be in the function bundle`,
    );
}
process.stdout.write('build-server: bundle has no PGlite import\n');
