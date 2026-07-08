/**
 * Moment composer draft store.
 *
 * Keeps the in-progress Post Moment composer (typed caption + picked/uploaded
 * media + the Moment/Short mode) alive when the user closes the composer
 * without posting, so reopening restores exactly where they left off.
 *
 * Backed by two layers, mirroring the prefs.ts pattern:
 *   - a module-level variable for synchronous, instant restore within a session
 *     (and across composer open/close while the app stays alive)
 *   - @react-native-async-storage/async-storage (already a dep) so the draft
 *     also survives a full app restart / cold start
 *
 * The media item shape is the composer's own `Picked` type. We keep the
 * uploaded `url` (the server fileUrl used at post time), the local `uri`
 * (used to render the thumbnail preview), and the `isVideo` flag. A stale
 * local uri after a cold start fails gracefully at the Image layer; it does
 * not crash, and the uploaded `url` is what the post actually uses.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MomentType } from './api';

/** One picked/uploaded media item. Matches compose.tsx's local `Picked`. */
export type MomentDraftMedia = {
  /** Local asset uri, used to render the thumbnail preview. May be stale after a cold start. */
  uri: string;
  /** Uploaded server fileUrl, used when the moment is actually posted. */
  url: string;
  /** True for a video (Short / video tile), false for a photo. */
  isVideo: boolean;
};

export interface MomentDraft {
  caption: string;
  media: MomentDraftMedia[];
  /** The composer mode (Moment vs Short). Optional for forward/backward compat. */
  mode?: MomentType;
}

const STORAGE_KEY = 'narratalk:momentDraft';

// Synchronous in-memory copy. `undefined` means "not loaded yet"; `null` means
// "loaded, and there is no draft".
let _cached: MomentDraft | null | undefined = undefined;

function isEmpty(d: MomentDraft | null): boolean {
  if (!d) return true;
  return d.caption.trim().length === 0 && d.media.length === 0;
}

/**
 * Returns the current draft synchronously from the module variable (instant
 * restore while the app is alive), or null if none / not yet loaded. Use this
 * first for an immediate restore, then fall back to loadMomentDraft() on a cold
 * start where the module value is still undefined.
 */
export function peekMomentDraft(): MomentDraft | null {
  return _cached ?? null;
}

/**
 * Loads the persisted draft. Prefers the synchronous module value when it is
 * already set; otherwise reads AsyncStorage (cold start) and caches it. Returns
 * null when there is no usable draft.
 */
export async function loadMomentDraft(): Promise<MomentDraft | null> {
  if (_cached !== undefined) return _cached;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      _cached = null;
      return null;
    }
    const parsed = JSON.parse(raw) as MomentDraft;
    const draft: MomentDraft = {
      caption: typeof parsed.caption === 'string' ? parsed.caption : '',
      media: Array.isArray(parsed.media)
        ? parsed.media.filter(
            (m): m is MomentDraftMedia =>
              !!m && typeof m.uri === 'string' && typeof m.url === 'string',
          )
        : [],
      ...(parsed.mode ? { mode: parsed.mode } : {}),
    };
    _cached = isEmpty(draft) ? null : draft;
  } catch {
    _cached = null;
  }
  return _cached;
}

/**
 * Saves the draft. Writes the module variable synchronously (so a subsequent
 * peekMomentDraft is instant) and fires off the AsyncStorage write without
 * awaiting it. An effectively-empty draft clears storage instead of writing.
 */
export function saveMomentDraft(d: MomentDraft): void {
  if (isEmpty(d)) {
    clearMomentDraft();
    return;
  }
  _cached = d;
  // Fire-and-forget; persistence failure must never break the composer.
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(d)).catch(() => {});
}

/** Clears the draft from both the module variable and storage. */
export function clearMomentDraft(): void {
  _cached = null;
  AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
}
