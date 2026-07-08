/**
 * Auth helpers for NarraTalk mobile.
 * NarraID owns the identity session (src/lib/narraid.ts). We exchange its
 * access token for a stable NarraTalk bearer via session.ts. useApiToken()
 * gives every screen a single async getter, exactly as it did in the Clerk
 * era, so no screen changed in the migration.
 */
import { useCallback } from 'react';
import { getNarraIdAccessToken } from './narraid';
import { getNarraToken, clearNarraToken } from './session';

/** Returns a stable function that resolves the NarraTalk bearer token. */
export function useApiToken(): () => Promise<string> {
  // getNarraIdAccessToken is module-level and stable; no ref dance needed
  // (that pattern existed because Clerk's getToken changed reference every
  // render).
  return useCallback(() => getNarraToken(getNarraIdAccessToken), []);
}

/** Call on sign-out to drop the in-memory token cache. */
export function useSignOutCleanup(): () => void {
  return useCallback(() => { clearNarraToken(); }, []);
}
