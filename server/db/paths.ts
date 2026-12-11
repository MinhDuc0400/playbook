import { fileURLToPath } from 'node:url';

/**
 * Drizzle migrations folder, next to this module (or next to a bundle that inlines it: the dev preview bundle
 * copies the folder there). Kept apart from client.ts and pglite.ts so `pnpm db:migrate` and the PGlite path
 * share it without either pulling in the other's driver.
 */
export const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url));
