import { createApp, createServices } from './app.js';
import { env } from './config/env.js';
import { connectPostgres } from './db/database.js';

if (!env.DATABASE_URL) {
  throw new Error('Set DATABASE_URL in the Vercel project (Settings > Environment Variables)');
}

/**
 * The API for Vercel, which runs it as a function instead of a server that listens. The connection
 * is made once per instance and shared by the requests it handles.
 */
const db = connectPostgres(env.DATABASE_URL, env.DATABASE_POOL_SIZE);
export default createApp({ ...env, TRUST_PROXY: 1 }, createServices(db));
