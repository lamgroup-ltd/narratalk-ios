/**
 * Auth helpers for NarraTalk mobile.
 * Clerk manages the identity session. We exchange its JWT for a stable NarraTalk
 * bearer via session.ts. useApiToken() gives every screen a single async getter.
 *
 * The stable-ref pattern below prevents the render loop: getToken's reference
 * changes every render from Clerk, which caused consumer useEffects to re-fire
 * ~15 times per second. Storing it in a ref and returning a stable useCallback
 * (empty dep array) breaks the loop.
 */
import { useCallback, useRef } from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { getNarraToken, clearNarraToken } from './session';

/** Returns a stable function that resolves the NarraTalk bearer token. */
export function useApiToken(): () => Promise<string> {
  const { getToken } = useAuth();
  const ref = useRef(getToken);
  ref.current = getToken;
  return useCallback(() => getNarraToken(() => ref.current()), []);
}

/** Call on sign-out to drop the in-memory token cache. */
export function useSignOutCleanup(): () => void {
  return useCallback(() => { clearNarraToken(); }, []);
}
