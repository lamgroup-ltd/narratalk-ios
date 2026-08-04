/**
 * NarraID commerce client for NarraTalk mobile (ADR-0040 + ADR-0041).
 *
 * IMPORTANT: this talks to the SUBSTRATE (api.narranetwork.com) with the
 * NarraID access token, not to the NarraTalk backend. src/lib/api.ts is the
 * NarraChat client and points at narratalk.app with a different token. Two
 * clients, two systems:
 *
 *   api.ts       -> narratalk.app     -> messages, walls, calls (app data)
 *   commerce.ts  -> api.narranetwork  -> who you are, what you consented to
 *
 * That split IS the architecture (ADR-0040): NarraTalk executes commerce,
 * the substrate records the human facts. Storefronts, carts, and checkout
 * will live in api.ts when the backend has them. Everything here is the
 * part that belongs to the person: their address book, and their consent
 * for a specific address to be released for a specific gift.
 *
 * The trust rule this file exists to keep (ADR-0041): the person sending
 * you something NEVER sees your address. They pay; you pick where it goes;
 * the courier gets it once. Nothing in this client can leak an address to a
 * sender, because the substrate has no endpoint that would.
 *
 * Every route here is mounted only when the substrate's
 * NARRAID_ENABLE_COMMERCE flag is on. While it is off (today), calls answer
 * 404 and the screens render their "not available yet" state rather than an
 * error. See isCommerceUnavailable below.
 */
import { getNarraIdAccessToken } from './narraid';

const SUBSTRATE_BASE = 'https://api.narranetwork.com';

/** Thrown for any non-2xx from the substrate, with the problem-code intact. */
export class CommerceError extends Error {
  readonly status: number;
  /** RFC 7807 `code` from the substrate, e.g. 'address_limit_reached'. */
  readonly code: string | undefined;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'CommerceError';
    this.status = status;
    this.code = code;
  }
}

/**
 * True when the commerce surface is not mounted on the substrate (the
 * feature flag is off). Screens use this to show "coming soon" rather than
 * "something went wrong", because nothing is actually wrong.
 */
export function isCommerceUnavailable(e: unknown): boolean {
  return e instanceof CommerceError && e.status === 404;
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await getNarraIdAccessToken();
  if (!token) throw new CommerceError('Not signed in to NarraID.', 401);

  const res = await fetch(`${SUBSTRATE_BASE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }

  if (!res.ok) {
    const p = parsed as { title?: string; detail?: string; code?: string } | undefined;
    throw new CommerceError(
      p?.detail || p?.title || `Request failed (${res.status}).`,
      res.status,
      p?.code,
    );
  }
  return parsed as T;
}

// ----------------------------------------------------------- address book

/**
 * What the owner types in. The substrate encrypts this under the person's
 * own key before it touches disk, and only two things ever see it again:
 * this app when the owner opens their own address book, and the courier
 * once, at redemption.
 */
export interface AddressContent {
  recipient_name?: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postal_code?: string;
  phone?: string;
  notes?: string;
}

export interface Address {
  id: string;
  label: string;
  country_code: string;
  created_at: string;
  content: AddressContent;
}

/** The person's own addresses, decrypted for them and nobody else. */
export async function listAddresses(): Promise<Address[]> {
  const r = await req<{ addresses: Address[] }>('GET', '/v1/identities/me/addresses');
  return r.addresses ?? [];
}

export async function addAddress(input: {
  label: string;
  country_code: string;
  content: AddressContent;
}): Promise<{ id: string; label: string; country_code: string }> {
  return req('POST', '/v1/identities/me/addresses', input);
}

export async function removeAddress(addressId: string): Promise<void> {
  await req<void>('DELETE', `/v1/identities/me/addresses/${addressId}`);
}

/** ADR-0041 decision 1: the substrate caps the book at ten. */
export const ADDRESS_LIMIT = 10;

// ------------------------------------------------------- deliver-to grants

export type DeliverToStatus = 'pending' | 'released' | 'revoked' | 'fulfilled' | 'expired';

/**
 * A request to release ONE address for ONE gift. Created by the app that is
 * fulfilling the order; approved (or refused) only by the person receiving.
 *
 * Note what is NOT here: the sender. The substrate does not put them on this
 * record's read path, so this app cannot accidentally render "X is sending
 * you something, here is your address they can see." They cannot see it.
 */
export interface DeliverToGrant {
  id: string;
  engagement_id: string;
  address_id: string | null;
  status: DeliverToStatus;
  approved_at: string | null;
  released_at: string | null;
  fulfilled_at: string | null;
  expires_at: string;
  created_at: string;
}

export async function listDeliverToGrants(): Promise<DeliverToGrant[]> {
  const r = await req<{ grants: DeliverToGrant[] }>('GET', '/v1/identities/me/deliver-to-grants');
  return r.grants ?? [];
}

/** Choose which address this one gift goes to. Consent, given once. */
export async function approveDeliverToGrant(
  grantId: string,
  addressId: string,
): Promise<{ id: string; status: DeliverToStatus }> {
  return req('POST', `/v1/identities/me/deliver-to-grants/${grantId}/approve`, {
    address_id: addressId,
  });
}

/** Change your mind, any time before the courier collects it. */
export async function revokeDeliverToGrant(grantId: string): Promise<void> {
  await req<void>('POST', `/v1/identities/me/deliver-to-grants/${grantId}/revoke`);
}

/** Grants still waiting on the person, newest first. */
export function pendingGrants(grants: DeliverToGrant[]): DeliverToGrant[] {
  const now = Date.now();
  return grants
    .filter((g) => g.status === 'pending' && new Date(g.expires_at).getTime() > now)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/**
 * Grants whose address already went to the courier. Kept visible because the
 * receipt belongs to the recipient: they should be able to see that their
 * address was released, and when.
 */
export function releasedGrants(grants: DeliverToGrant[]): DeliverToGrant[] {
  return grants
    .filter((g) => g.status === 'released' || g.status === 'fulfilled')
    .sort((a, b) => ((a.released_at ?? '') < (b.released_at ?? '') ? 1 : -1));
}

// ------------------------------------------------------------ spend grants

export interface SpendGrant {
  id: string;
  grantor_identity_id: string;
  grantee_identity_id: string;
  engagement_id: string | null;
  ceiling_minor: number;
  currency: string;
  status: 'active' | 'revoked' | 'expired';
  expires_at: string;
}

/**
 * Let someone spend on your behalf, up to a ceiling, until a date. One-shot
 * when engagement_id is set at the substrate; standing otherwise.
 */
export async function createSpendGrant(input: {
  grantee_identity_id: string;
  ceiling_minor: number;
  currency: string;
  expires_in_seconds?: number;
}): Promise<{ id: string; status: string }> {
  return req('POST', '/v1/identities/me/spend-grants', input);
}

export async function revokeSpendGrant(grantId: string): Promise<void> {
  await req<void>('POST', `/v1/identities/me/spend-grants/${grantId}/revoke`);
}

/** Money for humans: 15000 + 'CAD' -> '$150.00'. */
export function formatMinor(minor: number, currency: string): string {
  const major = minor / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(major);
  } catch {
    return `${major.toFixed(2)} ${currency}`;
  }
}
