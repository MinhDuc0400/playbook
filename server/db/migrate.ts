import { drizzle } from 'drizzle-orm/neon-serverless';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { createNeonPool, migrationsFolder } from './client';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const pool = createNeonPool(url);
try {
  await migrate(drizzle(pool), { migrationsFolder });
  console.log('migrations applied');
} finally {
  await pool.end();
}
