import { UserStore } from '../auth/users.js';
import { connectPostgres } from './database.js';

/**
 * Demo accounts, for trying the app as different people. They're public on purpose (reviewers sign
 * in with them), so nothing private should be kept in them.
 */
const DEMO_ACCOUNTS = [
  { name: 'Maya Chen', email: 'maya@inkwell.example', password: 'cedar-harbor-9750' },
  { name: 'Omar Haddad', email: 'omar@inkwell.example', password: 'maple-coral-6378' },
  { name: 'Lena Fischer', email: 'lena@inkwell.example', password: 'lantern-willow-2179' },
];

/** Adds those that aren't there yet to the database at DATABASE_URL: `pnpm db:seed`. */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL in apps/server/.env first (see .env.example).');
  process.exit(1);
}
const db = connectPostgres(url, 1);
try {
  const users = new UserStore(db);
  for (const { name, email, password } of DEMO_ACCOUNTS) {
    const created = await users.create(email, name, password);
    console.log(`${email}: ${created ? 'created' : 'already there'}`);
  }
} catch (error) {
  console.error('Seeding failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.close();
}
