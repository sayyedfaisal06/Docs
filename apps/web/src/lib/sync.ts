import { isAxiosError } from 'axios';
import { api } from '@inkwell/ui/api';
import { colorIndex, PERSON_COLORS } from '@inkwell/ui/user';
import type { User } from '@inkwell/ui/user';

import { Editor } from '../editor/editor.ts';
import { DocModel } from '../editor/model.ts';
import type { Mutation } from '../editor/mutations.ts';
import { firstPageThumbnail } from '../editor/render.ts';
import { transformLists, transformPosition } from '../editor/transform.ts';
import { loadChanges, renameDocument } from './documents.ts';
import type { Access, LoadedDocument, SavedChanges } from './documents.ts';
import { openLiveChannel } from './live.ts';
import type { LiveChannel, LiveSession, PresenceSelection } from './live.ts';

/** Changes made within this long of each other are saved together (Google Docs' 200 ms throttle). */
const SAVE_DELAY_MS = 200;
/** At most this many bundles go in one save (the server's limit). */
const MAX_BUNDLES = 100;
/** Waits between attempts after a failed save, doubling up to the last. */
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/**
 * Others' changes are checked for this often: as the only way to get them without a live channel,
 * and with one in case a message was missed.
 */
const POLL_MS = 2_000;
const LIVE_POLL_MS = 15_000;
/** A snapshot is uploaded after this many revisions, or this long after the last one. */
const SNAPSHOT_REVISIONS = 50;
const SNAPSHOT_MS = 5 * 60 * 1000;
/** Selections are sent at most this often. */
const PRESENCE_MS = 250;
/** The picture on the document's card is this wide (twice the card, for sharp screens). */
const THUMBNAIL_WIDTH = 416;

/** Someone else with the document open (one per browser tab). */
export interface Collaborator {
  sessionId: string;
  user: User;
  color: string;
}

/** "All changes saved", "Saving…", or offline (not connected, or saving failed). */
export type SaveStatus = 'saved' | 'saving' | 'offline';

export interface SyncState {
  title: string;
  /** What we may do with the document: null once it's no longer shared with us (or is gone). */
  access: Access | null;
  status: SaveStatus;
  /** When changes were last all saved (after saving some), for the status after the title. */
  savedAt: number | null;
  collaborators: readonly Collaborator[];
}

/**
 * Keeps a document in step with the server and everyone else who has it open.
 *
 * Changes made here are applied at once and saved in the background, one save at a time, all
 * those made since the last save going as one bundle (one revision). The server orders everyone's
 * bundles into revisions; each session reads the ones it doesn't have when told over the live
 * channel that there are some, or else on its next poll. When someone else's change arrives before
 * ours are saved, it's transformed past ours, and ours past it (OT, with ours keeping priority),
 * then applied; a save sent meanwhile is refused (it was based on an older revision) and sent
 * again, transformed. So every session ends up with the same document.
 */
export class SyncClient {
  readonly editor: Editor;
  readonly documentId: string;
  /** This tab (the same person may have it open in several). */
  readonly sessionId = crypto.randomUUID();
  #user: User;
  /** The last revision applied here. */
  #revision: number;
  #snapshotRevision: number;
  #snapshotAt = Date.now();
  /** The document has a picture for its card on the home page. */
  #hasThumbnail: boolean;
  /** Stopped: a snapshot (and picture) is saved once changes are, for the home page. */
  #closing = false;
  /** Changes made here not yet saved, oldest first, a bundle each. */
  #pending: Mutation[][] = [];
  /**
   * How many of the oldest pending bundles have been sent, so can't change: after a failed save too,
   * since the server may have saved them without us hearing.
   */
  #sent = 0;
  #saving = false;
  /** After a refused save: the revision to catch up to before saving again. */
  #waitFor = 0;
  #saveTimer = 0;
  #retries = 0;
  #failed = false;
  /** A save was refused for want of access: what we have now is on its way. */
  #denied = false;
  #channelKey: string;
  #live: LiveChannel | null = null;
  #liveConnected = false;
  /** Others' cursors in text we don't have yet, by session: shown once it's been read. */
  readonly #heldSelections = new Map<string, [LiveSession, PresenceSelection]>();
  #pollTimer = 0;
  /** Reading others' changes now, and whether to again after (told of more meanwhile). */
  #pulling = false;
  #pullAgain = false;
  /** The server couldn't be reached the last time. */
  #unreachable = false;
  #started = false;
  #sentSelection = '';
  #presenceTimer = 0;
  #state: SyncState;
  readonly #listeners = new Set<() => void>();
  #unsubscribeEditor: (() => void) | null = null;

