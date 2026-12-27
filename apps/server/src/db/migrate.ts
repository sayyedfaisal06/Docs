import { connectPostgres } from './database.js';
import { SCHEMA } from './schema.js';

/** Creates the tables in the database at DATABASE_URL: `pnpm db:migrate`. */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL in apps/server/.env first (see .env.example).');
  process.exit(1);
}
const db = connectPostgres(url, 1);
try {
  await db.exec(SCHEMA);
  console.log('Database schema is up to date.');
} catch (error) {
  console.error('Migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.close();
}
