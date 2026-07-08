/**
 * App-wide NarraID auth state (replaces ClerkProvider / useAuth / useUser).
 *
 * Presence-level state only: isSignedIn means "we hold NarraID tokens", not
 * "the tokens are verified live". Real validation happens on first use (the
 * session exchange in session.ts returns 401 and the UI routes to sign-in).
 * That mirrors how the Clerk provider behaved and keeps cold start instant.
 */
import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
} from 'react';
import {
  hasNarraIdSession,
  signInWithNarraId,
  signOutNarraId,
  getNarraIdUser,
  type NarraIdUser,
} from './narraid';
import { clearNarraToken } from './session';

interface NarraAuthState {
  /** SecureStore has been consulted at least once. */
  isLoaded: boolean;
  isSignedIn: boolean;
  /** Interactive sign-in (system auth sheet). Resolves signed in or throws. */
  signIn: () => Promise<void>;
  /** Revoke + clear tokens and the NarraTalk bearer cache. */
  signOut: () => Promise<void>;
  /** OIDC userinfo for the signed-in identity; null while signed out. */
  user: NarraIdUser | null;
}

const Ctx = createContext<NarraAuthState>({
  isLoaded: false,
  isSignedIn: false,
  signIn: async () => {},
  signOut: async () => {},
  user: null,
});

export function NarraAuthProvider({ children }: { children: React.ReactNode }) {
  const [isLoaded, setLoaded] = useState(false);
  const [isSignedIn, setSignedIn] = useState(false);
  const [user, setUser] = useState<NarraIdUser | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const signedIn = await hasNarraIdSession();
      if (!alive) return;
      setSignedIn(signedIn);
      setLoaded(true);
      if (signedIn) {
        // Best-effort profile hydrate; the UI never blocks on it.
        getNarraIdUser().then((u) => { if (alive) setUser(u); }).catch(() => {});
      }
    })();
    return () => { alive = false; };
  }, []);

  const signIn = useCallback(async () => {
    await signInWithNarraId();
    setSignedIn(true);
    getNarraIdUser().then(setUser).catch(() => {});
  }, []);

  const signOut = useCallback(async () => {
    await signOutNarraId();
    clearNarraToken();
    setUser(null);
    setSignedIn(false);
  }, []);

  const value = useMemo(
    () => ({ isLoaded, isSignedIn, signIn, signOut, user }),
    [isLoaded, isSignedIn, signIn, signOut, user],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNarraAuth(): NarraAuthState {
  return useContext(Ctx);
}
