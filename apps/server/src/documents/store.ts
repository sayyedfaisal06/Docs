import { randomBytes } from 'node:crypto';

import type { Database } from '../db/database.js';
import type { Access, Role } from './access.js';

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** When its thumbnail (a picture of its first page, for the home page) was saved, if it has one. */
  thumbnailAt: number | null;
}

/** A document as someone's home page lists it. */
export interface ListedDocument extends DocumentSummary {
  /** What they may do with it. */
  access: Access;
  ownerName: string;
  /** Someone besides its owner has access. */
  shared: boolean;
}

/** Who has access to a document. */
export interface Sharing {
  owner: { id: string; name: string; email: string };
  people: { id: string; name: string; email: string; role: Role }[];
}

export interface Document extends DocumentSummary {
  /** The account it belongs to. */
  ownerId: string;
  /** Names its live channel; unguessable, and told only to those who may open the document. */
  channelKey: string;
  /** The latest revision: each saved bundle of edits gets the next one. */
  revision: number;
  /** The document at `snapshotRevision` (JSON text, as the client sent it), or null if none yet. */
  snapshot: string | null;
  snapshotRevision: number;
}

export type DocumentHead = Pick<Document, 'title' | 'revision' | 'channelKey'>;

/** A saved bundle of edits (the client's mutations, stored as JSON text). */
export interface DocumentOperation {
  revision: number;
  sessionId: string;
  userId: string;
  userName: string;
  ops: string;
  createdAt: number;
}

/** The summary columns, from `documents d LEFT JOIN document_thumbnails t`. */
const SUMMARY_COLUMNS = `d.id, d.title, d.created_at AS "createdAt", d.updated_at AS "updatedAt",
  t.updated_at AS "thumbnailAt"`;

/** Long, random and URL-safe. */
const randomId = () => randomBytes(24).toString('base64url');

/**
 * Documents and their edit history, in Postgres. The server doesn't read documents: it orders the
 * clients' mutations into revisions and keeps the snapshots they upload.
 */
