import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { ada, bob, signUp, testDatabase } from './helpers.js';

const newApp = testDatabase();
const insert = (s: string) => ({ ty: 'is', ibi: 1, s });

type Agent = Awaited<ReturnType<typeof signUp>>;

async function newDocument(agent: Agent, title?: string): Promise<string> {
  const res = await agent.post('/api/documents').send({ title }).expect(201);
  return (res.body as { id: string }).id;
}

const save = (agent: Agent, id: string, baseRevision: number, texts: string[], sessionId = 's') =>
  agent
    .post(`/api/documents/${id}/save`)
    .send({ sessionId, baseRevision, bundles: texts.map((text) => [insert(text)]) });

describe('documents', () => {
  it('need someone signed in', async () => {
    expect((await request(newApp()).get('/api/documents')).status).toBe(401);
  });

  it('are created, renamed, listed and deleted', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    await agent.patch(`/api/documents/${id}`).send({ title: ' Plans ' }).expect(200);

    expect((await agent.get('/api/documents')).body.documents).toMatchObject([
      { id, title: 'Plans', thumbnailAt: null },
    ]);
    await agent.delete(`/api/documents/${id}`).expect(204);
    expect((await agent.get('/api/documents')).body.documents).toEqual([]);
    await agent.get(`/api/documents/${id}`).expect(404);
  });

  it('refuse a title that is empty or too long', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    for (const title of ['   ', 'x'.repeat(201)]) {
      await agent.patch(`/api/documents/${id}`).send({ title }).expect(400);
    }
  });

  it('reopen with their formatting: the snapshot, then the edits after it', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    const bold = { ty: 'as', st: 'text', si: 1, ei: 5, sm: { bold: true } };
    await agent
      .post(`/api/documents/${id}/save`)
      .send({ sessionId: 's', baseRevision: 0, bundles: [[insert('Hello')], [bold]] })
      .expect(200, { revisions: [1, 2] });
    const snapshot = { chunk: [insert('Hello')] };
    await agent
      .put(`/api/documents/${id}/snapshot`)
      .send({ revision: 1, snapshot })
      .expect(200, { saved: true });

    expect((await agent.get(`/api/documents/${id}`)).body).toMatchObject({
      revision: 2,
      snapshot,
      snapshotRevision: 1,
      operations: [{ revision: 2, ops: [bold], userName: 'Ada Lovelace' }],
    });
  });

  it('keep only snapshots of revisions that were saved, and never an older one', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    await save(agent, id, 0, ['a', 'b']).expect(200);
    const put = async (revision: number) =>
      (await agent.put(`/api/documents/${id}/snapshot`).send({ revision, snapshot: {} })).body;

    expect(await put(3)).toEqual({ saved: false });
    expect(await put(2)).toEqual({ saved: true });
    expect(await put(1)).toEqual({ saved: false });
  });

  it('refuse a save based on an old revision, and say what changed since', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    await save(agent, id, 0, ['first'], 'tab-1').expect(200);
    await save(agent, id, 0, ['second'], 'tab-2').expect(409, { revision: 1 });

    const changes = await agent.get(`/api/documents/${id}/changes?since=0`).expect(200);
    expect(changes.body.operations).toMatchObject([
      { revision: 1, sessionId: 'tab-1', ops: [insert('first')] },
    ]);
    const none = await agent.get(`/api/documents/${id}/changes?since=1`).expect(200);
    expect(none.body).toMatchObject({ title: 'Untitled document', operations: [] });
  });

  it('let exactly one of many simultaneous saves through', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    const results = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((text) => save(agent, id, 0, [text], text)),
    );

    expect(results.map((res) => res.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect((await agent.get(`/api/documents/${id}`)).body.operations).toHaveLength(1);
  });

  it('record who made each change from the session, not from what the client says', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    await agent
      .post(`/api/documents/${id}/save`)
      .send({ sessionId: 's', userName: 'Someone else', baseRevision: 0, bundles: [[]] })
      .expect(200);

    const { operations } = (await agent.get(`/api/documents/${id}`)).body;
    expect(operations).toMatchObject([{ userName: 'Ada Lovelace' }]);
  });

  it('keep a thumbnail', async () => {
    const agent = await signUp(newApp(), ada);
    const id = await newDocument(agent);
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255]);
    const put = () => agent.put(`/api/documents/${id}/thumbnail`).set('Content-Type', 'image/png');
    await put().send(image).expect(204);

    const res = await agent.get(`/api/documents/${id}/thumbnail`).expect(200);
    expect(Buffer.compare(res.body as Buffer, image)).toBe(0);
  });

  it('are hidden from everyone they are not shared with', async () => {
    const app = newApp();
    const adas = await signUp(app, ada);
    const bobs = await signUp(app, bob);
    const id = await newDocument(adas, 'Private');
    const url = `/api/documents/${id}`;

    expect((await bobs.get('/api/documents')).body.documents).toEqual([]);
    for (const res of [
      await bobs.get(url),
      await bobs.get(`${url}/changes?since=0`),
      await bobs.get(`${url}/thumbnail`),
      await bobs.patch(url).send({ title: 'Mine' }),
      await bobs.put(`${url}/snapshot`).send({ revision: 1, snapshot: {} }),
      await save(bobs, id, 0, ['x']),
      await bobs.delete(url),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await adas.get(url)).body).toMatchObject({ title: 'Private', revision: 0 });
  });
});
