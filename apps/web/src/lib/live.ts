import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { User } from '@inkwell/ui/user';

/** Where someone has selected, and the revision of the document those positions are in. */
export interface PresenceSelection {
  anchor: number;
  focus: number;
  revision: number;
}

/** Someone with the document open, in one browser tab. */
export interface LiveSession {
  sessionId: string;
  user: User;
}

export interface LiveHandlers {
  /** The channel connected or was lost (it reconnects by itself). */
  onConnected(connected: boolean): void;
  /** Someone saved or renamed the document: there's something to read from the server. */
  onChanged(): void;
  /** Who else has the document open now. */
  onSessions(sessions: LiveSession[]): void;
  onSelection(session: LiveSession, selection: PresenceSelection | null): void;
}

export interface LiveChannel {
  changed(): void;
  select(selection: PresenceSelection): void;
  close(): void;
}

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

let client: Promise<SupabaseClient> | null = null;

/** One connection for the page, its library loaded only when a document is opened. */
function connect(supabaseUrl: string, publishableKey: string): Promise<SupabaseClient> {
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    // Only Realtime is used: accounts are the app's own, and data goes through its API.
    createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  );
  return client;
}

/**
 * A document's live channel on Supabase Realtime, or null if it isn't set up (then the document
 * still updates, by polling). Only that something changed, who's here and where their cursors are
 * goes through it, never text: whoever holds the channel's name could listen, whereas the API
 * checks access on every read.
 */
export function openLiveChannel(
  channelKey: string,
  session: LiveSession,
  handlers: LiveHandlers,
): LiveChannel | null {
  if (!url || !key) return null;
  let channel: RealtimeChannel | null = null;
  let closed = false;
  let joined = false;

  const send = (event: string, payload: object) => {
    if (joined) void channel?.send({ type: 'broadcast', event, payload });
  };

  connect(url, key).then(
    (supabase) => {
      if (closed) return;
      channel = supabase.channel(`document:${channelKey}`, {
        config: { broadcast: { self: false }, presence: { key: session.sessionId } },
      });
      channel
        .on('broadcast', { event: 'changed' }, () => handlers.onChanged())
        .on('broadcast', { event: 'selection' }, ({ payload }) => {
          const { sessionId, user, selection } = payload as LiveSession & {
            selection: PresenceSelection | null;
          };
          handlers.onSelection({ sessionId, user }, selection);
        })
        .on('presence', { event: 'sync' }, () => {
          const state = channel?.presenceState<{ user: User }>() ?? {};
          handlers.onSessions(
            Object.entries(state).flatMap(([sessionId, [first]]) =>
              first && sessionId !== session.sessionId ? [{ sessionId, user: first.user }] : [],
            ),
          );
        })
        .subscribe((status) => {
          if (closed) return;
          joined = status === 'SUBSCRIBED';
          if (joined) void channel?.track({ user: session.user });
          handlers.onConnected(joined);
        });
    },
    // The library couldn't be loaded: polling carries on.
    () => {},
  );

  return {
    changed: () => send('changed', {}),
    select: (selection) => send('selection', { ...session, selection }),
    close() {
      closed = true;
      const leaving = channel;
      if (leaving) void client?.then((supabase) => supabase.removeChannel(leaving));
    },
  };
}
