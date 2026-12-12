// Vercel build command (vercel.json `buildCommand`). A production deploy builds, then applies
// server/db/migrations to Neon with the DATABASE_URL Vercel provides at build time, so nobody has to handle
// the connection string (D-78). A failed migration fails the deploy and the previous one keeps serving.
// Preview builds share the production database, so they never migrate it.
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** @param {Record<string, string | undefined>} env */
export function buildSteps(env) {
  const steps = [['pnpm', 'build']];
  if (env.VERCEL_ENV === 'production') steps.push(['pnpm', 'db:migrate']);
  return steps;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [cmd, ...args] of buildSteps(process.env)) {
    const run = spawnSync(cmd, args, { stdio: 'inherit' });
    if (run.status !== 0) process.exit(run.status ?? 1);
  }
}
