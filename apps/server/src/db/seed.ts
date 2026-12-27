import { connectPostgres, embeddedPostgres } from './database.js';
import { seedDemo } from './demo.js';

/**
 * Adds the demo accounts and documents: `pnpm db:seed`. They go in the database at DATABASE_URL, or
 * without one in the server's embedded Postgres (which only one program can have open: stop the
 * server first).
 */
const url = process.env.DATABASE_URL;
const db = url
  ? connectPostgres(url, 1)
  : embeddedPostgres(process.env.EMBEDDED_DATABASE_PATH ?? 'data/postgres');
try {
  for (const line of await seedDemo(db)) console.log(line);
} catch (error) {
  console.error('Seeding failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.close();
}
