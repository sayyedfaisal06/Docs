import { api } from '@inkwell/ui/api';

import type { DocumentSnapshot, Mutation } from '../editor/mutations.ts';

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** When its picture for the home page was saved, if it has one (see thumbnailUrl). */
  thumbnailAt: number | null;
}

/** What someone a document is shared with may do with it. */
export type Role = 'viewer' | 'editor';
export type Access = Role | 'owner';

/** A document as the home page lists it. */
export interface ListedDocument extends DocumentSummary {
  /** What the account signed in here may do with it. */
  access: Access;
  ownerName: string;
  /** Someone besides its owner has access. */
  shared: boolean;
}

export interface SharedPerson {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/** Who has access to a document. */
export interface Sharing {
  owner: { id: string; name: string; email: string };
  people: SharedPerson[];
}

/** A bundle of changes as the server saved it: one revision. */
export interface SavedChanges {
  revision: number;
  sessionId: string;
  userId: string;
  userName: string;
  ops: Mutation[];
  createdAt: number;
}

/** A document as loaded: its latest snapshot and the changes saved since. */
export interface LoadedDocument extends DocumentSummary {
  revision: number;
  access: Access;
  /** Names the document's live channel (see live.ts). */
  channelKey: string;
  snapshot: DocumentSnapshot | null;
  snapshotRevision: number;
  operations: SavedChanges[];
}

const base = '/api/documents';

export async function listDocuments(): Promise<ListedDocument[]> {
  const { data } = await api.get<{ documents: ListedDocument[] }>(base);
  return data.documents;
}

export async function createDocument(title?: string): Promise<DocumentSummary> {
  const { data } = await api.post<DocumentSummary>(base, { title });
  return data;
}

/** A new document with content: `ops` fill an empty one, as its first revision. */
export async function createDocumentWith(title: string, ops: Mutation[]): Promise<DocumentSummary> {
  const document = await createDocument(title);
  try {
    await api.post(`${base}/${encodeURIComponent(document.id)}/save`, {
      sessionId: 'import',
      baseRevision: 0,
      bundles: [ops],
    });
  } catch (error) {
    // Don't leave an empty document behind.
    await deleteDocument(document.id).catch(() => {});
    throw error;
  }
  return document;
}

export async function loadDocument(id: string): Promise<LoadedDocument> {
  const { data } = await api.get<LoadedDocument>(`${base}/${encodeURIComponent(id)}`);
  return data;
}

/** The document's title, our access and its live channel now, and the changes saved since. */
export interface LoadedChanges {
  title: string;
  access: Access;
  channelKey: string;
  operations: SavedChanges[];
}

/** What changed after revision `since`. */
export async function loadChanges(id: string, since: number): Promise<LoadedChanges> {
  const { data } = await api.get<LoadedChanges>(`${base}/${encodeURIComponent(id)}/changes`, {
    params: { since },
  });
  return data;
}

export async function renameDocument(id: string, title: string): Promise<void> {
  await api.patch(`${base}/${encodeURIComponent(id)}`, { title });
}

export async function deleteDocument(id: string): Promise<void> {
  await api.delete(`${base}/${encodeURIComponent(id)}`);
}

const sharingUrl = (id: string) => `${base}/${encodeURIComponent(id)}/sharing`;

export async function getSharing(id: string): Promise<Sharing> {
  const { data } = await api.get<Sharing>(sharingUrl(id));
  return data;
}

/** Shares a document with an account, or changes its role. */
export async function sharePerson(id: string, email: string, role: Role): Promise<void> {
  await api.post(sharingUrl(id), { email, role });
}

/** Takes someone's access away (or, for ourselves, gives it up). */
export async function unsharePerson(id: string, userId: string): Promise<void> {
  await api.delete(`${sharingUrl(id)}/${encodeURIComponent(userId)}`);
}

/** The picture of a document's first page for its card (the time makes a new picture a new URL). */
export function thumbnailUrl(document: DocumentSummary): string | null {
  if (document.thumbnailAt === null) return null;
  const id = encodeURIComponent(document.id);
  return `${base}/${id}/thumbnail?v=${document.thumbnailAt}`;
}
