import request from 'supertest';
import { afterAll, beforeEach } from 'vitest';

import { createApp, createServices } from '../src/app.js';
import { env } from '../src/config/env.js';
import type { Env } from '../src/config/env.js';
import { embeddedPostgres } from '../src/db/database.js';

export const ada = { name: 'Ada Lovelace', email: 'ada@example.com', password: 'correct horse' };
export const cleo = { name: 'Cleo', email: 'cleo@example.com', password: 'paper lantern' };
export const bob = { name: 'Bob', email: 'bob@example.com', password: 'battery staple' };

/** Makes apps on one in-memory Postgres per test file, emptied before each test. */
export function testDatabase() {
  const db = embeddedPostgres();
  beforeEach(() => db.exec('TRUNCATE users CASCADE'));
  afterAll(() => db.close());
  return (config: Partial<Env> = {}) => createApp({ ...env, ...config }, createServices(db));
}

/** A client of `app` signed up as `account`. */
export async function signUp(app: ReturnType<typeof createApp>, account: typeof ada) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send(account).expect(201);
  return agent;
}
