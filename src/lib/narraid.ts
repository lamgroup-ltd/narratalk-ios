/**
 * NarraID sign-in for NarraTalk mobile (replaces Clerk).
 *
 * The app is a public OIDC client of the NarraID substrate:
 * authorization_code + PKCE (S256) through the system auth sheet
 * (ASWebAuthenticationSession via expo-auth-session). The substrate performs
 * the actual authentication at accounts.narranetwork.com (self-hosted Kratos)
 * and redirects back to narratalk://auth/callback with a one-time code, which
 * we exchange for tokens. No password ever touches this app and there is no
 * client secret; the audience is 'narratalk' so the NarraTalk backend verifies
 * tokens minted specifically for it.
 *
 * Tokens live in the Keychain (expo-secure-store). Refresh tokens rotate on
 * every use with server-side family reuse detection, so refreshes are
 * single-flight (a doubled refresh with the same token revokes the whole
 * family) and the rotated token is persisted before anything else happens.
 */
import * as AuthSession from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';

WebBrowser.maybeCompleteAuthSession();

const API_BASE = 'https://api.narranetwork.com';
const CLIENT_ID = 'narratalk';
const AUDIENCE = 'narratalk';
const SCOPE = ['openid', 'profile', 'email'];

const DISCOVERY: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: `${API_BASE}/v1/oauth/authorize`,
  tokenEndpoint: `${API_BASE}/v1/oauth/token`,
  revocationEndpoint: `${API_BASE}/v1/oauth/revoke`,
  userInfoEndpoint: `${API_BASE}/v1/oauth/userinfo`,
};

// narratalk://auth/callback in dev-client and release builds (the app's
// registered scheme). Must match a redirect URI registered on the narratalk
// service principal.
export const REDIRECT_URI = AuthSession.makeRedirectUri({
  scheme: 'narratalk',
  path: 'auth/callback',
});

const K_ACCESS = 'narraid.access';
const K_REFRESH = 'narraid.refresh';
const K_EXPIRES = 'narraid.expires_at';

// Refresh when within this window of expiry, so an in-flight request never
// carries a token that dies mid-call.
const EXPIRY_SKEW_MS = 60 * 1000;

export interface NarraIdUser {
  sub: string;
  email?: string;
  name?: string;
  handle?: string;
}

interface StoredTokens {
  access: string;
  refresh: string | null;
  expiresAt: number; // epoch ms
}

async function persist(t: StoredTokens): Promise<void> {
  // Refresh token first: if the process dies between writes, holding a valid
  // refresh with a stale access token recovers; the reverse strands the user.
  if (t.refresh) await SecureStore.setItemAsync(K_REFRESH, t.refresh);
  await SecureStore.setItemAsync(K_ACCESS, t.access);
  await SecureStore.setItemAsync(K_EXPIRES, String(t.expiresAt));
}

async function loadStored(): Promise<StoredTokens | null> {
  const [access, refresh, expires] = await Promise.all([
    SecureStore.getItemAsync(K_ACCESS),
    SecureStore.getItemAsync(K_REFRESH),
    SecureStore.getItemAsync(K_EXPIRES),
  ]);
  if (!access) return null;
  return { access, refresh, expiresAt: Number(expires ?? 0) };
}

function fromTokenResponse(r: AuthSession.TokenResponse, prevRefresh: string | null): StoredTokens {
  return {
    access: r.accessToken,
    // Rotation: the substrate issues a new refresh token on every grant. Keep
    // the previous one only if the response somehow omitted it.
    refresh: r.refreshToken ?? prevRefresh,
    expiresAt: (r.issuedAt + (r.expiresIn ?? 600)) * 1000,
  };
}

/** True when a session exists (a refresh token, or an unexpired access token). */
export async function hasNarraIdSession(): Promise<boolean> {
  const t = await loadStored();
  if (!t) return false;
  return Boolean(t.refresh) || Date.now() < t.expiresAt - EXPIRY_SKEW_MS;
}

