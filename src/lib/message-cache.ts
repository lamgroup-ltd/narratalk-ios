/**
 * Local message cache so a conversation OPENS INSTANTLY with content, instead of flashing empty while
 * the network round-trip runs. Two layers:
 *
 *  - In-memory Map (synchronous): re-opening a chat within the session paints the last messages on the
 *    very first frame, zero await. This is what makes navigation feel instant.
 *  - AsyncStorage (per conversation, debounced write): survives an app restart, so even a cold open
 *    shows the last view in ~a tick instead of a full fetch.
 *
 * We cache the DISPLAY array (newest-first, what setMessages stores), capped to the most recent N, so
 * restoring is a direct setMessages with no reshaping. The live fetch still runs in the background and
 * replaces this with fresh data; the cache only removes the visible "loading" gap.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MessageDto } from './api';
import { indexMessages, purgeConversation } from './search-store';

const CACHE_N = 40; // a screenful-plus; enough to fill the view instantly, small enough to store cheaply
const STORAGE_KEY = (id: string): string => `msgcache:${id}`;

const mem = new Map<string, MessageDto[]>();
const writeTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Evict a conversation's cached messages (leave/remove/block). Without this, a deleted chat's
 *  full history stays on disk and re-seeds the thread if it is ever reopened (e.g. via search). */
export function removeCachedMessages(id: string): void {
  if (!id) return;
  mem.delete(id);
  const timer = writeTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    writeTimers.delete(id);
  }
  AsyncStorage.removeItem(STORAGE_KEY(id)).catch(() => {});
  purgeConversation(id); // the durable search corpus tracks cache eviction (local privacy)
}

/** Synchronous read for the very first render (in-memory only). Undefined when nothing is cached yet. */
export function getCachedMessagesSync(id: string): MessageDto[] | undefined {
  return mem.get(id);
}

/**
 * Async read used when the in-memory cache missed (a cold open after restart). Hydrates the in-memory
 * map from AsyncStorage so subsequent opens are synchronous. Returns undefined when nothing is stored.
 */
export async function getCachedMessagesAsync(id: string): Promise<MessageDto[] | undefined> {
  const hit = mem.get(id);
  if (hit) return hit;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY(id));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as MessageDto[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      mem.set(id, parsed);
      return parsed;
    }
  } catch {
    /* a corrupt/oversized entry must never break opening the chat */
  }
  return undefined;
}

/** Cache the current display array for a conversation. In-memory immediately; AsyncStorage debounced. */
export function setCachedMessages(id: string, displayMessages: MessageDto[]): void {
  if (!id) return;
  // Drop IN-FLIGHT optimistic rows (temp- without failed): restoring one after a restart painted
  // an eternal "sending" bubble whose send no longer exists. FAILED rows are kept deliberately,
  // the red tap-to-retry still works after a restart (resend replays body + idempotency key).
  const persistable = displayMessages.filter((m) => !m.id.startsWith('temp-') || m.failed === true);
  const trimmed = persistable.slice(0, CACHE_N); // display order is newest-first; keep the newest N
  mem.set(id, trimmed);
  // Feed the durable search corpus with EVERYTHING passing through (not just the trimmed
  // screenful): the render cache stays small, search depth keeps growing (build 24).
  indexMessages(id, persistable);
  const existing = writeTimers.get(id);
  if (existing) clearTimeout(existing);
  writeTimers.set(
    id,
    setTimeout(() => {
      writeTimers.delete(id);
      AsyncStorage.setItem(STORAGE_KEY(id), JSON.stringify(trimmed)).catch(() => {
        /* best-effort persistence */
      });
    }, 500),
  );
}

/** Warm the in-memory cache from the chat list (prefetch) so the first open of a chat is instant too. */
export function warmCachedMessages(id: string, displayMessages: MessageDto[]): void {
  if (!id || mem.has(id) || displayMessages.length === 0) return;
  mem.set(id, displayMessages.slice(0, CACHE_N));
}

// Prefetch: started the moment a chat ROW is pressed, so the message fetch overlaps the navigation
// transition. The conversation screen reuses this in-flight promise instead of firing its own, so a
// first-ever open feels instant with NO redundant request. fetcher returns the raw API order (ascending),
// matching api.listMessages, so the screen reshapes it exactly as it would its own fetch.
const inflight = new Map<string, Promise<MessageDto[]>>();

export function prefetchMessages(id: string, fetcher: () => Promise<MessageDto[]>): void {
  if (!id || mem.has(id) || inflight.has(id)) return; // already cached or already prefetching
  const p = fetcher().catch(() => [] as MessageDto[]);
  inflight.set(id, p);
  // Keep the result briefly so the screen (mounting just after) can reuse it, then clear so the next
  // open fetches fresh.
  void p.finally(() => setTimeout(() => inflight.delete(id), 5000));
}

/** The conversation screen calls this on mount to reuse an in-flight prefetch instead of re-fetching. */
export function takeInflightMessages(id: string): Promise<MessageDto[]> | undefined {
  return inflight.get(id);
}

/** Storage & data (settings slice 4): how many conversations hold a local cache. */
export async function countCachedConversations(): Promise<number> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    return keys.filter((k) => k.startsWith('msgcache:')).length;
  } catch {
    return 0;
  }
}

/** Clear every conversation's local message cache (memory + disk). Threads refetch
 *  from the server on next open; nothing server-side changes. */
export async function clearAllMessageCaches(): Promise<void> {
  try {
    mem.clear();
    for (const t of writeTimers.values()) clearTimeout(t);
    writeTimers.clear();
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('msgcache:'));
    if (keys.length > 0) await AsyncStorage.multiRemove(keys);
  } catch {
    /* best-effort */
  }
}
