/**
 * Local cache of the chats LIST so the Chats tab paints instantly with the last view instead of a
 * full-screen spinner while the network runs. Mirrors message-cache.ts:
 *
 *  - In-memory (synchronous): re-entering the Chats tab within the session paints on the first frame.
 *  - AsyncStorage (debounced write): survives an app restart, so even a cold launch shows the last
 *    list in ~a tick instead of a blocking fetch.
 *
 * The live load() still runs in the background and replaces this with fresh data; the cache only
 * removes the visible "loading" gap. savedConvId is intentionally NOT cached (it is best-effort and
 * re-resolved live each load).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ConversationSummaryDto, ChatProfileDto } from './api';

const STORAGE_KEY = 'convocache:list';

export interface ChatListSnapshot {
  convos: ConversationSummaryDto[];
  requests: ConversationSummaryDto[];
  /** Map<identityId, profile> serialized as entries (JSON-safe). */
  profiles: Array<[string, ChatProfileDto]>;
  myId: string | null;
}

let mem: ChatListSnapshot | undefined;
let writeTimer: ReturnType<typeof setTimeout> | undefined;

/** Synchronous read for seeding state on the very first render (in-memory only). */
export function getCachedChatListSync(): ChatListSnapshot | undefined {
  return mem;
}

/** Async read for a cold launch (in-memory missed). Hydrates the in-memory copy for next time. */
export async function getCachedChatListAsync(): Promise<ChatListSnapshot | undefined> {
  if (mem) return mem;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as ChatListSnapshot;
    if (parsed && Array.isArray(parsed.convos) && Array.isArray(parsed.requests)) {
      mem = parsed;
      return parsed;
    }
  } catch {
    /* a corrupt cache entry must never break the Chats tab */
  }
  return undefined;
}

/** Cache the current list snapshot. In-memory immediately; AsyncStorage debounced. */
export function setCachedChatList(snapshot: ChatListSnapshot): void {
  mem = snapshot;
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = undefined;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot)).catch(() => {
      /* best-effort persistence */
    });
  }, 500);
}
