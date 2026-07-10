/**
 * Realtime client (self-hosted Centrifugo, no Stream).
 *
 * Mirrors apps/narratalk-web/src/lib/realtime.ts exactly, adapted for the mobile
 * calling convention: api methods receive the bearer as their first argument.
 *
 * React Native ships a global WebSocket, so centrifuge (pure JS) works over the air
 * with no native module or polyfill.
 *
 * The websocket URL is hardcoded here (no VITE env injection on mobile).
 */

import { Centrifuge } from 'centrifuge';
import { api } from './api';

const CENTRIFUGO_URL = 'wss://narratalk-rt.fly.dev/connection/websocket';

/**
 * The subset of server ConversationEvents the mobile app reacts to. Mirrors the web
 * union type in apps/narratalk-web/src/lib/realtime.ts.
 */
export type RealtimeEvent =
  | {
      kind: 'message.new';
      message: { id: string; conversationId: string; senderIdentityId: string; sentAt: string };
      payload: { type?: string; body?: string; payload?: Record<string, unknown> };
    }
  | { kind: 'message.edited'; messageId: string; payload: { body?: string }; editedAt: string }
  | { kind: 'message.deleted'; messageId: string; deletedAt: string }
  | { kind: 'reaction.added'; messageId: string; reactorIdentityId: string; reaction: string }
  | { kind: 'reaction.removed'; messageId: string; reactorIdentityId: string; reaction: string }
  | { kind: 'typing'; identityId: string; isTyping: boolean };

export interface RealtimeHandlers {
  /** Called for every published event on the conversation channel. */
  onEvent: (event: RealtimeEvent) => void;
  /** Called after a (re)subscribe so the caller can refetch anything missed while offline. */
  onResync?: () => void;
}

/**
 * Subscribe to an arbitrary private channel (e.g. user:<id>).
 * Same auth model as conversations: a connection token + per-channel subscription token.
 * Returns a teardown function. Mirrors web lib/realtime.ts subscribeToChannel.
 */
export function subscribeToChannel(
  getBearer: () => Promise<string>,
  channel: string,
  handlers: {
    onEvent: (data: unknown) => void;
    onResync?: () => void;
    /**
     * Presence (channels with it enabled, e.g. the wall namespace): onPresence fires
     * once after each (re)subscribe with everyone currently in the channel; onJoin and
     * onLeave stream the changes after that. user is the NarraID identity id the
     * connection token was minted for.
     */
    onPresence?: (users: string[]) => void;
    onJoin?: (user: string) => void;
    onLeave?: (user: string) => void;
  },
): () => void {
  // Resolve a FRESH bearer on every token fetch (connect + every expiry-driven refresh).
  // Capturing one bearer here was the bug behind the realtime 401s: a 12h token expired and
  // Centrifugo kept presenting the stale one. getBearer() re-exchanges as needed.
  const centrifuge = new Centrifuge(CENTRIFUGO_URL, {
    getToken: async () => (await api.realtimeToken(await getBearer())).token,
  });

  const sub = centrifuge.newSubscription(channel, {
    getToken: async () => (await api.channelToken(await getBearer(), channel)).token,
  });

  sub.on('publication', (ctx) => handlers.onEvent(ctx.data));
  sub.on('subscribed', (ctx) => {
    // Only resync when Centrifugo could not recover the missed events.
    if (!(ctx as { recovered?: boolean }).recovered) handlers.onResync?.();
    if (handlers.onPresence) {
      void sub
        .presence()
        .then((p) => {
          const users = Object.values(p.clients ?? {})
            .map((c) => (c as { user?: string }).user ?? '')
            .filter(Boolean);
          handlers.onPresence?.(Array.from(new Set(users)));
        })
        .catch(() => {
          /* presence is decoration; the wall works without it */
        });
    }
  });
  if (handlers.onJoin) sub.on('join', (ctx) => handlers.onJoin?.((ctx.info as { user?: string })?.user ?? ''));
  if (handlers.onLeave) sub.on('leave', (ctx) => handlers.onLeave?.((ctx.info as { user?: string })?.user ?? ''));
  sub.subscribe();
  centrifuge.connect();

  return () => {
    try {
      sub.unsubscribe();
      sub.removeAllListeners();
    } catch {
      // already torn down
    }
    try {
      centrifuge.disconnect();
    } catch {
      // already disconnected
    }
  };
}

/**
 * Connect and subscribe to one conversation's live channel. Returns a teardown function
 * the caller runs on unmount. The centrifuge library refreshes both tokens automatically
 * when they expire (via the getToken callbacks).
 */
export function subscribeToConversation(
  getBearer: () => Promise<string>,
  conversationId: string,
  handlers: RealtimeHandlers,
): () => void {
  // Resolve a FRESH bearer on every token fetch so an expired 12h session token is re-exchanged
  // instead of presented stale (which 401'd /v1/transport/token and silently dropped live updates).
  const centrifuge = new Centrifuge(CENTRIFUGO_URL, {
    getToken: async () => (await api.realtimeToken(await getBearer())).token,
  });

  const sub = centrifuge.newSubscription(`conversation:${conversationId}`, {
    getToken: async () => (await api.subscriptionToken(await getBearer(), conversationId)).token,
  });

  sub.on('publication', (ctx) => handlers.onEvent(ctx.data as RealtimeEvent));
  // On first subscribe and on every resubscribe after a drop, refetch to close any gap.
  sub.on('subscribed', () => handlers.onResync?.());

  sub.subscribe();
  centrifuge.connect();

  return () => {
    try {
      sub.unsubscribe();
      sub.removeAllListeners();
    } catch {
      // already torn down
    }
    try {
      centrifuge.disconnect();
    } catch {
      // already disconnected
    }
  };
}
