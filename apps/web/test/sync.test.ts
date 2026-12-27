import type { User } from '@inkwell/ui/user';
import { AxiosError } from 'axios';
import type { AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mutation } from '../src/editor/mutations.ts';
import type { SavedChanges } from '../src/lib/documents.ts';
import type { LiveHandlers, LiveSession, PresenceSelection } from '../src/lib/live.ts';
import { SyncClient } from '../src/lib/sync.ts';

/** Two people editing one document: real editors and sync, with a server and live channel here. */

class Server {
  operations: SavedChanges[] = [];
  /** Saves the next one, but its reply never arrives. */
  loseNextReply = false;
  access: 'editor' | 'viewer' = 'editor';

  save(body: { sessionId: string; baseRevision: number; bundles: Mutation[][] }) {
    if (this.access === 'viewer') throw failure(403, {});
    if (body.baseRevision !== this.operations.length) {
      throw failure(409, { revision: this.operations.length });
    }
    const revisions = body.bundles.map((ops) => {
      const revision = this.operations.length + 1;
      this.operations.push({
        revision,
        sessionId: body.sessionId,
        userId: body.sessionId,
        userName: 'Someone',
        ops: structuredClone(ops),
        createdAt: 0,
      });
      return revision;
    });
    if (this.loseNextReply) {
      this.loseNextReply = false;
      throw new AxiosError('Network Error', 'ERR_NETWORK');
    }
    return { revisions };
  }

  since(revision: number) {
    return {
      title: 'Test',
      access: this.access,
      channelKey: 'key',
      operations: structuredClone(this.operations.slice(revision)),
    };
  }
}

function failure(status: number, data: object) {
  return new AxiosError('Refused', '', undefined, undefined, { status, data } as AxiosResponse);
}

/** The live channel. "Changed" messages can be held back, as if slow or lost. */
class Channel {
  readonly members = new Map<string, { session: LiveSession; handlers: LiveHandlers }>();
  holdChanged = false;

  others(sessionId: string) {
    return [...this.members.values()].filter((m) => m.session.sessionId !== sessionId);
  }

  join(session: LiveSession, handlers: LiveHandlers) {
    this.members.set(session.sessionId, { session, handlers });
    queueMicrotask(() => {
      handlers.onConnected(true);
      for (const m of this.members.values()) {
        m.handlers.onSessions(this.others(m.session.sessionId).map((o) => o.session));
      }
    });
    return {
      changed: () => {
        if (this.holdChanged) return;
        for (const m of this.others(session.sessionId)) m.handlers.onChanged();
      },
      select: (selection: PresenceSelection) => {
        for (const m of this.others(session.sessionId)) m.handlers.onSelection(session, selection);
      },
      close: () => void this.members.delete(session.sessionId),
    };
  }
}

const world = vi.hoisted(() => {
  // Text isn't measured here, but the editor's modules want a canvas when they load.
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  return { server: null as unknown, channel: null as unknown };
});
const server = () => world.server as Server;
const channel = () => world.channel as Channel;

vi.mock('@inkwell/ui/api', () => ({
  api: {
    post: async (_url: string, body: Parameters<Server['save']>[0]) => ({
      data: server().save(structuredClone(body)),
    }),
    get: async (_url: string, { params }: { params: { since: number } }) => ({
      data: server().since(params.since),
    }),
    put: async () => ({ data: {} }),
  },
}));
vi.mock('../src/lib/live.ts', () => ({
  openLiveChannel: (_key: string, session: LiveSession, handlers: LiveHandlers) =>
    channel().join(session, handlers),
}));
vi.mock('../src/editor/render.ts', () => ({ firstPageThumbnail: async () => null }));

const clients: SyncClient[] = [];

function open(name: string): SyncClient {
  const client = new SyncClient(
    {
      id: 'doc',
      title: 'Test',
      createdAt: 0,
      updatedAt: 0,
      thumbnailAt: 0,
      revision: server().operations.length,
      access: 'editor',
      channelKey: 'key',
      snapshot: null,
      snapshotRevision: 0,
      operations: server().since(0).operations,
    },
    { id: name, name } as User,
  );
  client.start();
  clients.push(client);
  return client;
}

