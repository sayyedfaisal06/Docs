import { describe, expect, it } from 'vitest';

import { ada, bob, cleo, signUp, testDatabase } from './helpers.js';

const newApp = testDatabase();
type Agent = Awaited<ReturnType<typeof signUp>>;
type Role = 'viewer' | 'editor';

/** Ada's document, with Bob and Cleo signed up too. */
async function setUp() {
  const app = newApp();
  const adas = await signUp(app, ada);
  const bobs = await signUp(app, bob);
  const cleos = await signUp(app, cleo);
  const { body } = await adas.post('/api/documents').send({ title: 'Plans' }).expect(201);
  const url = `/api/documents/${(body as { id: string }).id}`;
  const share = (email: string, role: Role, by: Agent = adas) =>
    by.post(`${url}/sharing`).send({ email, role });
  return { adas, bobs, cleos, url, share };
}

const idOf = async (agent: Agent) =>
  ((await agent.get('/api/auth/me')).body as { user: { id: string } }).user.id;

const save = (agent: Agent, url: string, baseRevision = 0) =>
  agent
    .post(`${url}/save`)
    .send({ sessionId: 's', baseRevision, bundles: [[{ ty: 'is', ibi: 1, s: 'Hi' }]] });

/** Every way to change a document's content. */
const writes = (agent: Agent, url: string) => [
  save(agent, url),
  agent.patch(url).send({ title: 'Changed' }),
  agent.put(`${url}/snapshot`).send({ revision: 1, snapshot: {} }),
  agent
    .put(`${url}/thumbnail`)
    .set('Content-Type', 'image/png')
    .send(Buffer.from([1])),
];

describe('sharing', () => {
  it('lists a document for both, as owned by one and shared with the other', async () => {
    const { adas, bobs, share } = await setUp();
    expect((await adas.get('/api/documents')).body.documents).toMatchObject([
      { title: 'Plans', access: 'owner', shared: false },
    ]);
    await share(' BOB@example.com ', 'viewer').expect(200);

    expect((await adas.get('/api/documents')).body.documents).toMatchObject([
      { title: 'Plans', access: 'owner', ownerName: 'Ada Lovelace', shared: true },
    ]);
    expect((await bobs.get('/api/documents')).body.documents).toMatchObject([
      { title: 'Plans', access: 'viewer', ownerName: 'Ada Lovelace' },
    ]);
  });

  it('lets a viewer read but change nothing', async () => {
    const { bobs, url, share } = await setUp();
    await share(bob.email, 'viewer').expect(200);

    expect((await bobs.get(url).expect(200)).body).toMatchObject({ access: 'viewer' });
    await bobs.get(`${url}/changes?since=0`).expect(200);
    for (const write of writes(bobs, url)) await write.expect(403);
    await bobs.get(`${url}/sharing`).expect(403);
    await bobs.delete(url).expect(403);
    expect((await bobs.get(url)).body).toMatchObject({ title: 'Plans', revision: 0 });
  });

  it('lets an editor change the document, but not delete or share it', async () => {
    const { adas, bobs, url, share } = await setUp();
    await share(bob.email, 'editor').expect(200);

    await save(bobs, url).expect(200, { revisions: [1] });
    await bobs.patch(url).send({ title: 'Better plans' }).expect(200);
    expect((await adas.get(url)).body).toMatchObject({
      title: 'Better plans',
      operations: [{ userName: 'Bob' }],
    });

    await bobs.get(`${url}/sharing`).expect(200);
    await share(cleo.email, 'editor', bobs).expect(403);
    await share(bob.email, 'viewer', bobs).expect(403);
    await bobs.delete(`${url}/sharing/${await idOf(adas)}`).expect(403);
    await bobs.delete(url).expect(403);
  });

  it('applies a changed role at once', async () => {
    const { bobs, url, share } = await setUp();
    await share(bob.email, 'editor').expect(200);
    const { body } = await share(bob.email, 'viewer').expect(200);

    expect(body.people).toMatchObject([{ email: bob.email, role: 'viewer' }]);
    await save(bobs, url).expect(403);
    expect((await bobs.get(`${url}/changes?since=0`)).body).toMatchObject({ access: 'viewer' });
  });

  it('closes a document to someone removed, and renames its live channel', async () => {
    const { adas, bobs, cleos, url, share } = await setUp();
    await share(bob.email, 'editor').expect(200);
    await share(cleo.email, 'viewer').expect(200);
    const channelKey = async (agent: Agent) =>
      ((await agent.get(`${url}/changes?since=0`)).body as { channelKey: string }).channelKey;
    const before = await channelKey(bobs);
    await adas.delete(`${url}/sharing/${await idOf(bobs)}`).expect(204);

    await bobs.get(url).expect(404);
    await bobs.get(`${url}/changes?since=0`).expect(404);
    for (const write of writes(bobs, url)) await write.expect(404);
    expect((await bobs.get('/api/documents')).body.documents).toEqual([]);
    const after = await channelKey(cleos);
    expect(after).not.toBe(before);
    expect(await channelKey(adas)).toBe(after);
  });

  it('lets someone give up their own access, but no one else’s', async () => {
    const { bobs, cleos, url, share } = await setUp();
    await share(bob.email, 'viewer').expect(200);
    await share(cleo.email, 'viewer').expect(200);

    await bobs.delete(`${url}/sharing/${await idOf(cleos)}`).expect(403);
    await bobs.delete(`${url}/sharing/${await idOf(bobs)}`).expect(204);
    await bobs.get(url).expect(404);
    await cleos.get(url).expect(200);
  });

  it('explains why it can’t share', async () => {
    const { adas, cleos, url, share } = await setUp();
    const tried = async (email: string) => {
      const { status, body } = await share(email, 'viewer');
      return [status, (body as { error: { message: string } }).error.message];
    };
    expect(await tried('nobody@example.com')).toEqual([
      404,
      'No one has an account with nobody@example.com. Ask them to sign up first.',
    ]);
    expect(await tried('bob')).toEqual([400, 'Enter a valid email address']);
    expect(await tried(ada.email)).toEqual([400, 'You already own this document']);
    await adas.post(`${url}/sharing`).send({ email: bob.email, role: 'owner' }).expect(400);
    // Someone without access can't tell the document exists.
    await share(bob.email, 'viewer', cleos).expect(404);
  });
});
