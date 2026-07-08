/**
 * Local preference helpers that mirror the web's localStorage keys so both clients
 * use the same conceptual state.
 *
 * hideOriginal: when true, the translated message is shown alone (no inline original).
 *   Web key: 'narratalk:hideOriginal' (set via getHideOriginal / setHideOriginal in theme.ts).
 *   Mobile: AsyncStorage with the same key, plus an in-memory cache for synchronous reads.
 *
 * outboundPreview: "See what the other person sees" - show my own sent messages in the recipient's
 *   language under my original, so I see exactly what they read. Key 'narratalk:outboundPreview',
 *   shared with web. Default ON (absent or anything but '0' = on).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const HIDE_ORIGINAL_KEY = 'narratalk:hideOriginal';

let _cached: boolean | null = null;

/** Returns the current hideOriginal setting. Falls back to false (show original) when unknown. */
export function getHideOriginal(): boolean {
  return _cached ?? false;
}

/** Load the persisted value from storage. Call once at app start (or before reading). */
export async function loadHideOriginal(): Promise<boolean> {
  try {
    const v = await AsyncStorage.getItem(HIDE_ORIGINAL_KEY);
    _cached = v === '1';
  } catch {
    _cached = false;
  }
  return _cached;
}

/** Persist + update the in-memory cache. */
export async function setHideOriginal(hide: boolean): Promise<void> {
  _cached = hide;
  try {
    if (hide) {
      await AsyncStorage.setItem(HIDE_ORIGINAL_KEY, '1');
    } else {
      await AsyncStorage.removeItem(HIDE_ORIGINAL_KEY);
    }
  } catch {
    /* non-fatal */
  }
}

const OUTBOUND_PREVIEW_KEY = 'narratalk:outboundPreview';

let _outboundCached: boolean | null = null;

/** "See what the other person sees": show my sent messages in the recipient's language. Default ON. */
export function getOutboundPreview(): boolean {
  return _outboundCached ?? true;
}

/** Load the persisted value. Default ON: absent (or anything but '0') reads as on. */
export async function loadOutboundPreview(): Promise<boolean> {
  try {
    const v = await AsyncStorage.getItem(OUTBOUND_PREVIEW_KEY);
    _outboundCached = v !== '0';
  } catch {
    _outboundCached = true;
  }
  return _outboundCached;
}

/** Persist + update the in-memory cache. Stores '1' (on) or '0' (off). */
export async function setOutboundPreview(on: boolean): Promise<void> {
  _outboundCached = on;
  try {
    await AsyncStorage.setItem(OUTBOUND_PREVIEW_KEY, on ? '1' : '0');
  } catch {
    /* non-fatal */
  }
}
