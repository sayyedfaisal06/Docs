import express, { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';

import type { UserStore } from '../auth/users.js';
import { allows, ROLES } from '../documents/access.js';
import type { Access } from '../documents/access.js';
import type { DocumentOperation, DocumentStore } from '../documents/store.js';
import { emailSchema } from '../lib/email.js';
import { HttpError } from '../lib/http-error.js';
import { userOf } from '../middleware/auth.js';

const titleSchema = z.string().trim().min(1).max(200);
const saveSchema = z.object({
  /** The browser tab saving (its user is the signed-in one). */
  sessionId: z.string().min(1).max(100),
  baseRevision: z.number().int().min(0),
  /** Each bundle is a list of the client's mutations; the server stores them as they are. */
  bundles: z.array(z.array(z.unknown())).min(1).max(100),
});
const sinceSchema = z.object({ since: z.coerce.number().int().min(0) });
const snapshotSchema = z.object({
  revision: z.number().int().min(1),
  snapshot: z.record(z.string(), z.unknown()),
});
const shareSchema = z.object({ email: z.string(), role: z.enum(ROLES) });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new HttpError(400, z.prettifyError(result.error), 'INVALID_BODY');
  }
  return result.data;
}

/** A saved bundle as sent to clients (its mutations parsed back from JSON). */
function changes(operation: DocumentOperation) {
  const { ops, ...rest } = operation;
  return { ...rest, ops: JSON.parse(ops) as unknown };
}

/**
 * Documents: list, create, rename and delete them; load one (its latest snapshot and the edits
 * since); save edits (ordered into revisions); catch up on others' edits; snapshots and
 * thumbnails; and sharing. Behind requireUser: each account reaches only its own documents and
 * those shared with it (others are "not found"). Viewers read, editors also change the document,
 * and only its owner shares or deletes it.
 *
 * The server holds no connections open, so any number of instances can run. Browsers tell each
 * other that something changed over a Supabase Realtime channel, then read it from here, where
 * access is checked.
 */