  constructor(loaded: LoadedDocument, user: User) {
    this.documentId = loaded.id;
    this.#channelKey = loaded.channelKey;
    this.#user = user;
    const model = loaded.snapshot ? DocModel.fromSnapshot(loaded.snapshot) : new DocModel();
    for (const changes of loaded.operations) model.applyAll(changes.ops);
    this.editor = new Editor(model);
    this.#revision = loaded.revision;
    this.#snapshotRevision = loaded.snapshotRevision;
    this.#hasThumbnail = loaded.thumbnailAt !== null;
    this.editor.readOnly = loaded.access === 'viewer';
    this.#state = {
      title: loaded.title,
      access: loaded.access,
      status: 'saved',
      savedAt: null,
      collaborators: [],
    };
  }

  /** Starts saving changes and listening for others'. */
  start() {
    this.#closing = false;
    this.#started = true;
    this.editor.onOps = (ops) => this.#queue(ops);
    this.#unsubscribeEditor = this.editor.subscribe(() => this.#selectionChanged());
    this.#connect();
    this.#schedulePoll();
    document.addEventListener('visibilitychange', this.#onVisibilityChange);
    window.addEventListener('beforeunload', this.#onBeforeUnload);
  }

  stop() {
    this.editor.onOps = null;
    this.#unsubscribeEditor?.();
    this.#unsubscribeEditor = null;
    this.#started = false;
    this.#disconnect();
    clearTimeout(this.#pollTimer);
    clearTimeout(this.#presenceTimer);
    this.#presenceTimer = 0;
    document.removeEventListener('visibilitychange', this.#onVisibilityChange);
    window.removeEventListener('beforeunload', this.#onBeforeUnload);
    // Unsaved changes still go (the request outlives the page's components), then a snapshot and
    // picture of what was left, for the home page.
    clearTimeout(this.#saveTimer);
    this.#closing = true;
    void this.#save().then(() => this.#saveSnapshot(true));
  }

  getState = (): SyncState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Renames the document, for everyone. */
  async rename(title: string) {
    const trimmed = title.trim();
    if (!trimmed || trimmed === this.#state.title) return;
    const before = this.#state.title;
    this.#setState({ title: trimmed });
    try {
      await renameDocument(this.documentId, trimmed);
      this.#live?.changed();
    } catch (error) {
      this.#setState({ title: before });
      throw error;
    }
  }

  /** Who has access was changed here: tells everyone with the document open to look again. */
  sharingChanged() {
    this.#live?.changed();
    void this.#pull();
  }

  /** A new name (the server has it): others see it once the live channel reconnects. */
  setUser(user: User) {
    if (user.name === this.#user.name) return;
    this.#user = user;
    if (this.#started) this.#connect();
  }

  // ---------------------------------------------------------------------------------------------
  // Saving

  #queue(ops: Mutation[]) {
    if (ops.length === 0) return;
    // Everything changed since the last save goes as one bundle, typing run together.
    const last = this.#pending.at(-1);
    if (last && this.#pending.length > this.#sent) {
      for (const op of ops) {
        const previous = last.at(-1);
        if (
          previous?.ty === 'is' &&
          op.ty === 'is' &&
          op.ibi === previous.ibi + previous.s.length
        ) {
          last[last.length - 1] = { ...previous, s: previous.s + op.s };
        } else {
          last.push(op);
        }
      }
    } else {
      this.#pending.push([...ops]);
    }
    this.#update();
    if (!this.#saveTimer)
      this.#saveTimer = window.setTimeout(() => void this.#save(), SAVE_DELAY_MS);
  }

  /** Sends the unsaved changes (unless a save is under way, or waiting to catch up). */
  async #save() {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = 0;
    if (this.#saving || this.#pending.length === 0 || this.#revision < this.#waitFor) return;
    this.#saving = true;
    const bundles = this.#pending.slice(0, MAX_BUNDLES);
    this.#sent = bundles.length;
    let retry = false;
    try {
      const { data } = await api.post<{ revisions: number[] }>(this.#url('/save'), {
        sessionId: this.sessionId,
        baseRevision: this.#revision,
        bundles,
      });
      // A poll may have told us first (then these are already acknowledged).
      for (const revision of data.revisions) this.#acknowledge(revision);
      this.#retries = 0;
      this.#failed = false;
      this.#sent = 0;
      this.#live?.changed();
      // Others' edits may have moved it to a later revision than it was sent with.
      this.#showSelection();
    } catch (error) {
      if (isAxiosError<{ revision: number }>(error) && error.response?.status === 409) {
        // Someone saved first: read their changes, then ours go again.
        this.#waitFor = error.response.data.revision;
      } else if (isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)) {
        this.#denied = true;
      } else {
        this.#failed = true;
        retry = true;
      }
    } finally {
      this.#saving = false;
    }
    this.#update();
    if (this.#denied || this.#revision < this.#waitFor) {
      void this.#pull();
    } else if (retry) {
      const delay = RETRY_MS[Math.min(this.#retries++, RETRY_MS.length - 1)];
      this.#saveTimer = window.setTimeout(() => void this.#save(), delay);
    } else if (this.#pending.length > 0) {
      void this.#save();
    } else {
      void this.#saveSnapshot(this.#closing);
    }
  }

  /** One of this session's bundles was saved as `revision`: it's the oldest unsaved one. */
  #acknowledge(revision: number) {
    if (revision <= this.#revision) return;
    this.#revision = revision;
    this.#pending.shift();
    if (this.#sent > 0) this.#sent--;
  }

  /** Uploads the document as of the last revision, so loading it doesn't replay every change. */
  async #saveSnapshot(force: boolean) {
    if (this.#pending.length > 0 || this.#saving || this.editor.readOnly) return;
    if (this.#revision <= this.#snapshotRevision) {
      // Nothing new to keep, but one without a picture yet gets one.
      if (force && !this.#hasThumbnail) await this.#saveThumbnail().catch(() => {});
      return;
    }
    const due =
      this.#revision - this.#snapshotRevision >= SNAPSHOT_REVISIONS ||
      Date.now() - this.#snapshotAt >= SNAPSHOT_MS;
    if (!force && !due) return;
    const revision = this.#revision;
    this.#snapshotRevision = revision;
    this.#snapshotAt = Date.now();
    try {
      await api.put(this.#url('/snapshot'), {
        revision,
        snapshot: this.editor.model.toSnapshot(),
      });
      await this.#saveThumbnail();
    } catch {
      // Another session or a later save will upload one.
    }
  }

  /** Uploads a picture of the first page, for the document's card on the home page. */
  async #saveThumbnail() {
    this.#hasThumbnail = true;
    const image = await firstPageThumbnail(this.editor.layout, THUMBNAIL_WIDTH);
    if (!image) return;
    await api.put(this.#url('/thumbnail'), image, { headers: { 'Content-Type': 'image/png' } });
  }

  // ---------------------------------------------------------------------------------------------
  // Others' changes and presence

  #connect() {
    this.#disconnect();
    this.#live = openLiveChannel(
      this.#channelKey,
      { sessionId: this.sessionId, user: this.#user },
      {
        onConnected: (connected) => {
          this.#liveConnected = connected;
          if (connected) {
            // Whatever was missed while not connected.
            void this.#pull();
            this.#showSelection();
          } else {
            this.#receiveSessions([]);
          }
          this.#schedulePoll();
        },
        onChanged: () => void this.#pull(),
        onSessions: (sessions) => this.#receiveSessions(sessions),
        onSelection: (session, selection) => this.#receiveSelection(session, selection),
      },
    );
  }

  #disconnect() {
    this.#live?.close();
    this.#live = null;
    this.#liveConnected = false;
    this.#receiveSessions([]);
  }

  #schedulePoll() {
    clearTimeout(this.#pollTimer);
    if (!this.#started) return;
    // A tab in the background catches up when it's looked at (see #onVisibilityChange).
    const slow = this.#liveConnected || document.visibilityState === 'hidden';
    this.#pollTimer = window.setTimeout(() => void this.#pull(), slow ? LIVE_POLL_MS : POLL_MS);
  }

  /** Reads and applies the changes saved since the revision we have. */
  async #pull() {
    if (!this.#started) return;
    if (this.#pulling) {
      this.#pullAgain = true;
      return;
    }
    this.#pulling = true;
    try {
      const changed = await loadChanges(this.documentId, this.#revision);
      this.#unreachable = false;
      this.#receiveAccess(changed.access);
      for (const changes of changed.operations) this.#receive(changes);
      if (changed.title !== this.#state.title) this.#setState({ title: changed.title });
      if (changed.channelKey !== this.#channelKey) {
        // Someone's access was taken away: the rest of us meet on another channel.
        this.#channelKey = changed.channelKey;
        if (this.#started) this.#connect();
      }
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) this.#receiveAccess(null);
      else this.#unreachable = true;
    } finally {
      this.#pulling = false;
    }
    this.#update();
    if (this.#pullAgain) {
      this.#pullAgain = false;
      void this.#pull();
    } else {
      this.#schedulePoll();
    }
  }

  /** What we may do with the document now, which its owner can change while it's open. */
  #receiveAccess(access: Access | null) {
    const denied = this.#denied;
    this.#denied = false;
    const canEdit = access === 'editor' || access === 'owner';
    this.editor.readOnly = !canEdit;
    if (!canEdit && this.#pending.length > 0) {
      // Changes made here can't be saved any more: show the document without them.
      clearTimeout(this.#saveTimer);
      this.#pending = [];
      this.#sent = 0;
      if (access) window.location.reload();
    }
    if (access !== this.#state.access) this.#setState({ access });
    if (canEdit && denied) void this.#save();
  }

  /** Who else is here: newcomers are shown where we are, and the cursors of those gone go. */
  #receiveSessions(sessions: LiveSession[]) {
    const before = new Set(this.#state.collaborators.map((c) => c.sessionId));
    const now = new Set(sessions.map((session) => session.sessionId));
    for (const sessionId of before) {
      if (now.has(sessionId)) continue;
      this.#heldSelections.delete(sessionId);
      this.editor.setCollaborator(sessionId, null);
    }
    if (before.size === 0 && now.size === 0) return;
    this.#setCollaborators(sessions);
    if (sessions.some(({ sessionId }) => !before.has(sessionId))) this.#showSelection();
  }

  /** A saved revision read from the server: ours (now saved) or someone else's to apply. */
  #receive(changes: SavedChanges) {
    if (changes.revision <= this.#revision) return;
    if (changes.sessionId === this.sessionId) {
      this.#acknowledge(changes.revision);
    } else {
      // Theirs goes past ours (ours keep priority), and ours past theirs (see the class comment).
      let remote = changes.ops;
      this.#pending = this.#pending.map((bundle) => {
        const [local, remoteAfter] = transformLists(bundle, remote, true);
        remote = remoteAfter;
        return local;
      });
      this.editor.applyRemote(remote, changes.sessionId);
      this.#revision = changes.revision;
      for (const [session, selection] of [...this.#heldSelections.values()]) {
        this.#receiveSelection(session, selection);
      }
    }
    this.#update();
    if (this.#waitFor && this.#revision >= this.#waitFor) {
      this.#waitFor = 0;
      void this.#save();
    }
  }

  /**
   * Someone's selection. Made on the revision we have, it doesn't include our unsaved changes, so
   * it's moved past them.
   */
  #receiveSelection({ sessionId, user }: LiveSession, selection: PresenceSelection | null) {
    this.#heldSelections.delete(sessionId);
    if (selection && selection.revision > this.#revision) {
      this.#heldSelections.set(sessionId, [{ sessionId, user }, selection]);
      return;
    }
    // Presence says who's here; a cursor from someone it hasn't named yet comes again when it does.
    const color = this.#state.collaborators.find((c) => c.sessionId === sessionId)?.color;
    if (!selection || !color) {
      this.editor.setCollaborator(sessionId, null);
      return;
    }
    let { anchor, focus } = selection;
    if (selection.revision === this.#revision) {
      for (const op of this.#pending.flat()) {
        anchor = transformPosition(anchor, op);
        focus = transformPosition(focus, op);
      }
    }
    this.editor.setCollaborator(sessionId, { name: user.name, color, anchor, focus });
  }

  /** Shows others where this session has selected, even if they were shown before. */
  #showSelection() {
    this.#sentSelection = '';
    this.#selectionChanged();
  }

  /** Shows others where this session has selected (sent shortly, if it changed). */
  #selectionChanged() {
    if (!this.#presenceTimer) {
      this.#presenceTimer = window.setTimeout(() => this.#sendSelection(), PRESENCE_MS);
    }
  }

  #sendSelection() {
    this.#presenceTimer = 0;
    const { anchor, focus } = this.editor.selection;
    const key = `${anchor},${focus}`;
    if (!this.#live || !this.#liveConnected || key === this.#sentSelection) return;
    this.#sentSelection = key;
    // Positions in this session's document, unsaved changes and all: so as of the revision those
    // will be saved as, one a bundle.
    const revision = this.#revision + this.#pending.length;
    this.#live.select({ anchor, focus, revision });
  }

  /** Gives each collaborator a colour, keeping the ones they have and not repeating while possible. */
  #setCollaborators(list: Omit<Collaborator, 'color'>[]) {
    const used = new Set<string>();
    const collaborators = list.map((c) => {
      const existing = this.#state.collaborators.find((o) => o.sessionId === c.sessionId)?.color;
      let color = existing;
      if (!color) {
        const start = colorIndex(c.sessionId);
        const order = PERSON_COLORS.map(
          (_, i) => PERSON_COLORS[(start + i) % PERSON_COLORS.length],
        );
        color = order.find((candidate) => !used.has(candidate)) ?? order[0];
      }
      used.add(color);
      return { ...c, color };
    });
    this.#setState({ collaborators });
  }

  // ---------------------------------------------------------------------------------------------

  #onVisibilityChange = () => {
    // Leaving the tab is a good moment to save a snapshot.
    if (document.visibilityState === 'hidden') void this.#saveSnapshot(true);
    else void this.#pull();
  };

  #onBeforeUnload = (event: BeforeUnloadEvent) => {
    // Ask before leaving with changes not yet saved.
    if (this.#pending.length > 0) event.preventDefault();
  };

  #url(path: string): string {
    return `/api/documents/${encodeURIComponent(this.documentId)}${path}`;
  }

  #update() {
    const status: SaveStatus =
      this.#unreachable || this.#failed ? 'offline' : this.#pending.length > 0 ? 'saving' : 'saved';
    if (status === this.#state.status) {
      for (const listener of this.#listeners) listener();
    } else if (status === 'saved' && this.#state.status === 'saving') {
      this.#setState({ status, savedAt: Date.now() });
    } else this.#setState({ status });
  }

  #setState(patch: Partial<SyncState>) {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener();
  }
}
