/**
 * Per-device "seen" memory for the Moments board, so the board behaves like the Instagram main feed:
 * posts you have not seen rise to the top, and once you have actually looked at one it settles below a
 * "You're all caught up" line on your NEXT visit. The board never reshuffles under your eyes mid-scroll;
 * the partition is computed from a SNAPSHOT taken when the screen loads/focuses, and marks made while you
 * scroll only take effect the next time.
 *
 * Storage is local and per-device (AsyncStorage), mirroring src/lib/message-cache.ts: an in-memory map
 * for synchronous reads plus a debounced write that survives an app restart. This is intentionally NOT
 * synced across devices yet; a cross-device "seen" needs a backend moment_view table (a follow-up Tan
 * deploys). For one person on one phone this is exactly right and ships with no backend, no native dep.
 *
 * We store id -> seenAtMs and cap the set, pruning the oldest, so it can never grow without bound.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'moment_seen_v1';
// Plenty to cover a long scrollback; old marks prune out so storage stays small.
const MAX_ENTRIES = 1000;
const WRITE_DEBOUNCE_MS = 800;
// Server sync (cross-device "seen"): the board registers an uploader (POST /v1/moments/views). Newly seen
// ids are queued and flushed on a debounce and on blur, so a moment seen on this device becomes seen on the
// account's other devices. Best-effort: on failure we drop (the local store stays the durable per-device
// layer), and an older server with no /views endpoint simply never receives them.
const FLUSH_DEBOUNCE_MS = 2500;
let uploader: ((ids: string[]) => Promise<unknown>) | null = null;
const pendingServer = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

// id -> epoch ms first seen. In-memory is the source of truth during a session; AsyncStorage is the
// durable mirror. Reads are synchronous off this map once loadMomentSeen() has hydrated it.
const mem = new Map<string, number>();
let hydrated = false;
let hydrating: Promise<void> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Hydrate the in-memory map from storage. Safe to call repeatedly: it only reads disk once, and
 * concurrent callers share the same in-flight promise. The board awaits this before its first snapshot.
 */
export function loadMomentSeen(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as [string, number][];
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (Array.isArray(entry) && typeof entry[0] === 'string') {
              mem.set(entry[0], typeof entry[1] === 'number' ? entry[1] : 0);
            }
          }
        }
      }
    } catch {
      /* a corrupt entry must never break the board; start from an empty memory */
    } finally {
      hydrated = true;
      hydrating = null;
    }
  })();
  return hydrating;
}

/** True if this moment has already been seen on this device. Synchronous (post-hydration). */
export function isMomentSeen(id: string): boolean {
  return mem.has(id);
}

/**
 * A frozen copy of the currently-seen ids. The board partitions posts against THIS set so the order is
 * stable for the whole visit; marks made while scrolling do not move anything until the next snapshot.
 */
export function snapshotSeen(): Set<string> {
  return new Set(mem.keys());
}

/**
 * Record that a moment has been seen. Updates memory immediately (so the next snapshot is correct) and
 * schedules a debounced, pruned write. No-op if already known, so steady scrolling does not churn disk.
 */
export function markMomentSeen(id: string): void {
  if (!id || mem.has(id)) return;
  mem.set(id, Date.now());
  scheduleWrite();
  // This device saw it first: queue it for cross-device sync.
  pendingServer.add(id);
  scheduleFlush();
}

/**
 * Fold a server-confirmed view into the local store WITHOUT re-queueing an upload (the server already knows).
 * The board calls this for feed posts whose `viewed` flag is true, so cross-device "seen" lands in the local
 * snapshot and those posts settle below the "caught up" line on this device too.
 */
export function importServerSeen(id: string): void {
  if (!id || mem.has(id)) return;
  mem.set(id, Date.now());
  scheduleWrite();
}

/** Register the uploader that POSTs queued view ids to the server. Pass null to clear (e.g. on sign-out). */
export function setViewUploader(fn: ((ids: string[]) => Promise<unknown>) | null): void {
  uploader = fn;
}

/** Flush any queued views to the server now (the board calls this on blur so nothing is lost). */
export function flushViewsNow(): void {
  doFlush();
}

function scheduleFlush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(doFlush, FLUSH_DEBOUNCE_MS);
}

function doFlush(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!uploader || pendingServer.size === 0) return;
  const ids = Array.from(pendingServer);
  pendingServer.clear();
  // Best-effort: on failure we drop. The local store is the durable per-device layer; an older server with
  // no /views endpoint just never receives these, and per-device "seen" keeps working unchanged.
  void uploader(ids).catch(() => undefined);
}

function scheduleWrite(): void {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void persist();
  }, WRITE_DEBOUNCE_MS);
}

async function persist(): Promise<void> {
  try {
    let entries = Array.from(mem.entries());
    if (entries.length > MAX_ENTRIES) {
      // Keep the most-recently-seen MAX_ENTRIES, drop the oldest, and mirror the prune back into memory.
      entries.sort((a, b) => b[1] - a[1]);
      entries = entries.slice(0, MAX_ENTRIES);
      mem.clear();
      for (const [id, ts] of entries) mem.set(id, ts);
    }
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* best-effort persistence; memory still holds the marks for this session */
  }
}
