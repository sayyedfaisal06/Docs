import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { createApp, createServices } from '../src/app.js';
import { env } from '../src/config/env.js';
import { embeddedPostgres } from '../src/db/database.js';
import { seedDemo } from '../src/db/demo.js';

const db = embeddedPostgres();
beforeAll(() => db.exec('SELECT 1'));
afterAll(() => db.close());

it('gives each demo account documents it owns, edits or views, once', async () => {
  expect((await seedDemo(db)).filter((line) => line.endsWith('created'))).toHaveLength(5);
  expect((await seedDemo(db)).filter((line) => line.endsWith('already there'))).toHaveLength(5);

  const app = createApp(env, createServices(db));
  const seenBy = async (email: string, password: string) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    const { body } = await agent.get('/api/documents').expect(200);
    return Object.fromEntries(
      body.documents.map((d: { title: string; access: string }) => [d.title, d.access]),
    );
  };
  expect(await seenBy('maya@inkwell.example', 'cedar-harbor-9750')).toEqual({
    'Welcome to Inkwell': 'owner',
    'Team meeting notes': 'viewer',
  });
  expect(await seenBy('omar@inkwell.example', 'maple-coral-6378')).toEqual({
    'Welcome to Inkwell': 'editor',
    'Team meeting notes': 'owner',
  });
  expect(await seenBy('lena@inkwell.example', 'lantern-willow-2179')).toEqual({
    'Welcome to Inkwell': 'viewer',
    'Team meeting notes': 'editor',
  });
});
