/**
 * Per-chat wallpaper (settings program slice 3c). Client-local by design: a wallpaper
 * is how THIS device dresses a chat, not conversation state, so it never touches the
 * server (and at the E2EE flip there is nothing to migrate). Stored per conversation
 * under narratalk:wp:{id}. The palette is a curated set of soft tints that keep bubble
 * and text contrast in every theme; "default" (no row) means the theme's own chatBg.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY_PREFIX = 'narratalk:wp:';

export interface WallpaperOption {
  key: string;
  /** i18n key for the swatch label. */
  name: string;
  color: string;
}

export const WALLPAPERS: WallpaperOption[] = [
  { key: 'blush', name: 'Blush', color: '#FBE4EA' },
  { key: 'lilac', name: 'Lilac', color: '#F1EAF9' },
  { key: 'sky', name: 'Sky', color: '#E6F1FB' },
  { key: 'mint', name: 'Mint', color: '#E7F5EC' },
  { key: 'sand', name: 'Sand', color: '#FAF0DE' },
  { key: 'pearl', name: 'Pearl', color: '#F4F4F6' },
];

export function wallpaperColor(key: string | null): string | null {
  if (!key) return null;
  return WALLPAPERS.find((w) => w.key === key)?.color ?? null;
}

export async function getWallpaper(conversationId: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(KEY_PREFIX + conversationId);
  } catch {
    return null;
  }
}

export async function setWallpaper(conversationId: string, key: string | null): Promise<void> {
  try {
    if (key) await AsyncStorage.setItem(KEY_PREFIX + conversationId, key);
    else await AsyncStorage.removeItem(KEY_PREFIX + conversationId);
  } catch {
    /* cosmetic preference; losing it must never surface an error */
  }
}