export class DocumentStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The documents someone owns and those shared with them, latest first. */
  list(userId: string): Promise<ListedDocument[]> {
    return this.#db.query(
      `SELECT ${SUMMARY_COLUMNS}, u.name AS "ownerName", COALESCE(s.role, 'owner') AS access,
              EXISTS (SELECT 1 FROM document_shares WHERE document_id = d.id) AS shared
       FROM documents d
       JOIN users u ON u.id = d.owner_id
       LEFT JOIN document_shares s ON s.document_id = d.id AND s.user_id = $1
       LEFT JOIN document_thumbnails t ON t.document_id = d.id
       WHERE d.id IN (
         SELECT id FROM documents WHERE owner_id = $1
         UNION ALL
         SELECT document_id FROM document_shares WHERE user_id = $1
       )
       ORDER BY d.updated_at DESC`,
      [userId],
    );
  }

  /** What someone may do with a document: null for nothing, or if there's no such document. */
  async access(id: string, userId: string): Promise<Access | null> {
    const [row] = await this.#db.query<{ access: Access | null }>(
      `SELECT CASE WHEN d.owner_id = $2 THEN 'owner' ELSE s.role END AS access
       FROM documents d
       LEFT JOIN document_shares s ON s.document_id = d.id AND s.user_id = $2
       WHERE d.id = $1`,
      [id, userId],
    );
    return row?.access ?? null;
  }

  async sharing(id: string): Promise<Sharing | undefined> {
    const [owner] = await this.#db.query<Sharing['owner']>(
      `SELECT u.id, u.name, u.email FROM documents d JOIN users u ON u.id = d.owner_id
       WHERE d.id = $1`,
      [id],
    );
    if (!owner) return undefined;
    const people = await this.#db.query<Sharing['people'][number]>(
      `SELECT u.id, u.name, u.email, s.role
       FROM document_shares s JOIN users u ON u.id = s.user_id
       WHERE s.document_id = $1 ORDER BY s.created_at, u.email`,
      [id],
    );
    return { owner, people };
  }

  /** Shares a document with an account, or changes its role. */
  async share(id: string, userId: string, role: Role): Promise<void> {
    await this.#db.query(
      `INSERT INTO document_shares (document_id, user_id, role, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (document_id, user_id) DO UPDATE SET role = excluded.role`,
      [id, userId, role, Date.now()],
    );
  }

  /**
   * Takes someone's access away. The document's live channel is renamed in the same statement, as
   * they know its name and could go on listening to who's here; the others are told the new one.
   */
  async unshare(id: string, userId: string): Promise<boolean> {
    const rows = await this.#db.query(
      `WITH removed AS (
         DELETE FROM document_shares WHERE document_id = $1 AND user_id = $2 RETURNING document_id
       )
       UPDATE documents SET channel_key = $3 FROM removed
       WHERE documents.id = removed.document_id RETURNING documents.id`,
      [id, userId, randomId()],
    );
    return rows.length > 0;
  }

  async create(title: string, ownerId: string): Promise<DocumentSummary> {
    const now = Date.now();
    const id = randomId();
    await this.#db.query(
      `INSERT INTO documents (id, title, owner_id, channel_key, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $5)`,
      [id, title, ownerId, randomId(), now],
    );
    return { id, title, createdAt: now, updatedAt: now, thumbnailAt: null };
  }

  async get(id: string): Promise<Document | undefined> {
    const [document] = await this.#db.query<Document>(
      `SELECT ${SUMMARY_COLUMNS}, d.owner_id AS "ownerId", d.channel_key AS "channelKey",
              d.revision, d.snapshot, d.snapshot_revision AS "snapshotRevision"
       FROM documents d LEFT JOIN document_thumbnails t ON t.document_id = d.id
       WHERE d.id = $1`,
      [id],
    );
    return document;
  }

  /** A document's title, latest revision and channel: enough to tell whether anything changed. */
  async head(id: string): Promise<DocumentHead | undefined> {
    const [head] = await this.#db.query<DocumentHead>(
      'SELECT title, revision, channel_key AS "channelKey" FROM documents WHERE id = $1',
      [id],
    );
    return head;
  }

  async rename(id: string, title: string): Promise<boolean> {
    const rows = await this.#db.query(
      'UPDATE documents SET title = $2, updated_at = $3 WHERE id = $1 RETURNING id',
      [id, title, Date.now()],
    );
    return rows.length > 0;
  }

  async remove(id: string): Promise<boolean> {
    const rows = await this.#db.query('DELETE FROM documents WHERE id = $1 RETURNING id', [id]);
    return rows.length > 0;
  }

  /** Keeps a document's thumbnail (a PNG the client draws), replacing any before. */
  async saveThumbnail(id: string, image: Uint8Array): Promise<void> {
    await this.#db.query(
      `INSERT INTO document_thumbnails (document_id, image, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (document_id)
       DO UPDATE SET image = excluded.image, updated_at = excluded.updated_at`,
      [id, image, Date.now()],
    );
  }

  async thumbnail(id: string): Promise<Uint8Array | undefined> {
    const [row] = await this.#db.query<{ image: Uint8Array }>(
      'SELECT image FROM document_thumbnails WHERE document_id = $1',
      [id],
    );
    return row?.image;
  }

  /** Edits saved after `revision`, in order. */
  operationsSince(id: string, revision: number): Promise<DocumentOperation[]> {
    return this.#db.query(
      `SELECT revision, session_id AS "sessionId", user_id AS "userId", user_name AS "userName",
              ops, created_at AS "createdAt"
       FROM document_operations WHERE document_id = $1 AND revision > $2 ORDER BY revision`,
      [id, revision],
    );
  }

  /**
   * Saves bundles of edits made on top of `baseRevision`, one revision each. If anyone saved since
   * (`baseRevision` isn't the latest), nothing is saved: the client must catch up, transform its
   * edits past the new ones and send them again.
   *
   * It's one statement, so it's atomic across server instances: of two saves on the same revision,
   * the second waits for the first's row lock, then finds the revision moved on and saves nothing.
   */
  async append(
    id: string,
    baseRevision: number,
    bundles: string[],
    author: { sessionId: string; userId: string; userName: string },
  ): Promise<{ revisions: number[] } | { conflict: number } | undefined> {
    const rows = await this.#db.query<{ revision: number }>(
      `WITH saved AS (
         UPDATE documents SET revision = revision + cardinality($3::text[]), updated_at = $4
         WHERE id = $1 AND revision = $2::int
         RETURNING id
       )
       INSERT INTO document_operations
         (document_id, revision, session_id, user_id, user_name, ops, created_at)
       SELECT saved.id, $2::int + bundle.position::int, $5, $6, $7, bundle.ops, $4
       FROM saved, unnest($3::text[]) WITH ORDINALITY AS bundle(ops, position)
       RETURNING revision`,
      [id, baseRevision, bundles, Date.now(), author.sessionId, author.userId, author.userName],
    );
    if (rows.length > 0) {
      return { revisions: rows.map(({ revision }) => revision).sort((a, b) => a - b) };
    }
    const head = await this.head(id);
    return head && { conflict: head.revision };
  }

  /** Keeps a snapshot of the document at `revision` (newer than the one kept, and saved). */
  async saveSnapshot(id: string, revision: number, snapshot: string): Promise<boolean> {
    const rows = await this.#db.query(
      `UPDATE documents SET snapshot = $3, snapshot_revision = $2
       WHERE id = $1 AND snapshot_revision < $2 AND revision >= $2 RETURNING id`,
      [id, revision, snapshot],
    );
    return rows.length > 0;
  }
}