export function createDocumentsRouter(store: DocumentStore, users: UserStore) {
  const router = Router();
  const notFound = () => new HttpError(404, 'Document not found', 'NOT_FOUND');

  // Every route for one document needs some access to it; those that need more than viewing say so.
  router.param('id', (_req, res, next, id: string) => {
    store.access(id, userOf(res).id).then((access) => {
      res.locals.access = access;
      next(access ? undefined : notFound());
    }, next);
  });
  const accessOf = (res: Response) => res.locals.access as Access;
  const need = (res: Response, needed: Access) => {
    if (allows(accessOf(res), needed)) return;
    throw new HttpError(
      403,
      needed === 'owner' ? 'Only the owner can do this' : 'You can only view this document',
      'FORBIDDEN',
    );
  };

  router.get('/', async (_req, res) => {
    res.json({ documents: await store.list(userOf(res).id) });
  });

  router.post('/', async (req, res) => {
    const { title } = parse(z.object({ title: titleSchema.optional() }), req.body ?? {});
    res.status(201).json(await store.create(title ?? 'Untitled document', userOf(res).id));
  });

  router.get('/:id', async (req, res) => {
    const document = await store.get(req.params.id);
    if (!document) throw notFound();
    const operations = await store.operationsSince(document.id, document.snapshotRevision);
    const { snapshot, ownerId: _ownerId, ...rest } = document;
    res.json({
      ...rest,
      access: accessOf(res),
      // An edit saved between the two reads is in the operations already.
      revision: operations.at(-1)?.revision ?? document.revision,
      snapshot: snapshot === null ? null : (JSON.parse(snapshot) as unknown),
      operations: operations.map(changes),
    });
  });

  // What changed after revision `since`, for a browser with the document open.
  router.get('/:id/changes', async (req, res) => {
    const { since } = parse(sinceSchema, req.query);
    const head = await store.head(req.params.id);
    if (!head) throw notFound();
    const operations =
      head.revision > since ? await store.operationsSince(req.params.id, since) : [];
    res.json({
      title: head.title,
      // Either may have changed since the document was opened.
      access: accessOf(res),
      channelKey: head.channelKey,
      operations: operations.map(changes),
    });
  });

  router.patch('/:id', async (req, res) => {
    need(res, 'editor');
    const { title } = parse(z.object({ title: titleSchema }), req.body);
    if (!(await store.rename(req.params.id, title))) throw notFound();
    res.json({ id: req.params.id, title });
  });

  router.delete('/:id', async (req, res) => {
    need(res, 'owner');
    if (!(await store.remove(req.params.id))) throw notFound();
    res.status(204).end();
  });

  router.post('/:id/save', async (req, res) => {
    need(res, 'editor');
    const body = parse(saveSchema, req.body);
    const user = userOf(res);
    const result = await store.append(
      req.params.id,
      body.baseRevision,
      body.bundles.map((bundle) => JSON.stringify(bundle)),
      { sessionId: body.sessionId, userId: user.id, userName: user.name },
    );
    if (!result) throw notFound();
    if ('conflict' in result) {
      // Someone saved first: the client catches up, transforms its edits past theirs and sends
      // them again.
      res.status(409).json({ revision: result.conflict });
      return;
    }
    res.json(result);
  });

  router.put('/:id/snapshot', async (req, res) => {
    need(res, 'editor');
    const body = parse(snapshotSchema, req.body);
    const snapshot = JSON.stringify(body.snapshot);
    res.json({ saved: await store.saveSnapshot(req.params.id, body.revision, snapshot) });
  });

  // The picture on the document's card on the home page, drawn by a client.
  router.put(
    '/:id/thumbnail',
    express.raw({ type: 'image/png', limit: '1mb' }),
    async (req, res) => {
      need(res, 'editor');
      const image: unknown = req.body;
      if (!Buffer.isBuffer(image) || image.length === 0) {
        throw new HttpError(400, 'Send the thumbnail as image/png', 'INVALID_BODY');
      }
      await store.saveThumbnail(req.params.id, image);
      res.status(204).end();
    },
  );

  router.get('/:id/thumbnail', async (req, res) => {
    const image = await store.thumbnail(req.params.id);
    if (!image) throw new HttpError(404, 'Thumbnail not found', 'NOT_FOUND');
    res.set({
      'Content-Type': 'image/png',
      // A new picture gets a new URL.
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
    res.send(Buffer.from(image));
  });

  // Editors see who has access (with their emails); only the owner changes it.
  router.get('/:id/sharing', async (req, res) => {
    need(res, 'editor');
    const sharing = await store.sharing(req.params.id);
    if (!sharing) throw notFound();
    res.json(sharing);
  });

  /**
   * Shares with someone, or changes their role. Only with accounts that exist: emails aren't
   * verified, so access waiting for an address would go to whoever signed up with it first.
   */
  router.post('/:id/sharing', async (req, res) => {
    need(res, 'owner');
    const body = parse(shareSchema, req.body);
    const email = emailSchema.safeParse(body.email);
    if (!email.success) throw new HttpError(400, 'Enter a valid email address', 'INVALID_BODY');
    const person = await users.byEmail(email.data);
    if (!person) {
      throw new HttpError(
        404,
        `No one has an account with ${email.data}. Ask them to sign up first.`,
        'NO_ACCOUNT',
      );
    }
    if (person.id === userOf(res).id) {
      throw new HttpError(400, 'You already own this document', 'INVALID_BODY');
    }
    await store.share(req.params.id, person.id, body.role);
    res.json(await store.sharing(req.params.id));
  });

  // The owner takes someone's access away, or someone gives up their own.
  router.delete('/:id/sharing/:userId', async (req, res) => {
    if (req.params.userId !== userOf(res).id) need(res, 'owner');
    if (!(await store.unshare(req.params.id, req.params.userId))) {
      throw new HttpError(404, "It isn't shared with them", 'NOT_FOUND');
    }
    res.status(204).end();
  });

  return router;
}
