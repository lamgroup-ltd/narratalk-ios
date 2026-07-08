/**
 * NarraTalk session exchange.
 * The API does not accept raw Clerk JWTs. We exchange once at sign-in:
 *   POST /v1/session/exchange  (Authorization: Bearer <clerkToken>)
 *   -> { token: string }  (stable NarraTalk token)
 *
 * The NarraTalk token is cached in memory for the lifetime of the JS process.
 * On a 401 we re-exchange once, then throw if it fails again.
 */

const BASE = 'https://narratalk.app';

let cached: string | null = null;
let cachedAt = 0;
// Re-exchange proactively, well before the server-side token TTL, so an in-use session never
// goes stale mid-use. The exchange is cheap and uses Clerk's always-fresh JWT.
const REFRESH_AFTER_MS = 30 * 60 * 1000; // 30 minutes

export function clearNarraToken(): void {
  cached = null;
  cachedAt = 0;
}

/**
 * Exchange a Clerk JWT for a stable NarraTalk bearer token.
 * Caches the result in memory; call clearNarraToken() on sign-out.
 */
export async function exchangeToken(clerkToken: string): Promise<string> {
  const res = await fetch(`${BASE}/v1/session/exchange`, {
    method: 'POST',
    headers: { authorization: `Bearer ${clerkToken}` },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`exchange ${res.status}: ${text || res.statusText}`);
  }
  const data = (await res.json()) as { token: string };
  cached = data.token;
  cachedAt = Date.now();
  return data.token;
}

/**
 * Get the NarraTalk bearer. If not cached, exchanges via getClerkToken().
 * On 401 from a downstream call, call clearNarraToken() then getNarraToken() again to re-exchange.
 */
export async function getNarraToken(getClerkToken: () => Promise<string | null>): Promise<string> {
  // Serve the cached token while it is still fresh.
  if (cached && Date.now() - cachedAt < REFRESH_AFTER_MS) return cached;
  // Otherwise (re)exchange. Crucially, a failed refresh must NOT break a request when we still
  // hold a token that may well be valid: fall back to the cached token and let a real 401 (which
  // clears the cache in api.ts) force the next re-exchange.
  try {
    const clerk = await getClerkToken();
    if (!clerk) {
      if (cached) return cached;
      throw new Error('Not authenticated');
    }
    return await exchangeToken(clerk);
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}
