import { connectPostgres } from './database.js';
import { seedDemo } from './demo.js';

/** Adds the demo accounts and documents to the database at DATABASE_URL: `pnpm db:seed`. */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL in apps/server/.env first (see .env.example).');
  process.exit(1);
}
const db = connectPostgres(url, 1);
try {
  for (const line of await seedDemo(db)) console.log(line);
} catch (error) {
  console.error('Seeding failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.close();
}