/**
 * Interactive sign-in: opens the system auth sheet on the substrate's
 * /v1/oauth/authorize, which bounces through accounts.narranetwork.com
 * (Kratos, butterfly-branded) and returns with a code. Resolves once tokens
 * are stored; throws on user cancel or a failed exchange.
 */
export async function signInWithNarraId(): Promise<void> {
  const request = new AuthSession.AuthRequest({
    clientId: CLIENT_ID,
    redirectUri: REDIRECT_URI,
    scopes: SCOPE,
    responseType: AuthSession.ResponseType.Code,
    usePKCE: true,
    extraParams: { audience: AUDIENCE },
  });
  const result = await request.promptAsync(DISCOVERY);
  if (result.type !== 'success' || !result.params['code']) {
    throw new Error(result.type === 'cancel' || result.type === 'dismiss'
      ? 'sign_in_cancelled'
      : `sign_in_failed:${result.type}`);
  }

  const token = await AuthSession.exchangeCodeAsync(
    {
      clientId: CLIENT_ID,
      code: result.params['code'],
      redirectUri: REDIRECT_URI,
      extraParams: {
        code_verifier: request.codeVerifier ?? '',
        audience: AUDIENCE,
      },
    },
    DISCOVERY,
  );
  await persist(fromTokenResponse(token, null));
}

// Single-flight refresh. Rotation + reuse detection server-side means two
// concurrent refreshes with the same token look like theft and revoke the
// family; every caller awaits the same in-flight promise instead.
let refreshInFlight: Promise<string | null> | null = null;

async function refreshLocked(stored: StoredTokens): Promise<string | null> {
  if (!stored.refresh) return null;
  try {
    const token = await AuthSession.refreshAsync(
      {
        clientId: CLIENT_ID,
        refreshToken: stored.refresh,
        extraParams: { audience: AUDIENCE },
      },
      DISCOVERY,
    );
    const next = fromTokenResponse(token, stored.refresh);
    await persist(next);
    return next.access;
  } catch {
    // Refresh refused (revoked family, expired, offline). Keep whatever we
    // had; callers treat null as signed-out only when nothing is usable.
    return Date.now() < stored.expiresAt ? stored.access : null;
  }
}

/**
 * A live NarraID access token, refreshing (single-flight) when near expiry.
 * Returns null when there is no usable session; the UI should route to
 * sign-in.
 */
export async function getNarraIdAccessToken(): Promise<string | null> {
  const stored = await loadStored();
  if (!stored) return null;
  if (Date.now() < stored.expiresAt - EXPIRY_SKEW_MS) return stored.access;
  if (!refreshInFlight) {
    refreshInFlight = refreshLocked(stored).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/** OIDC userinfo for the signed-in identity (email, name, handle). */
export async function getNarraIdUser(): Promise<NarraIdUser | null> {
  const access = await getNarraIdAccessToken();
  if (!access) return null;
  const res = await fetch(DISCOVERY.userInfoEndpoint as string, {
    headers: { authorization: `Bearer ${access}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as NarraIdUser;
}

/**
 * Sign out: best-effort server-side revocation, then drop the Keychain
 * entries. Local state always clears even when the network call fails.
 */
export async function signOutNarraId(): Promise<void> {
  const stored = await loadStored();
  if (stored?.refresh) {
    try {
      await fetch(DISCOVERY.revocationEndpoint as string, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token: stored.refresh,
          token_type_hint: 'refresh_token',
          client_id: CLIENT_ID,
        }).toString(),
      });
    } catch {
      // Offline sign-out is still a sign-out.
    }
  }
  await Promise.all([
    SecureStore.deleteItemAsync(K_ACCESS).catch(() => {}),
    SecureStore.deleteItemAsync(K_REFRESH).catch(() => {}),
    SecureStore.deleteItemAsync(K_EXPIRES).catch(() => {}),
  ]);
}
