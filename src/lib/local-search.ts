/**
 * Local message search over the on-device message cache (E2EE Directive P0.3).
 *
 * Scans the per-conversation AsyncStorage caches (the same ones the conversation
 * screen renders from) with the shared diacritic-insensitive matcher, so search
 * works OFFLINE and returns instantly. The server search remains the deep-history
 * authority while pre-flip production still holds plaintext; local covers what this
 * phone has seen (each conversation caches its most recent messages). At the Phase 4
 * flip this index, upgraded to SQLite FTS in a native build, becomes the only search.
 *
 * Result shape matches GET /v1/messages/search (MessageDto[]), newest first, so the
 * search screen renders local and server hits identically.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { matchesSearchQuery } from '@narratalk/domain';
import type { MessageDto } from './api';
import { getCachedMessagesSync } from './message-cache';
import { searchStore } from './search-store';

const CACHE_PREFIX = 'msgcache:';

/** Message types whose body is user-visible text worth searching. */
const SEARCHABLE_TYPES = new Set(['text', 'media', 'voice', 'file_share']);

function searchable(m: MessageDto, q: string): boolean {
  return (
    !m.deleted &&
    !!m.body &&
    SEARCHABLE_TYPES.has(m.type) &&
    matchesSearchQuery(m.body, q)
  );
}

/**
 * Search every conversation cache on this device. Reads the in-memory tier where warm
 * and falls back to AsyncStorage for the rest. Returns [] on any storage failure:
 * local search is an accelerator, never an error surface.
 */
export async function searchLocalMessages(q: string, limit = 30): Promise<MessageDto[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  // Durable sqlite corpus first (build 24): deeper than the render caches and faster
  // than parsing them. Null means sqlite is unavailable; fall through to the scan.
  const fromStore = await searchStore(query, limit);
  if (fromStore !== null) return fromStore;
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(CACHE_PREFIX));
    const hits: MessageDto[] = [];
    const seen = new Set<string>();
    const coldKeys: string[] = [];
    for (const key of keys) {
      const convoId = key.slice(CACHE_PREFIX.length);
      const warm = getCachedMessagesSync(convoId);
      if (warm) {
        for (const m of warm) if (searchable(m, query) && !seen.has(m.id)) { seen.add(m.id); hits.push(m); }
      } else {
        coldKeys.push(key);
      }
    }
    if (coldKeys.length > 0) {
      const rows = await AsyncStorage.multiGet(coldKeys);
      for (const [, raw] of rows) {
        if (!raw) continue;
        try {
          const msgs = JSON.parse(raw) as MessageDto[];
          if (!Array.isArray(msgs)) continue;
          for (const m of msgs) if (searchable(m, query) && !seen.has(m.id)) { seen.add(m.id); hits.push(m); }
        } catch {
          /* one corrupt cache entry must not kill the whole search */
        }
      }
    }
    hits.sort((a, b) => (a.sentAt < b.sentAt ? 1 : a.sentAt > b.sentAt ? -1 : 0));
    return hits.slice(0, limit);
  } catch {
    return [];
  }
}

/** Merge local hits with server results (server is authoritative; local fills gaps), newest first. */
export function mergeSearchResults(server: MessageDto[], local: MessageDto[], limit = 30): MessageDto[] {
  const seen = new Set(server.map((m) => m.id));
  const merged = [...server];
  for (const m of local) if (!seen.has(m.id)) merged.push(m);
  merged.sort((a, b) => (a.sentAt < b.sentAt ? 1 : a.sentAt > b.sentAt ? -1 : 0));
  return merged.slice(0, limit);
}
