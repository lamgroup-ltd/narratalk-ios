/**
 * Durable local message search store (build 24; E2EE Directive P0.3 upgrade).
 *
 * SQLite replaces the AsyncStorage-scan as the search corpus. The render cache
 * (message-cache.ts) stays capped at its last-N per conversation for fast opens; THIS
 * store keeps every searchable message it has ever seen, so local search deepens with
 * use instead of being limited to what is currently cached. At the Phase 4 flip this
 * store (upgraded to FTS) becomes the only search there is.
 *
 * Matching parity: rows store body_norm (the shared diacritic-folded normalization
 * from @narratalk/domain) and queries LIKE '%q%' over it, so results match the
 * AsyncStorage scan and the server's ILIKE exactly, including "chuc mung" finding
 * "Chúc mừng". FTS5 token matching is deliberately NOT used yet: it would change
 * substring semantics; it becomes the right tradeoff at full-history scale.
 *
 * Failure posture: every entry point swallows storage errors and returns null/no-op,
 * so callers can fall back to the AsyncStorage scan. Search must never crash chat.
 */

import * as SQLite from 'expo-sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeForSearch } from '@narratalk/domain';
import type { MessageDto } from './api';

const DB_NAME = 'narratalk-search.db';
/** Bump to force a rebuild-from-caches on next boot (schema or normalization changes). */
const STORE_VERSION = 1;

const SEARCHABLE_TYPES = new Set(['text', 'media', 'voice', 'file_share']);
const CACHE_PREFIX = 'msgcache:';

function searchable(m: MessageDto): boolean {
  return !m.deleted && !!m.body && SEARCHABLE_TYPES.has(m.type);
}

/** Escape LIKE wildcards in the user's query so % and _ match literally. */
function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

let dbPromise: Promise<SQLite.SQLiteDatabase | null> | null = null;

async function open(): Promise<SQLite.SQLiteDatabase | null> {
  dbPromise ??= (async () => {
    try {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS msg_search (
          msg_id TEXT PRIMARY KEY NOT NULL,
          convo_id TEXT NOT NULL,
          sent_at TEXT NOT NULL,
          body_norm TEXT NOT NULL,
          dto TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS msg_search_convo ON msg_search(convo_id);
      `);
      const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      if ((row?.user_version ?? 0) < STORE_VERSION) {
        await backfillFromCaches(db);
        await db.execAsync(`PRAGMA user_version = ${STORE_VERSION}`);
      }
      return db;
    } catch {
      return null; // sqlite unavailable: callers fall back to the AsyncStorage scan
    }
  })();
  return dbPromise;
}

/** One-time import of the existing per-conversation AsyncStorage caches. */
async function backfillFromCaches(db: SQLite.SQLiteDatabase): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(CACHE_PREFIX));
    if (keys.length === 0) return;
    const rows = await AsyncStorage.multiGet(keys);
    for (const [key, raw] of rows) {
      if (!raw) continue;
      try {
        const msgs = JSON.parse(raw) as MessageDto[];
        if (!Array.isArray(msgs)) continue;
        await upsertInto(db, key.slice(CACHE_PREFIX.length), msgs);
      } catch {
        /* one corrupt cache entry must not kill the backfill */
      }
    }
  } catch {
    /* backfill is best-effort; the cache hook keeps filling from here on */
  }
}

async function upsertInto(db: SQLite.SQLiteDatabase, convoId: string, msgs: MessageDto[]): Promise<void> {
  for (const m of msgs) {
    if (m.deleted) {
      // A message deleted after it was indexed must leave the corpus.
      await db.runAsync('DELETE FROM msg_search WHERE msg_id = ?', [m.id]);
      continue;
    }
    if (!searchable(m)) continue;
    await db.runAsync(
      `INSERT OR REPLACE INTO msg_search (msg_id, convo_id, sent_at, body_norm, dto)
       VALUES (?, ?, ?, ?, ?)`,
      [m.id, convoId, m.sentAt, normalizeForSearch(m.body ?? ''), JSON.stringify(m)],
    );
  }
}

/**
 * Index a conversation's messages. Called by message-cache on every cache write
 * (fire-and-forget) so the corpus grows as chats are read; edits re-upsert, deletes
 * drop out. Never throws.
 */
export function indexMessages(convoId: string, msgs: MessageDto[]): void {
  void (async () => {
    try {
      const db = await open();
      if (!db) return;
      await upsertInto(db, convoId, msgs);
    } catch {
      /* indexing is an accelerator, never an error surface */
    }
  })();
}

/** Purge a conversation's rows (leave/delete): local privacy tracks cache eviction. */
export function purgeConversation(convoId: string): void {
  void (async () => {
    try {
      const db = await open();
      if (!db) return;
      await db.runAsync('DELETE FROM msg_search WHERE convo_id = ?', [convoId]);
    } catch {
      /* best-effort */
    }
  })();
}

/**
 * Search the durable corpus. Returns null when sqlite is unavailable (caller falls
 * back to the AsyncStorage scan), otherwise MessageDto[] newest first.
 */
export async function searchStore(q: string, limit = 30): Promise<MessageDto[] | null> {
  const norm = normalizeForSearch(q);
  if (norm.length < 2) return [];
  try {
    const db = await open();
    if (!db) return null;
    const rows = await db.getAllAsync<{ dto: string }>(
      `SELECT dto FROM msg_search
       WHERE body_norm LIKE ? ESCAPE '\\'
       ORDER BY sent_at DESC
       LIMIT ?`,
      [`%${escapeLike(norm)}%`, limit],
    );
    const out: MessageDto[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.dto) as MessageDto);
      } catch {
        /* skip a corrupt row */
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Storage & data (settings slice 4): how many messages the offline search corpus holds. */
export async function searchStats(): Promise<number> {
  try {
    const db = await open();
    if (!db) return 0;
    const row = await db.getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM msg_search');
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

/** Empty the offline search corpus. It rebuilds from message caches as chats are read. */
export async function clearSearchStore(): Promise<void> {
  try {
    const db = await open();
    if (!db) return;
    await db.runAsync('DELETE FROM msg_search');
  } catch {
    /* best-effort */
  }
}