const text = (client: SyncClient) => client.editor.model.text.slice(1, -1);
const caret = (client: SyncClient, position: number) =>
  client.editor.setSelection({ anchor: position, focus: position });
/** Long enough for saves, messages and retries. */
const settle = (ms = 3_000) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  world.server = new Server();
  world.channel = new Channel();
});
afterEach(async () => {
  for (const client of clients.splice(0)) client.stop();
  await settle(100);
  vi.useRealTimers();
});

describe('saving', () => {
  it('keeps text typed after a save whose reply was lost, once', async () => {
    const maya = open('maya');
    await settle();
    server().loseNextReply = true;
    maya.editor.insertText('Hello');
    await settle(300);
    expect(maya.getState().status).toBe('offline');
    maya.editor.insertText(' world');
    await settle();

    expect(text(maya)).toBe('Hello world');
    expect(maya.getState().status).toBe('saved');
    // What anyone opening it now gets.
    expect(text(open('omar'))).toBe('Hello world');
  });

  it('drops what can’t be saved once someone may only view', async () => {
    const maya = open('maya');
    await settle();
    server().access = 'viewer';
    maya.editor.insertText('Too late');
    await settle();
    expect(maya.getState().access).toBe('viewer');
    expect(maya.editor.readOnly).toBe(true);
    expect(server().operations).toEqual([]);
  });
});

describe('editing together', () => {
  it('gives everyone the same document when they type at the same moment', async () => {
    const maya = open('maya');
    const omar = open('omar');
    maya.editor.insertText('The cat');
    await settle();
    caret(maya, 1);
    maya.editor.insertText('Look: ');
    caret(omar, 8);
    omar.editor.insertText(' sat');
    await settle();
    expect(text(maya)).toBe('Look: The cat sat');
    expect(text(omar)).toBe('Look: The cat sat');
  });

  it('ends the same after many random edits, with replies lost and messages held back', async () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    const people = [open('maya'), open('omar'), open('lena')];
    for (let i = 0; i < 200; i++) {
      const { editor } = people[random(people.length)];
      const last = editor.model.length - 1;
      editor.setSelection({ anchor: 1 + random(last), focus: 1 + random(last) });
      const action = random(5);
      if (action < 2) editor.insertText('abcdef'.slice(random(5)));
      else if (action === 2) editor.insertParagraph();
      else if (action === 3) editor.toggleTextStyle('bold');
      else editor.deleteBackward('char');
      if (random(10) === 0) server().loseNextReply = true;
      channel().holdChanged = random(3) === 0;
      await settle(random(300));
    }
    channel().holdChanged = false;
    await settle(60_000);
    const [first, ...rest] = people.map((p) => p.editor.model.toSnapshot());
    for (const other of rest) expect(other).toEqual(first);
    expect(open('reader').editor.model.toSnapshot()).toEqual(first);
    expect(text(people[0]).length).toBeGreaterThan(0);
  });
});

describe('others’ cursors', () => {
  const cursor = (client: SyncClient) => client.editor.collaborators[0]?.focus;

  it('waits for the text a cursor is in, rather than showing it in the wrong place', async () => {
    const maya = open('maya');
    const omar = open('omar');
    await settle();
    // Omar hears where Maya's cursor is before he has the text it's after.
    channel().holdChanged = true;
    maya.editor.insertText('Hello there');
    await settle(1_000);
    expect(text(omar)).toBe('');
    expect(cursor(omar)).toBe(1);
    // He reads it on his next check.
    await settle(16_000);
    expect(text(omar)).toBe('Hello there');
    expect(cursor(omar)).toBe(12);
  });

  it('places a cursor past text typed here that isn’t saved yet', async () => {
    const maya = open('maya');
    const omar = open('omar');
    maya.editor.insertText('Hello');
    await settle();
    caret(omar, 1);
    await settle();
    caret(maya, 4);
    await settle(240);
    // Typed just before Maya's cursor arrives, and saved after.
    omar.editor.insertText('Oh! ');
    await settle(20);
    expect(omar.getState().status).toBe('saving');
    expect(cursor(omar)).toBe(8);
    await settle();
    expect(cursor(omar)).toBe(8);
  });
});
