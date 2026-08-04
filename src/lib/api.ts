/**
 * NarraTalk API client for mobile.
 * Mirrors the web client at apps/narratalk-web/src/lib/api.ts exactly.
 * Calling convention: api.method(bearer, ...args) so screens pass the bearer first.
 */
import { clearNarraToken } from './session';

const BASE = 'https://narratalk.app';

/**
 * Thrown when the server replies 429 (rate limited). Callers (e.g. the composer
 * send path) can detect it via `err instanceof RateLimitError` or `err.code ===
 * 'rate_limited'` and show a brief, non-blocking caution instead of failing
 * silently. `retryAfterSeconds` is parsed from the Retry-After header when present.
 */
export class RateLimitError extends Error {
  readonly code = 'rate_limited' as const;
  readonly retryAfterSeconds?: number;
  constructor(message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** True when an unknown error is a rate-limit (429) error. */
export function isRateLimitError(e: unknown): e is RateLimitError {
  return (
    e instanceof RateLimitError ||
    (typeof e === 'object' && e !== null && (e as { code?: string }).code === 'rate_limited')
  );
}

/** Absolutize a media URL for native <Image>. Backend returns some URLs root-relative
 *  (e.g. /v1/uploads/file/<key>); RN needs absolute. Public endpoint, no auth header needed. */
export function mediaUrl(u?: string | null): string | undefined {
  if (!u) return undefined;
  if (/^(https?:|data:|file:|content:|asset:|ph:)/i.test(u)) return u; // already absolute / local
  return BASE + (u.startsWith('/') ? u : '/' + u);
}

async function req<T>(
  bearer: string,
  method: string,
  path: string,
  body?: unknown,
  opts?: { timeoutMs?: number },
): Promise<T> {
  // Bound every request so a dead / half-open iOS socket (common after backgrounding, carrier
  // handoff, captive portals) cannot hang the promise forever, which used to freeze a "sending"
  // bubble and the composer indefinitely. Default 30s; callers like sendMessage pass a tighter one.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 30000);
  const init: RequestInit = {
    method,
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    signal: controller.signal,
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch (e) {
    if (controller.signal.aborted) throw new Error(`${method} ${path} timed out`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    // A 401 means our cached NarraTalk token is stale/invalid. Drop it so the very next
    // getToken() re-exchanges for a fresh one and the app recovers on the next request,
    // instead of staying stuck (every call 401ing, threads blanking, sends silently
    // failing) until a full app restart.
    if (res.status === 401) clearNarraToken();
    const text = await res.text().catch(() => '');
    // Map 429 to a typed RateLimitError so callers show a non-blocking "slow down" hint (with
    // Retry-After) instead of treating it as a generic failure that retries straight into another 429.
    if (res.status === 429) {
      const ra = res.headers.get('retry-after');
      throw new RateLimitError(text || 'rate_limited', ra ? parseInt(ra, 10) : undefined);
    }
    throw new Error(`${method} ${path} ${res.status}: ${text || res.statusText}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// --- DTO types matching the server shapes exactly ---

export interface StreamToken {
  token: string;
  expiresAt: string;
}

export interface TranslateResult {
  translatedText: string;
  sourceLanguage?: string;
  targetLanguage: string;
  confidence?: number;
  source?: 'cache' | 'ai_fallback';
  translationKey?: string;
}

export type ImplicitSignal =
  | 'sent_as_is'
  | 'edited_and_sent'
  | 'discarded'
  | 'receiver_responded_normally'
  | 'receiver_expressed_confusion';

export type NotificationStyleDto = 'preview' | 'no_preview' | 'off';

export interface ChatPreferencesDto {
  preferredLanguage?: string;
  autoTranslate: boolean;
  quietHoursStart?: number;
  quietHoursEnd?: number;
  /** How push notifications show content: preview = full text, no_preview = "New message", off = silent. */
  notificationStyle?: NotificationStyleDto;
  /** WhatsApp reciprocity: off means others stop seeing my read state AND I stop seeing theirs. */
  readReceipts?: boolean;
  /** What the story composer prefills. */
  storyDefaultAudience?: 'everyone' | 'close_friends' | 'family' | 'work_contacts';
  /** Who can message me: true = strangers land in chats; false = they land in message requests. */
  acceptsColdMessages?: boolean;
}

export interface WhoAmI {
  identityId: string;
  actorKind: string;
  scope?: string;
}

export interface ConversationSummaryDto {
  id: string;
  type: string;
  title?: string;
  contextType?: string;
  contextId?: string;
  createdByIdentityId?: string;
  createdAt: string;
  archivedAt?: string;
  /** This member's mute expiry (ISO). Absent or in the past = not muted. */
  mutedUntil?: string;
  unreadCount?: number;
  lastMessage?: {
    id: string;
    body?: string;
    senderIdentityId?: string;
    sentAt: string;
    type: string;
  };
  memberIds?: string[];
}

export interface StickerPack {
  id: string;
  slug: string;
  name: string;
  description?: string;
  priceCents: number;
  currency: string;
  isAnimated: boolean;
  status: string;
  artMetadata?: Record<string, unknown>;
}

export interface Sticker {
  id: string;
  packId: string;
  slug: string;
  artUrl: string;
  animationUrl?: string;
  displayOrder: number;
}

/** Kept for backward compat with any screen that imported it by the old name. */
export type ConversationDto = ConversationSummaryDto;

export interface MessageDto {
  id: string;
  conversationId: string;
  senderIdentityId: string;
  type: 'text' | 'media' | 'voice' | 'sticker' | 'system' | 'inquiry_card' | 'listing_card' | 'file_share';
  body?: string;
  payload?: Record<string, unknown>;
  sentAt: string;
  editedAt?: string;
  replyToMessageId?: string;
  reactions?: { emoji: string; count: number; mine: boolean }[];
  /** Server-computed scam-pattern signal on inbound messages from non-confirmed contacts. */
  scamRisk?: { score: number; reasons: string[] };
  /**
   * Optional read state for OUTGOING messages (additive, client status ticks). The backend does
   * not send this yet; when present and true, an outgoing bubble shows a double check instead of
   * a single check. Absent or false degrades to the single check. Read receipts are otherwise out
   * of scope.
   */
  readByOther?: boolean;
  /**
   * Client-only marker. The realtime message.deleted event has no body, so instead of
   * dropping the row (which makes a message silently vanish, looking like a bug), we keep
   * it in state with deleted=true and render a muted "This message was deleted" tombstone.
   * Not sent by, or persisted to, the backend.
   */
  deleted?: boolean;
  /**
   * Client-only send state for OUTGOING optimistic messages. `idempotencyKey` is the stable key
   * sent with the POST so a retry dedupes server-side (ON CONFLICT idempotency_key); `failed` is
   * set when the send did not go through (timeout, offline, non-recoverable error) so the bubble
   * shows a red "!" + tap-to-retry instead of a clock that spins forever. Neither is sent by, or
   * persisted to, the backend.
   */
  idempotencyKey?: string;
  failed?: boolean;
}

/**
 * Content-to-messaging bridge refs. The backend /v1/messages payload is freeform JSONB with
 * no schema validation, so a story-reply or a shared-moment rides INSIDE a normal type:'text'
 * message's payload (no backend change). The sender writes one of these under payload.storyReply
 * or payload.sharedMoment; the conversation thread reads it back (with casts) and renders a card
 * above the normal bubble text. Both are self-describing so the renderer needs no extra fetch.
 */

/** Reply-to-a-story context attached to a text message (payload.storyReply). */
export interface StoryReplyRef {
  kind: 'story_reply';
  storyId: string;
  authorIdentityId: string;
  authorName?: string;
  storyKind: 'image' | 'video' | 'text';
  /** From the story's mediaRef.url (image) or poster (video). Absent for text stories. */
  thumbnailUrl?: string;
  /** The story body, truncated to ~80 chars. */
  snippet?: string;
}

/** Shared-moment context attached to a text message (payload.sharedMoment). */
export interface SharedMomentRef {
  kind: 'shared_moment';
  momentId: string;
  authorIdentityId: string;
  authorName?: string;
  /** moment.type (e.g. 'short', 'photo'). */
  momentType: string;
  /** moment.media[0].poster or .url. */
  posterUrl?: string;
  /** Caption, truncated. */
  caption?: string;
}

/** One row of call history (mirrors the backend CallSessionRecord). */
export interface CallHistoryItem {
  id: string;
  conversationId: string;
  initiatorIdentityId: string;
  kind: 'voice' | 'video';
  status: string;
  startedAt: string;
  answeredAt?: string;
  endedAt?: string;
  durationSeconds?: number;
  endReason?: string;
}

export interface ChatProfileDto {
  identityId: string;
  displayName: string;
  handle?: string;
  avatarUrl?: string;
  bio?: string;
  location?: string;
  nowPlaying?: string;
  statusMessage?: string;
  verificationTier: string;
  acceptsColdMessages: boolean;
  /**
   * Presence: ISO timestamp of the person's last activity. Drives the conversation header
   * ("Active now" when recent, otherwise "last seen <time>"). Additive and optional: the backend
   * populates it once last-seen tracking ships; absent, the header degrades to "Active now".
   */
  lastSeenAt?: string;
}

// ProfileLocation and ProfileDto mirror apps/narratalk-web/src/lib/api.ts exactly.
export interface ProfileLocation {
  city?: string;
  country?: string;
}

export type ProfileVisibilityLevel = 'public' | 'connections' | 'private';

export interface ProfileDto {
  /** Per-field visibility map (NarraGraph-enforced). Absent fields default to public. */
  visibility?: Record<string, ProfileVisibilityLevel>;
  identityId: string;
  displayName: string;
  handle?: string;
  avatarUrl?: string;
  bio?: string;
  location?: ProfileLocation;
  languagesNative?: string[];
  birthDate?: string;
  showBirthYear?: boolean;
  gender?: string;
  phone?: string;
}

export interface UpdateProfileInput {
  displayName: string;
  handle?: string;
  avatarUrl?: string;
  bio?: string;
  location?: ProfileLocation;
  languagesNative?: string[];
  birthDate?: string;
  showBirthYear?: boolean;
  gender?: string;
  phone?: string;
}

// --- Call sessions ---

export interface CallSession {
  id: string;
  conversationId: string;
  initiatorIdentityId: string;
  kind: 'voice' | 'video';
  status: 'initiated' | 'ringing' | 'active' | 'ended' | 'missed' | 'failed';
  provider: string;
  providerCallId?: string;
  startedAt: string;
  answeredAt?: string;
  endedAt?: string;
  durationSeconds?: number;
  /** LiveKit room name for this call. */
  room?: string;
  /** LiveKit join credentials for the caller; null when LiveKit is not configured. */
  livekit?: { token: string; url: string } | null;
}

export interface StartCallInput {
  conversationId: string;
  kind: 'voice' | 'video';
  inviteIdentityIds: string[];
}

/** @deprecated use WhoAmI. MeDto is removed; whoami no longer returns displayName/handle/avatar. */
export type MeDto = WhoAmI;

/** @deprecated members are not embedded in conversation; use resolveChatProfiles with memberIds. */
export interface MemberDto {
  identityId: string;
  displayName: string;
  avatarUrl?: string;
}

export interface PersonResult {
  identityId: string;
  displayName: string;
  handle?: string;
  verificationTier: string;
  avatarUrl?: string;
  location?: string;
}

export interface Connection {
  id: string;
  identityA: string;
  identityB: string;
  type: string;
  confirmedByA: boolean;
  confirmedByB: boolean;
}

export interface Suggestion {
  identityId: string;
  displayName: string;
  reason:
    | { kind: 'mutual_connections'; mutualCount: number }
    | { kind: 'same_business'; businessId: string };
}

/** A pending invite to someone not on NarraNetwork yet (held as a consent-gated edge). */
export interface PendingInvite {
  id: string;
  contactHash: string;
  type: string;
  status: 'pending' | 'resolved' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string;
}

// --- Moments Board (the persistent social feed) ---
// DTOs mirror apps/narratalk-web/src/lib/api.ts lines 139-196 exactly.

export type MomentType = 'moment' | 'short';
export type MomentReactionType = 'like' | 'heart' | 'congrats' | 'haha' | 'surprised' | 'sad' | 'angry';
export type MomentCollabState = 'invited' | 'accepted' | 'declined' | 'removed';

export interface MomentMedia {
  url: string;
  isVideo?: boolean;
  duration?: string;
  ratio?: string;
  /** True while a raw video is still being transcoded to the optimized file. */
  processing?: boolean;
  /** A server-generated still frame (video only), shown as a thumbnail so tiles never load video. */
  poster?: string;
  /** AI photo description (one factual line), stored for SEO alt text / search. */
  alt?: string;
  /** Contributor identity for co-authored moments (set when a collaborator adds this item). */
  by?: string;
}

export interface MomentCollaboratorDto {
  momentId: string;
  identityId: string;
  inviterId: string;
  state: MomentCollabState;
  canAddMedia: boolean;
  invitedAt: string;
  respondedAt?: string;
}

export interface MomentInviteDto {
  momentId: string;
  inviterId: string;
  invitedAt: string;
}

export interface MomentDto {
  id: string;
  authorIdentityId: string;
  type: MomentType;
  media: MomentMedia[];
  caption?: string;
  captionLang?: string;
  aspectRatio?: string;
  audienceKind: StoryAudienceKind;
  likeCount: number;
  commentCount: number;
  liked: boolean;
  /** Whether the caller has saved (bookmarked) this moment. Private to the caller. */
  saved: boolean;
  /** Whether the caller has already viewed this moment (cross-device "seen"). Backend-provided; absent on
   * older servers, so the client treats undefined as not-yet-seen and falls back to its local seen store. */
  viewed?: boolean;
  myReaction?: MomentReactionType;
  /** Accepted co-authors on this moment. Populated by listMyMoments. */
  withIds?: string[];
  /** Total play count. Backend-provided; absent on older servers (treat undefined as hidden). */
  viewCount?: number;
  createdAt: string;
}

export interface MomentCommentDto {
  id: string;
  momentId: string;
  authorIdentityId: string;
  parentCommentId?: string;
  body: string;
  bodyLang?: string;
  createdAt: string;
}

// --- Stories (24h audience-controlled) ---
// Types and endpoints mirror apps/narratalk-web/src/lib/api.ts exactly.

export type StoryKind = 'image' | 'video' | 'text';
export type StoryAudienceKind = 'everyone' | 'close_friends' | 'family' | 'work_contacts' | 'custom_list';

export interface StoryDto {
  id: string;
  authorIdentityId: string;
  kind: StoryKind;
  /** { url: string } for image/video stories */
  mediaRef?: Record<string, unknown>;
  body?: string;
  audienceKind: StoryAudienceKind;
  customAudience: string[];
  postedAt: string;
  expiresAt: string;
  /** Whether I have already viewed this story. Drives the seen/unseen ring on the rail. Backend
   * provided (listVisibleStories); absent on older servers, so treat undefined as not-yet-viewed. */
  viewedByMe?: boolean;
}

export interface StoryViewDto {
  viewerIdentityId: string;
  viewedAt: string;
}

/** What the server returns from POST /v1/uploads/direct. Mirrors FileRef in web api.ts. */
export interface FileRef {
  fileUrl: string;
  name: string;
  contentType: string;
  size: number;
  key?: string;
}

// --- Photowall (private, invite-only board surface) ---
// Types mirror apps/narratalk-web/src/lib/api.ts exactly (lines 207-281).

export type WallGiftState = 'pending' | 'placed' | 'dismissed';
export interface WallGiftDto {
  id: string;
  wallId: string;
  senderIdentityId: string;
  kind: WallItemKind;
  media: Record<string, unknown>;
  message?: string;
  fromLabel?: string;
  state: WallGiftState;
  createdAt: string;
}
export type WallItemKind =
  | 'photo' | 'video' | 'blog' | 'sticky' | 'sharpie' | 'sticker' | 'magnet' | 'decor' | 'washi' | 'card' | 'slot';

export interface WallItemDto {
  id: string;
  wallId: string;
  contributorIdentityId: string;
  kind: WallItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  z: number;
  props: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WallDto {
  id: string;
  ownerIdentityId: string;
  title?: string;
  surface: string;
  presetKey?: string;
  canvasH: number;
  createdAt: string;
  updatedAt: string;
}

export interface WallBundleDto extends WallDto {
  role: 'owner' | 'invitee';
  items: WallItemDto[];
}

export interface WallItemMove {
  id: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rot?: number;
  z?: number;
}

// --- Spaces & channels (Discord-style) ---
// Mirrors web api.ts SpaceDto / ChannelDto exactly.

export interface SpaceDto {
  id: string;
  name: string;
  slug?: string;
  visibility: 'public' | 'private';
  iconUrl?: string;
  description?: string;
  ownerIdentityId: string;
  createdAt: string;
  myRole?: 'owner' | 'admin' | 'member';
  memberCount?: number;
}

export interface ChannelDto {
  id: string;
  spaceId: string;
  /** Channels reuse conversations for messages. Navigate to conversation/[conversationId] to view. */
  conversationId: string;
  categoryId?: string;
  name: string;
  topic?: string;
  kind: 'text' | 'voice';
  position: number;
  createdAt: string;
}

// --- Safety types ---

export type ReportReason =
  | 'spam' | 'scam' | 'harassment' | 'impersonation'
  | 'inappropriate_content' | 'child_safety' | 'other';

export interface ReportInput {
  targetType: 'message' | 'conversation' | 'account' | 'media';
  targetId: string;
  reason: ReportReason;
  detail?: string;
}

export interface BlockedIdentityDto {
  blockedIdentityId: string;
  reason?: string;
  createdAt: string;
}

export interface ConsentDto {
  consentType: string;
  status: 'granted' | 'revoked' | 'pending';
  grantedAt?: string;
  revokedAt?: string;
  expiresAt?: string;
}

// --- Conversation member ---

export interface ConversationMember {
  identityId: string;
  role: 'owner' | 'admin' | 'member';
  state: 'active' | 'request_pending' | 'left' | 'removed';
  joinedAt: string | null;
}

// --- Address register (relationship-aware translation) ---
// Mirrors apps/narratalk-web/src/lib/api.ts AddressTerm / AddressProposalDto exactly.

export interface AddressTerm {
  toIdentityId: string;
  language: string;
  addresseeTerm: string; // how I address them (2nd person), e.g. 'Anh'
  selfTerm: string;      // how I refer to myself when speaking to them (1st person), e.g. 'em'
  role?: string;
  roleLabel?: string;
  region?: string;
}

/** A pending proposal of how two people address each other, awaiting my approval. */
export interface AddressProposalDto {
  id: string;
  fromIdentityId: string;
  toIdentityId: string;
  language: string;
  bAddresseeTerm: string; // proposed: how I would address them
  bSelfTerm: string;      // proposed: how I refer to myself to them
  status: 'pending' | 'approved' | 'denied';
}

export interface InferRegisterResult {
  detected: boolean;
  confidence: number;
  relationshipType: string;
  pairLabel: string | null;
  myRegister: { firstPerson: string; secondPerson: string } | null;
  theirRegister: { firstPerson: string; secondPerson: string } | null;
}

/**
 * A thing for sale. Mirrors the server's itemDto in
 * apps/narratalk-api/src/routes/orders.ts.
 *
 * Only ACTIVE items are ever returned, so there is no status field here: if
 * you can see it, you can buy it.
 */
export interface StorefrontItemDto {
  id: string;
  title: string;
  description: string;
  price_minor: number;
  currency: string;
  emoji: string;
  seller_id: string;
  seller_name: string;
}

/**
 * A gift order. Mirrors the server's orderDto.
 *
 * Note what is NOT here and never will be: any address, and any card detail.
 * The sender's view of their own gift is who, what, how much, and where in
 * the journey (ADR-0041). `engagement_id` is the substrate's durable handle
 * for the transaction, which is what makes it reviewable later (ADR-0039).
 */
export interface GiftOrderDto {
  id: string;
  item_id: string;
  item_title: string;
  seller_id: string;
  seller_name: string;
  price_minor: number;
  currency: string;
  sender_identity_id: string;
  recipient_identity_id: string;
  note: string;
  status: 'awaiting_address' | 'preparing' | 'shipped' | 'delivered' | 'cancelled';
  placed_at: string;
  engagement_id: string;
}

// --- Lightweight client caches ---------------------------------------------
// CLAUDE.md principle 10: never refetch session-stable identity for no reason, and cache profile data
// for up to 60s. These module-level caches persist across screen mounts/tab switches (which otherwise
// re-fetched the same identity + profiles on every navigation). Same shape as src/lib/translation.ts:
// a result cache plus in-flight dedup so concurrent screens share one request.
const PROFILE_TTL_MS = 60_000;
let whoamiCache: { bearer: string; value: WhoAmI } | null = null;
let whoamiInflight: { bearer: string; p: Promise<WhoAmI> } | null = null;
const profileCache = new Map<string, { value: ChatProfileDto; at: number }>();
const profileInflight = new Map<string, Promise<void>>();

/** Clear all client caches. Call on sign-out so a new account never sees the previous one's cache. */
export function clearApiCaches(): void {
  whoamiCache = null;
  whoamiInflight = null;
  profileCache.clear();
  profileInflight.clear();
}

// --- API methods ---

export const api = {
  /**
   * GET /v1/whoami -> WhoAmI
   * NOTE: the response has no displayName/handle/avatar. Use resolveChatProfiles for that.
   * Cached for the session (identity never changes); concurrent callers share one request.
   */
  whoami: (bearer: string): Promise<WhoAmI> => {
    if (whoamiCache && whoamiCache.bearer === bearer) return Promise.resolve(whoamiCache.value);
    if (whoamiInflight && whoamiInflight.bearer === bearer) return whoamiInflight.p;
    const p = req<WhoAmI>(bearer, 'GET', '/v1/whoami')
      .then((v) => { whoamiCache = { bearer, value: v }; whoamiInflight = null; return v; })
      .catch((e) => { whoamiInflight = null; throw e; });
    whoamiInflight = { bearer, p };
    return p;
  },

  /**
   * GET /v1/conversations -> { results: ConversationSummaryDto[] }
   * Unwraps .results. Old client returned the raw array, which was wrong.
   */
  listConversations: async (bearer: string): Promise<ConversationSummaryDto[]> => {
    const data = await req<{ results: ConversationSummaryDto[] }>(bearer, 'GET', '/v1/conversations');
    return data.results;
  },

  /**
   * GET /v1/conversations/:id -> ConversationSummaryDto (no wrapper)
   */
  getConversation: (bearer: string, id: string) =>
    req<ConversationSummaryDto>(bearer, 'GET', `/v1/conversations/${encodeURIComponent(id)}`),

  /**
   * GET /v1/conversations/:id/messages?limit=100[&before=<ISO>] -> { results: MessageDto[] }
   * Unwraps .results, then sorts ascending by sentAt (server sends newest first).
   * Pass `before` (an ISO timestamp) to fetch the page of messages with sent_at < before
   * (load-older pagination). The returned page is still sorted ascending.
   */
  listMessages: async (
    bearer: string,
    conversationId: string,
    limit = 100,
    before?: string,
  ): Promise<MessageDto[]> => {
    const data = await req<{ results: MessageDto[] }>(
      bearer,
      'GET',
      `/v1/conversations/${encodeURIComponent(conversationId)}/messages?limit=${limit}` +
        (before ? `&before=${encodeURIComponent(before)}` : ''),
    );
    return [...data.results].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  },

  /**
   * GET /v1/messages/search?q=&limit= -> { results: MessageDto[] }
   * Searches the caller's own messages (Nara Layer 1 recall via pg_trgm). q must be >= 2 chars.
   */
  // Per-conversation media/file browser (settings slice 3).
  listConversationMedia: async (
    bearer: string,
    conversationId: string,
    opts: { kinds?: string[]; before?: string; limit?: number } = {},
  ): Promise<MessageDto[]> => {
    const parts: string[] = [];
    if (opts.kinds?.length) parts.push(`kinds=${encodeURIComponent(opts.kinds.join(','))}`);
    if (opts.before) parts.push(`before=${encodeURIComponent(opts.before)}`);
    if (opts.limit) parts.push(`limit=${opts.limit}`);
    const data = await req<{ results: MessageDto[] }>(
      bearer,
      'GET',
      `/v1/conversations/${conversationId}/media${parts.length ? `?${parts.join('&')}` : ''}`,
    );
    return data.results;
  },
  // Clear chat FOR ME: my history empties; the other members see nothing change.
  clearConversation: (bearer: string, conversationId: string) =>
    req<{ ok: true }>(bearer, 'POST', `/v1/conversations/${conversationId}/clear`),
  searchMessages: async (bearer: string, q: string, limit = 30): Promise<MessageDto[]> => {
    const data = await req<{ results: MessageDto[] }>(
      bearer,
      'GET',
      `/v1/messages/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    );
    return data.results;
  },

  /**
   * GET /v1/calls/history?limit= -> { results: CallHistoryItem[] }
   * Recent calls across the caller's conversations (RLS-gated), newest first.
   */
  listCallHistory: async (bearer: string, limit = 50): Promise<CallHistoryItem[]> => {
    const data = await req<{ results: CallHistoryItem[] }>(bearer, 'GET', `/v1/calls/history?limit=${limit}`);
    return data.results;
  },

  /**
   * POST /v1/wedding-groups/auto-create -> { conversation, composition }
   * NarraGraph composes the wedding crew; the backend creates the group conversation and returns it.
   */
  weddingAutoCreate: (
    bearer: string,
    input: { weddingId: string; title?: string },
  ): Promise<{ conversation: { id: string }; composition: { memberCount: number; hiddenCount: number } }> =>
    req(bearer, 'POST', '/v1/wedding-groups/auto-create', input),

  /**
   * POST /v1/chat-profiles/resolve (NOT /v1/profiles/resolve)
   * Body: { identityIds }  ->  { results: ChatProfileDto[] }
   */
  resolveChatProfiles: async (bearer: string, identityIds: string[]): Promise<ChatProfileDto[]> => {
    if (identityIds.length === 0) return [];
    const now = Date.now();
    const ids = Array.from(new Set(identityIds));
    // Only fetch ids we do not have fresh (within the 60s TTL).
    const missing = ids.filter((id) => {
      const e = profileCache.get(id);
      return !e || now - e.at > PROFILE_TTL_MS;
    });
    if (missing.length > 0) {
      // Dedup: concurrent callers requesting the same missing set share one network request.
      const key = missing.slice().sort().join(',');
      let inflight = profileInflight.get(key);
      if (!inflight) {
        inflight = req<{ results: ChatProfileDto[] }>(bearer, 'POST', '/v1/chat-profiles/resolve', { identityIds: missing })
          .then((data) => {
            const at = Date.now();
            for (const p of data.results) profileCache.set(p.identityId, { value: p, at });
          })
          .finally(() => { profileInflight.delete(key); });
        profileInflight.set(key, inflight);
      }
      await inflight;
    }
    // Return the requested profiles (in request order), omitting any the server could not resolve.
    const out: ChatProfileDto[] = [];
    for (const id of ids) {
      const e = profileCache.get(id);
      if (e) out.push(e.value);
    }
    return out;
  },

  /**
   * POST /v1/conversations/:id/read
   * Best-effort; callers should .catch(() => {}).
   */
  markConversationRead: (bearer: string, id: string) =>
    req<void>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/read`),

  /** Register this device's push token with the server. 'ios-voip' is the PushKit token
   *  (CallKit ring-while-locked), delivered by the server via the .voip APNs topic only. */
  registerPush: (bearer: string, token: string, platform: 'android' | 'ios' | 'web' | 'ios-voip') =>
    req<{ ok: boolean }>(bearer, 'POST', '/v1/push/register', { token, platform }),

  /**
   * POST /v1/push/test -> diagnostic. Sends a push to MY own registered devices so the pipeline can
   * be verified on demand. `devices` is how many of my devices the server has a token for (0 means my
   * token never registered); `byPlatform.ios` should be >= 1 on an iPhone; `configured.apns` says
   * whether the server has APNs creds; `sent`/`failed` is the delivery result (the failure reason is
   * in the server logs).
   */
  testPush: (bearer: string): Promise<{
    devices: number;
    byPlatform: { ios: number; android: number; web: number };
    configured: { apns: boolean; fcm: boolean };
    sent: number;
    failed: number;
  }> => req(bearer, 'POST', '/v1/push/test', {}),

  /**
   * GET /v1/transport/token -> StreamToken
   * Mints a short-lived Centrifugo connection token (who you are on the websocket).
   */
  realtimeToken: (bearer: string) =>
    req<StreamToken>(bearer, 'GET', '/v1/transport/token'),

  /**
   * GET /v1/transport/subscription-token?conversationId=<id> -> StreamToken
   * Mints a per-channel subscription token (proves you are a member of this conversation).
   */
  subscriptionToken: (bearer: string, conversationId: string) =>
    req<StreamToken>(bearer, 'GET', '/v1/transport/subscription-token?conversationId=' + encodeURIComponent(conversationId)),

  /**
   * GET /v1/transport/subscription-token?channel=<channel> -> StreamToken
   * Mints a subscription token for an arbitrary private channel (e.g. user:<id>, moments:feed:<id>).
   * The server authorizes by channel prefix before minting.
   */
  channelToken: (bearer: string, channel: string) =>
    req<StreamToken>(bearer, 'GET', '/v1/transport/subscription-token?channel=' + encodeURIComponent(channel)),

  /**
   * POST /v1/translate
   * Translate text into the target language. Goes through narratalk-api -> NarraLanguage.
   * Pass senderId so the substrate can use the sender's profile language as the source.
   */
  translate: (
    bearer: string,
    input: {
      text: string;
      targetLanguage: string;
      sourceLanguage?: string;
      senderId?: string;
      conversationId?: string;
      domain?: 'wedding' | 'general';
      address?: { firstPerson?: string; secondPerson?: string };
    },
  ) => req<TranslateResult>(bearer, 'POST', '/v1/translate', input),

  /**
   * POST /v1/signal
   * Fire a passive implicit-correction/learning signal. Best-effort; callers swallow errors.
   */
  signal: (
    bearer: string,
    input: {
      translationKey: string;
      signal: ImplicitSignal;
      correctedText?: string;
      metadata?: Record<string, unknown>;
    },
  ) => req<{ ok: true }>(bearer, 'POST', '/v1/signal', input),

  /**
   * Translation cache packs (E2EE Directive P0.2): versioned slices of the shared
   * anonymous cache, resolved locally by src/lib/translation-packs.ts.
   */
  translationPackManifest: (bearer: string, pairs: string[]) =>
    req<{ packs: { pair: string; version: string; rows: number; bytes: number }[] }>(
      bearer,
      'GET',
      `/v1/translation-packs/manifest?pairs=${encodeURIComponent(pairs.join(','))}`,
    ),
  translationPack: (bearer: string, pair: string) =>
    req<unknown>(bearer, 'GET', `/v1/translation-packs/${encodeURIComponent(pair)}`),
  telexPackManifest: (bearer: string, languages: string[]) =>
    req<{ packs: { pair: string; version: string; rows: number; bytes: number }[] }>(
      bearer,
      'GET',
      `/v1/telex-packs/manifest?languages=${encodeURIComponent(languages.join(','))}`,
    ),
  telexPack: (bearer: string, language: string) =>
    req<unknown>(bearer, 'GET', `/v1/telex-packs/${encodeURIComponent(language)}`),

  /**
   * GET /v1/preferences -> ChatPreferencesDto
   * Load the user's chat preferences (preferredLanguage, autoTranslate, quiet hours).
   */
  getPreferences: (bearer: string) => req<ChatPreferencesDto>(bearer, 'GET', '/v1/preferences'),

  /**
   * The other person's primary (native) language, for the outbound translation preview when they have
   * not sent a message yet (so there is no inbound message to infer it from). Resolved on the caller's
   * behalf so NarraGraph visibility applies. Returns null when unknown.
   */
  profileLanguage: (bearer: string, identityId: string) =>
    req<{ language: string | null }>(bearer, 'GET', `/v1/profile-language/${identityId}`).then((r) => r.language),

  /**
   * PATCH /v1/preferences -> ChatPreferencesDto
   * Partial-update the user's chat preferences.
   */
  setPreferences: (bearer: string, prefs: Partial<ChatPreferencesDto>) =>
    req<ChatPreferencesDto>(bearer, 'PATCH', '/v1/preferences', prefs),

  /**
   * GET /v1/profile/me -> ProfileDto | null
   * Returns the signed-in user's NarraGraph profile. Null when no profile row exists yet.
   * Mirrors web api(bearer).getMyProfile().
   */
  getMyProfile: (bearer: string) => req<ProfileDto | null>(bearer, 'GET', '/v1/profile/me'),
  // Per-field profile visibility (Facebook-grade privacy). Partial patches merge server-side.
  updateProfileVisibility: (bearer: string, visibility: Record<string, ProfileVisibilityLevel>) =>
    req<ProfileDto>(bearer, 'PATCH', '/v1/profile/visibility', { visibility }),

  /**
   * PUT /v1/profile/me -> ProfileDto
   * Full-replace the signed-in user's NarraGraph profile fields.
   * Mirrors web api(bearer).updateMyProfile(input).
   */
  updateMyProfile: (bearer: string, input: UpdateProfileInput) =>
    req<ProfileDto>(bearer, 'PUT', '/v1/profile/me', input),

  /**
   * GET /v1/people/find?q=<q> -> { results: PersonResult[] }
   * Returns [] for queries under 2 chars (matches web behavior).
   */
  findPerson: async (bearer: string, q: string): Promise<PersonResult[]> => {
    if (q.trim().length < 2) return [];
    const data = await req<{ results: PersonResult[] }>(bearer, 'GET', `/v1/people/find?q=${encodeURIComponent(q.trim())}`);
    return data.results;
  },

  /**
   * GET /v1/connections?includeUnconfirmed=<bool> -> { results: Connection[] }
   * Lists the caller's connections (friends). Defaults to confirmed only.
   */
  listConnections: async (bearer: string, includeUnconfirmed = true): Promise<Connection[]> => {
    const data = await req<{ results: Connection[] }>(bearer, 'GET', `/v1/connections?includeUnconfirmed=${includeUnconfirmed}`);
    return data.results;
  },

  /**
   * POST /v1/conversations -> ConversationSummaryDto
   * Creates (or returns the existing) conversation.
   * For a direct DM: { type: 'direct', memberIdentityIds: [targetId], skipRequestGate: true }
   * For a group: { type: 'group', memberIdentityIds: [...ids], title?: string, skipRequestGate: true }
   * The server's find-or-create logic returns the existing direct conversation when one already exists.
   */
  createConversation: (
    bearer: string,
    input: {
      type: 'direct' | 'group';
      memberIdentityIds: string[];
      title?: string;
      skipRequestGate?: boolean;
    },
  ) => req<ConversationSummaryDto>(bearer, 'POST', '/v1/conversations', input),

  /**
   * POST /v1/uploads/direct?filename=<name>&contentType=<ct>&conversationId=<id>
   * Uploads raw bytes through the narratalk-api proxy (which PUTs to B2 server-side).
   * Returns FileRef: { fileUrl, name, contentType, size, key }.
   * Mirrors the web uploadFile helper: metadata in query, raw bytes as octet-stream body.
   */
  uploadFile: async (
    bearer: string,
    uri: string,
    filename: string,
    contentType: string,
    conversationId?: string,
    onProgress?: (fraction: number) => void,
  ): Promise<FileRef> => {
    const qs = new URLSearchParams({ filename, contentType });
    if (conversationId) qs.set('conversationId', conversationId);
    const url = `${BASE}/v1/uploads/direct?${qs.toString()}`;
    // Upload the picked file's REAL bytes via a raw XMLHttpRequest with a `{ uri }` body, NOT fetch().
    // React Native's native networking honors a `{ uri }` request body by streaming the file's contents
    // (convertRequestBody passes the object through and RCTNetworking reads the file at the uri), so the
    // bytes never touch the JS heap and large videos are fine. Two approaches do NOT work here and were
    // tried first: (1) the whatwg-fetch `fetch()` polyfill stringifies a `{ uri }` body to "[object
    // Object]" (uploading 15 bytes of garbage); (2) `fetch(uri).blob()` throws "Creating blobs from
    // ArrayBuffer is not supported" on this RN version. Raw XHR avoids both and stays OTA-safe (no native
    // module). Octet-stream is kept because the backend body parser is registered for it and reads
    // filename/contentType from the query string above.
    return new Promise<FileRef>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.setRequestHeader('authorization', `Bearer ${bearer}`);
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as FileRef);
          } catch {
            reject(new Error('upload: invalid server response'));
          }
        } else {
          // A 401 means the cached token is stale; drop it so the next call re-exchanges.
          if (xhr.status === 401) clearNarraToken();
          reject(new Error(`upload ${xhr.status}: ${xhr.responseText || ''}`));
        }
      };
      // Real byte-level upload progress (RN's XHR streams the file; the web app can't do this
      // because it uploads via fetch). Drives the compose-screen progress bar.
      if (onProgress && xhr.upload) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
        };
      }
      xhr.onerror = () => reject(new Error('upload: network error'));
      xhr.onabort = () => reject(new Error('upload: aborted'));
      // RN reads the file at `uri` and uses its bytes as the request body (see RCTNetworking's
      // "{uri}" body handling). The web XMLHttpRequest types do not allow this object shape, so the
      // send method is cast to accept it.
      (xhr.send as (body?: unknown) => void)({ uri });
    });
  },

  /**
   * POST /v1/uploads/presign -> { uploadUrl, uploadMethod, uploadHeaders, fileUrl, key }
   * Mints a short-lived direct-to-storage target. context 'moment'/'short' raises the cap to 2 GB
   * (chat files stay 99 MB). The client PUTs the bytes straight to storage; nothing is proxied.
   */
  presignUpload: (
    bearer: string,
    input: { filename: string; contentType: string; size: number; context?: 'moment' | 'short'; conversationId?: string },
  ): Promise<{ uploadUrl: string; uploadMethod: string; uploadHeaders?: Record<string, string>; fileUrl: string; key: string }> =>
    req(bearer, 'POST', '/v1/uploads/presign', input),

  /**
   * Presign-direct upload for large media (Moments/Shorts up to 2 GB). Mints a presigned target,
   * then streams the file's REAL bytes straight to storage via a raw XHR { uri } body (the same
   * native file-streaming uploadFile uses, so multi-GB videos never hit the JS heap). RN networking
   * is not CORS-bound, so the cross-origin PUT to storage works. Returns a FileRef whose fileUrl is
   * served back through our API (the presigned CDN host may not exist), matching the proxy uploader.
   */
  uploadLargeFile: async (
    bearer: string,
    uri: string,
    filename: string,
    contentType: string,
    size: number,
    context: 'moment' | 'short',
    onProgress?: (fraction: number) => void,
  ): Promise<FileRef> => {
    const presign = await req<{
      uploadUrl: string;
      uploadMethod: string;
      uploadHeaders?: Record<string, string>;
      fileUrl: string;
      key: string;
    }>(bearer, 'POST', '/v1/uploads/presign', { filename, contentType, size, context });
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(presign.uploadMethod || 'PUT', presign.uploadUrl);
      // Send exactly the headers the presign signed (e.g. Content-Type) so the signature matches.
      for (const [k, v] of Object.entries(presign.uploadHeaders ?? {})) xhr.setRequestHeader(k, v);
      if (onProgress && xhr.upload) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
        };
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`storage PUT ${xhr.status}: ${String(xhr.responseText || '').slice(0, 200)}`));
      };
      xhr.onerror = () => reject(new Error('storage PUT: network error'));
      xhr.onabort = () => reject(new Error('storage PUT: aborted'));
      // RN reads the file at `uri` and streams its bytes as the request body (see uploadFile above).
      (xhr.send as (body?: unknown) => void)({ uri });
    });
    // Serve the object back through our API so it renders regardless of bucket/CDN config.
    const apiFileUrl = `/v1/uploads/file/${presign.key.split('/').map(encodeURIComponent).join('/')}`;
    return { fileUrl: apiFileUrl, name: filename, contentType, size, key: presign.key };
  },

  /**
   * POST /v1/messages with type 'media' or 'file_share' and a payload carrying the FileRef.
   * Mirrors the web sendMessage call with type + payload.
   * body is the filename (shown as fallback text in older clients).
   */
  sendMediaMessage: (
    bearer: string,
    conversationId: string,
    fileRef: FileRef,
  ) =>
    req<MessageDto>(bearer, 'POST', '/v1/messages', {
      conversationId,
      type: 'media',
      body: fileRef.name,
      payload: {
        fileUrl: fileRef.fileUrl,
        name: fileRef.name,
        contentType: fileRef.contentType,
        size: fileRef.size,
      },
    }),

  /**
   * POST /v1/messages (extended): send a text message with an optional replyToMessageId.
   * Mirrors web api(bearer).sendMessage(conversationId, body, 'text', ..., replyToMessageId).
   */
  sendMessage: (
    bearer: string,
    conversationId: string,
    body: string,
    replyToMessageId?: string,
    idempotencyKey?: string,
  ) =>
    req<MessageDto>(
      bearer,
      'POST',
      '/v1/messages',
      {
        conversationId,
        type: 'text',
        body,
        ...(replyToMessageId ? { replyToMessageId } : {}),
        // Stable key per optimistic message so a retry after a lost response dedupes server-side
        // (ON CONFLICT idempotency_key) instead of inserting a duplicate row.
        ...(idempotencyKey ? { idempotencyKey } : {}),
      },
      { timeoutMs: 15000 },
    ),

  /**
   * POST /v1/messages: a story reply lands in chat WITH context (the Messenger/Instagram
   * pattern). It is a normal type:'text' message whose body is the reply text; the story it
   * answers rides along in payload.storyReply (a StoryReplyRef the thread renders as a card).
   * No backend change: /v1/messages accepts freeform JSONB payload.
   */
  sendStoryReply: (
    bearer: string,
    conversationId: string,
    text: string,
    ref: StoryReplyRef,
  ): Promise<MessageDto> =>
    req<MessageDto>(bearer, 'POST', '/v1/messages', {
      conversationId,
      type: 'text',
      body: text,
      payload: { storyReply: ref },
    }),

  /**
   * POST /v1/messages: share a moment/short into a chat WITH context. A normal type:'text'
   * message whose body is the optional typed caption; the moment rides in payload.sharedMoment
   * (a SharedMomentRef the thread renders as a tappable card). No backend change.
   */
  sendSharedMoment: (
    bearer: string,
    conversationId: string,
    ref: SharedMomentRef,
    caption?: string,
  ): Promise<MessageDto> =>
    req<MessageDto>(bearer, 'POST', '/v1/messages', {
      conversationId,
      type: 'text',
      body: caption ?? '',
      payload: { sharedMoment: ref },
    }),

  /**
   * PATCH /v1/messages/:id
   * Body: { body: string }
   * Mirrors web api(bearer).editMessage(id, body).
   */
  editMessage: (bearer: string, messageId: string, body: string): Promise<MessageDto> =>
    req<MessageDto>(bearer, 'PATCH', `/v1/messages/${encodeURIComponent(messageId)}`, { body }),

  /**
   * POST /v1/conversations/:id/typing
   * Body: { isTyping: boolean }
   * Publishes a transient typing signal to the other members. The backend publish endpoint is
   * being added separately, so until it ships this 404s. Any failure (404, offline, auth blip)
   * is swallowed here: a typing ping must NEVER disrupt the person who is typing. Resolves void
   * on both success and failure.
   */
  sendTyping: async (bearer: string, conversationId: string, isTyping: boolean): Promise<void> => {
    try {
      await req<void>(
        bearer,
        'POST',
        `/v1/conversations/${encodeURIComponent(conversationId)}/typing`,
        { isTyping },
      );
    } catch {
      // Best-effort only. Never surface.
    }
  },

  /**
   * DELETE /v1/messages/:id -> 204 No Content
   * Mirrors web api(bearer).deleteMessage(id).
   */
  deleteMessage: (bearer: string, messageId: string): Promise<void> =>
    req<void>(bearer, 'DELETE', `/v1/messages/${encodeURIComponent(messageId)}`),

  /**
   * POST /v1/messages/:id/reactions
   * Body: { emoji: string }
   * Toggle (add if absent, remove if present). Mirrors web api(bearer).toggleReaction(messageId, emoji).
   */
  toggleReaction: (bearer: string, messageId: string, emoji: string): Promise<{ added: boolean; emoji: string }> =>
    req<{ added: boolean; emoji: string }>(bearer, 'POST', `/v1/messages/${encodeURIComponent(messageId)}/reactions`, { emoji }),

  // --- Spaces & channels (Discord-style) ---
  // All methods mirror the web api(bearer).listMySpaces / .discoverSpaces / etc.
  // Mobile convention: bearer is the first argument.

  /**
   * POST /v1/spaces -> { space: SpaceDto; defaultChannel: ChannelDto }
   * Creates a new space plus its default #general channel.
   * Mirrors web api(bearer).createSpace(input).
   */
  createSpace: (
    bearer: string,
    input: { name: string; visibility?: 'public' | 'private'; description?: string },
  ): Promise<{ space: SpaceDto; defaultChannel: ChannelDto }> =>
    req<{ space: SpaceDto; defaultChannel: ChannelDto }>(bearer, 'POST', '/v1/spaces', input),

  /**
   * POST /v1/spaces/:id/channels -> ChannelDto
   * Creates a channel inside a space (owner/admin only).
   * Mirrors web api(bearer).createChannel(spaceId, input).
   */
  createChannel: (
    bearer: string,
    spaceId: string,
    input: { name: string; topic?: string; kind?: 'text' | 'voice' },
  ): Promise<ChannelDto> =>
    req<ChannelDto>(bearer, 'POST', `/v1/spaces/${encodeURIComponent(spaceId)}/channels`, input),

  /**
   * GET /v1/spaces -> { spaces: SpaceDto[] }
   * Returns the spaces the caller belongs to.
   */
  listMySpaces: async (bearer: string): Promise<SpaceDto[]> => {
    const data = await req<{ spaces: SpaceDto[] }>(bearer, 'GET', '/v1/spaces');
    return data.spaces;
  },

  /**
   * GET /v1/spaces/discover?q= -> { spaces: SpaceDto[] }
   * Browse public spaces. Optional search query.
   */
  discoverSpaces: async (bearer: string, q?: string): Promise<SpaceDto[]> => {
    const path = q ? `/v1/spaces/discover?q=${encodeURIComponent(q)}` : '/v1/spaces/discover';
    const data = await req<{ spaces: SpaceDto[] }>(bearer, 'GET', path);
    return data.spaces;
  },

  /**
   * POST /v1/spaces/:id/join -> { ok: boolean }
   * Join a public space.
   */
  joinSpace: (bearer: string, id: string) =>
    req<{ ok: boolean }>(bearer, 'POST', `/v1/spaces/${encodeURIComponent(id)}/join`),

  /**
   * POST /v1/spaces/:id/leave -> 204
   * Leave a space. The owner cannot leave (409); they delete it instead.
   */
  leaveSpace: (bearer: string, id: string) =>
    req<void>(bearer, 'POST', `/v1/spaces/${encodeURIComponent(id)}/leave`),

  /**
   * DELETE /v1/spaces/:id -> 204
   * Delete a space (owner only; 403 otherwise). Soft-delete: it drops out of every list.
   */
  deleteSpace: (bearer: string, id: string) =>
    req<void>(bearer, 'DELETE', `/v1/spaces/${encodeURIComponent(id)}`),

  /**
   * GET /v1/spaces/:id/channels -> { channels: ChannelDto[] }
   * Lists channels in a space. Channels carry a conversationId; navigate to
   * conversation/[conversationId] to open the message thread.
   */
  listChannels: async (bearer: string, spaceId: string): Promise<ChannelDto[]> => {
    const data = await req<{ channels: ChannelDto[] }>(bearer, 'GET', `/v1/spaces/${encodeURIComponent(spaceId)}/channels`);
    return data.channels;
  },

  // --- Stories (24h audience-controlled) ---

  /**
   * POST /v1/stories -> StoryDto
   * mediaRef should be { url: <uploaded file URL> } for image/video stories.
   * Field names mirror the web api exactly: kind, mediaRef, body, audienceKind, customAudience.
   */
  createStory: (
    bearer: string,
    input: {
      kind: StoryKind;
      body?: string;
      mediaRef?: Record<string, unknown>;
      audienceKind: StoryAudienceKind;
      customAudience?: string[];
    },
  ) => req<StoryDto>(bearer, 'POST', '/v1/stories', input),

  /**
   * GET /v1/stories?limit=<n> -> { results: StoryDto[] }
   * Returns all stories the caller may see (RLS-gated by audience).
   */
  listStories: async (bearer: string, limit = 50): Promise<StoryDto[]> => {
    const data = await req<{ results: StoryDto[] }>(bearer, 'GET', `/v1/stories?limit=${limit}`);
    return data.results;
  },

  /**
   * GET /v1/stories/by-author/:authorId?limit=<n> -> { results: StoryDto[] }
   * Returns stories posted by a specific author.
   */
  listStoriesByAuthor: async (bearer: string, authorId: string, limit = 50): Promise<StoryDto[]> => {
    const data = await req<{ results: StoryDto[] }>(
      bearer,
      'GET',
      `/v1/stories/by-author/${encodeURIComponent(authorId)}?limit=${limit}`,
    );
    return data.results;
  },

  /**
   * POST /v1/stories/:id/view -> { ok: true }
   * Records that the caller viewed this story. Idempotent.
   */
  viewStory: (bearer: string, storyId: string) =>
    req<{ ok: true }>(bearer, 'POST', `/v1/stories/${encodeURIComponent(storyId)}/view`),

  /**
   * GET /v1/stories/:id/views -> { results: StoryViewDto[] }
   * The "seen by" list. RLS lets the story author see all viewers (a non-author sees only
   * their own row), so this is the owner's viewer list. Newest view first.
   */
  listStoryViews: async (bearer: string, storyId: string, limit = 100): Promise<StoryViewDto[]> => {
    const data = await req<{ results: StoryViewDto[] }>(
      bearer, 'GET', `/v1/stories/${encodeURIComponent(storyId)}/views?limit=${limit}`,
    );
    return data.results;
  },

  /**
   * DELETE /v1/stories/:id -> { ok: true }
   * Deletes one of the caller's own stories.
   */
  deleteStory: (bearer: string, storyId: string) =>
    req<{ ok: true }>(bearer, 'DELETE', `/v1/stories/${encodeURIComponent(storyId)}`),

  // --- Photowall walls API ---

  /**
   * GET /v1/walls -> { results: WallDto[] }
   * Lists all walls the caller owns or was invited to.
   */
  listWalls: async (bearer: string): Promise<WallDto[]> => {
    const data = await req<{ results: WallDto[] }>(bearer, 'GET', '/v1/walls');
    return data.results;
  },

  /**
   * GET /v1/walls/:id -> WallBundleDto
   * Returns a wall with its items (and role: owner | invitee).
   */
  getWall: (bearer: string, id: string): Promise<WallBundleDto> =>
    req<WallBundleDto>(bearer, 'GET', `/v1/walls/${encodeURIComponent(id)}`),

  /**
   * POST /v1/walls -> WallDto
   * Creates a new wall. title/surface/canvasH are all optional.
   */
  createWall: (bearer: string, body: { title?: string; surface?: string; canvasH?: number }): Promise<WallDto> =>
    req<WallDto>(bearer, 'POST', '/v1/walls', body),

  /**
   * POST /v1/walls/:wallId/items -> { id: string }
   * Places a new item on the wall. props should include { url: fileUrl } for photo items.
   * For a photo item: kind='photo', props={ url: <uploaded file URL> }.
   */
  placeWallItem: (
    bearer: string,
    wallId: string,
    body: {
      kind: WallItemKind;
      x: number;
      y: number;
      w: number;
      h: number;
      rot: number;
      z: number;
      props?: Record<string, unknown>;
    },
  ): Promise<{ id: string }> =>
    req<{ id: string }>(bearer, 'POST', `/v1/walls/${encodeURIComponent(wallId)}/items`, body),

  /**
   * PATCH /v1/walls/:wallId/items -> { moved: number }
   * Batch-updates position/size/rotation/z of existing items.
   * Body: { moves: WallItemMove[] }
   */
  moveWallItems: (bearer: string, wallId: string, moves: WallItemMove[]): Promise<{ moved: number }> =>
    req<{ moved: number }>(bearer, 'PATCH', `/v1/walls/${encodeURIComponent(wallId)}/items`, { moves }),

  /**
   * DELETE /v1/walls/:wallId/items/:itemId -> { ok: true }
   * Removes an item from the wall.
   */
  // --- Photowall gifts (slice D). Mirrors web api(bearer).*WallGift* ---
  listWallGifts: async (bearer: string, wallId: string): Promise<WallGiftDto[]> => {
    const data = await req<{ results: WallGiftDto[] }>(bearer, 'GET', `/v1/walls/${encodeURIComponent(wallId)}/gifts`);
    return data.results;
  },
  sendWallGift: (
    bearer: string,
    wallId: string,
    body: { kind?: WallItemKind; media?: Record<string, unknown>; message?: string; fromLabel?: string },
  ) => req<{ id: string }>(bearer, 'POST', `/v1/walls/${encodeURIComponent(wallId)}/gifts`, body),
  placeWallGift: (
    bearer: string,
    wallId: string,
    giftId: string,
    pos: { x: number; y: number; w?: number; h?: number; rot?: number; z?: number },
  ) => req<{ id: string }>(bearer, 'PATCH', `/v1/walls/${encodeURIComponent(wallId)}/gifts/${encodeURIComponent(giftId)}`, pos),
  dismissWallGift: (bearer: string, wallId: string, giftId: string) =>
    req<{ ok: true }>(bearer, 'PATCH', `/v1/walls/${encodeURIComponent(wallId)}/gifts/${encodeURIComponent(giftId)}`, { action: 'dismiss' }),
  deleteWallItem: (bearer: string, wallId: string, itemId: string): Promise<{ ok: true }> =>
    req<{ ok: true }>(bearer, 'DELETE', `/v1/walls/${encodeURIComponent(wallId)}/items/${encodeURIComponent(itemId)}`),

  /**
   * PATCH /v1/walls/:wallId/items/:itemId -> WallItemDto
   * Updates the props of an existing wall item (text, shape, etc.).
   * Mirrors web api(bearer).editWallItem(wallId, itemId, props).
   */
  editWallItem: (bearer: string, wallId: string, itemId: string, props: Record<string, unknown>): Promise<WallItemDto> =>
    req<WallItemDto>(bearer, 'PATCH', `/v1/walls/${encodeURIComponent(wallId)}/items/${encodeURIComponent(itemId)}`, { props }),

  /**
   * POST /v1/walls/:wallId/invites -> { ok: true }
   * Invite one or more identities to a wall (owner only).
   * Mirrors web api(bearer).inviteToWall(wallId, identityIds, opts?).
   */
  inviteToWall: (
    bearer: string,
    wallId: string,
    identityIds: string[],
    opts?: { role?: 'viewer' | 'contributor' },
  ): Promise<{ ok: true }> =>
    req<{ ok: true }>(bearer, 'POST', `/v1/walls/${encodeURIComponent(wallId)}/invites`, {
      identityIds,
      ...(opts ?? {}),
    }),

  /**
   * POST /v1/telex -> { correctedText, changed, source }
   * Vietnamese diacritics / telex autocorrection served by NarraLanguage (cache-first, AI fallback).
   * Mirrors web api(bearer).telex(text, language).
   */
  telex: (bearer: string, text: string, language = 'vi') =>
    req<{ correctedText: string; changed: boolean; source: string }>(bearer, 'POST', '/v1/telex', { text, language }),
  /**
   * Prepare a typed draft for sending: NarraLanguage detects the language (using the conversation's
   * languages as a hint) and restores diacritics for un-accented telex, preserving pronouns. Used on
   * the send path so Vietnamese typed on an English keyboard goes out as proper Vietnamese.
   */
  prepareMessage: (bearer: string, text: string, candidateLanguages: string[]) =>
    req<{ text: string; detectedLanguage: string; changed: boolean; source: string }>(
      bearer, 'POST', '/v1/prepare_message', { text, candidate_languages: candidateLanguages },
    ),

  /**
   * POST /v1/proofread -> { correctedText, changed, source }
   * Spelling/grammar/diacritics correction for any language. No translation.
   * The composer offers the corrected form as a passive suggestion (tap to accept, ignore to skip).
   * Mirrors web api(bearer).proofread(text, language?).
   */
  proofread: (bearer: string, text: string, language?: string) =>
    req<{ correctedText: string; changed: boolean; source: string }>(bearer, 'POST', '/v1/proofread', {
      text,
      ...(language ? { language } : {}),
    }),

  // --- Calls ---

  /**
   * POST /v1/calls/start -> CallSession (includes livekit.token + livekit.url when configured)
   * Initiates an outgoing call and mints a LiveKit join token for the caller.
   */
  startCall: (bearer: string, input: StartCallInput): Promise<CallSession> =>
    req<CallSession>(bearer, 'POST', '/v1/calls/start', input),

  /**
   * POST /v1/calls/:id/end -> CallSession
   * Ends the call session and computes duration.
   */
  endCall: (
    bearer: string,
    sessionId: string,
    body?: { status?: 'ended' | 'missed' | 'failed'; endReason?: string },
  ): Promise<CallSession> =>
    req<CallSession>(bearer, 'POST', `/v1/calls/${encodeURIComponent(sessionId)}/end`, body ?? {}),

  /**
   * POST /v1/calls/:id/token -> { token, url, room }
   * Mints a fresh LiveKit join token for an existing call (used by invitees or for rejoin).
   * Returns 503 when LiveKit is not configured on the server.
   */
  callToken: (bearer: string, callId: string): Promise<{ token: string; url: string; room: string }> =>
    req<{ token: string; url: string; room: string }>(bearer, 'POST', `/v1/calls/${encodeURIComponent(callId)}/token`),

  /**
   * POST /v1/calls/:id/answer -> CallSession
   * Marks an incoming call as answered by the callee. Best-effort: the callee can still
   * join via callToken even if this fails, so callers should guard with .catch(() => {}).
   */
  answerCall: (bearer: string, callId: string): Promise<CallSession> =>
    req<CallSession>(bearer, 'POST', `/v1/calls/${encodeURIComponent(callId)}/answer`),

  // --- Safety (block / report) ---
  // Mirrors web api(bearer).blockIdentity / unblockIdentity / fileReport exactly.

  /**
   * POST /v1/blocks -> 204
   * Body: { identityId, reason? }
   */
  blockIdentity: (bearer: string, identityId: string, reason?: string): Promise<void> =>
    req<void>(bearer, 'POST', '/v1/blocks', { identityId, ...(reason ? { reason } : {}) }),

  /**
   * DELETE /v1/blocks/:identityId -> 204
   * Unblocks by identity id (which is also what the web DELETE path uses).
   */
  unblockIdentity: (bearer: string, identityId: string): Promise<void> =>
    req<void>(bearer, 'DELETE', `/v1/blocks/${encodeURIComponent(identityId)}`),

  /**
   * GET /v1/blocks/:identityId -> { identityId, blocked }
   * Returns true when the caller has an active block against this identity.
   */
  isBlocked: async (bearer: string, identityId: string): Promise<boolean> => {
    const data = await req<{ identityId: string; blocked: boolean }>(
      bearer, 'GET', `/v1/blocks/${encodeURIComponent(identityId)}`,
    );
    return data.blocked;
  },

  /**
   * GET /v1/blocks -> { results: BlockedIdentityDto[] }
   */
  listBlocks: async (bearer: string): Promise<BlockedIdentityDto[]> => {
    const data = await req<{ results: BlockedIdentityDto[] }>(bearer, 'GET', '/v1/blocks');
    return data.results;
  },

  /**
   * POST /v1/reports -> { id }
   * Body: { targetType, targetId, reason, detail? }
   * targetType is 'conversation' when reporting from the thread.
   * Valid reasons: spam, scam, harassment, impersonation, inappropriate_content, child_safety, other.
   */
  fileReport: (bearer: string, input: ReportInput): Promise<{ id: string }> =>
    req<{ id: string }>(bearer, 'POST', '/v1/reports', input),

  // --- Conversation lifecycle ---
  // Mirrors web api(bearer).acceptConversation / declineConversation.

  /**
   * POST /v1/conversations/:id/accept -> 204
   * Flips the caller's membership from request_pending to active.
   */
  acceptConversation: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/accept`),

  /**
   * POST /v1/conversations/:id/decline -> 204
   * Declines the message request; removes from view. The sender is not notified.
   */
  declineConversation: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/decline`),

  /**
   * POST /v1/conversations/:id/mute -> { ok }
   * Mute (mutedUntil = ISO, far-future = indefinite) or unmute (null) this chat's push notifications.
   */
  muteConversation: (bearer: string, id: string, mutedUntil: string | null): Promise<{ ok: boolean }> =>
    req<{ ok: boolean }>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/mute`, { mutedUntil }),

  /**
   * GET /v1/conversations/:id/members -> { results: ConversationMember[] }
   * Used by the request banner to detect request_pending state.
   */
  listConversationMembers: async (bearer: string, conversationId: string): Promise<ConversationMember[]> => {
    const data = await req<{ results: ConversationMember[] }>(
      bearer, 'GET', `/v1/conversations/${encodeURIComponent(conversationId)}/members`,
    );
    return data.results;
  },

  /**
   * POST /v1/conversations/:id/members -> { results: ConversationMember[] }
   * Owner/admin only (RLS-enforced). Adds members, skipping the request gate.
   */
  addConversationMembers: async (
    bearer: string,
    conversationId: string,
    identityIds: string[],
  ): Promise<ConversationMember[]> => {
    const data = await req<{ results: ConversationMember[] }>(
      bearer,
      'POST',
      `/v1/conversations/${encodeURIComponent(conversationId)}/members`,
      { identityIds },
    );
    return data.results;
  },

  /**
   * DELETE /v1/conversations/:id/members/:identityId -> 204
   * Owner/admin only (RLS-enforced); the owner cannot be removed.
   */
  removeConversationMember: (bearer: string, conversationId: string, identityId: string): Promise<void> =>
    req(
      bearer,
      'DELETE',
      `/v1/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(identityId)}`,
    ),

  /**
   * POST /v1/connections -> Connection
   * Body: { targetIdentityId }
   * Sends a friend request (or creates a direct pending connection). Mirrors web api(bearer).connect(id).
   */
  connect: (bearer: string, targetIdentityId: string): Promise<Connection> =>
    req<Connection>(bearer, 'POST', '/v1/connections', { targetIdentityId }),

  /**
   * POST /v1/relationships -> { id }
   * Body: { otherIdentityId, type }. Sets a typed relationship (the full "Set relationship" picker).
   * Mutual: pending until the other person confirms. Mirrors web api(bearer).proposeRelationship().
   */
  proposeRelationship: (bearer: string, otherIdentityId: string, type: string): Promise<{ id: string }> =>
    req<{ id: string }>(bearer, 'POST', '/v1/relationships', { otherIdentityId, type }),

  /**
   * POST /v1/interests -> { id }
   * Body: { targetIdentityId }. Private "Interested": one-sided, owner-only. The target never sees it.
   */
  addInterest: (bearer: string, targetIdentityId: string): Promise<{ id: string }> =>
    req<{ id: string }>(bearer, 'POST', '/v1/interests', { targetIdentityId }),

  /**
   * POST /v1/connections/:id/confirm -> Connection
   * Accept an incoming friend request. Mirrors web api(bearer).confirmConnection(id).
   */
  confirmConnection: (bearer: string, id: string): Promise<Connection> =>
    req<Connection>(bearer, 'POST', `/v1/connections/${encodeURIComponent(id)}/confirm`),

  /**
   * POST /v1/connections/:id/decline -> 204
   * Decline an incoming friend request. Mirrors web api(bearer).declineConnection(id).
   */
  declineConnection: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'POST', `/v1/connections/${encodeURIComponent(id)}/decline`),

  /**
   * DELETE /v1/connections/:id -> 204
   * Unfriend: end a confirmed connection. Mirrors web api(bearer).unfriend(id).
   */
  unfriend: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'DELETE', `/v1/connections/${encodeURIComponent(id)}`),

  /**
   * GET /v1/suggestions -> { results: Suggestion[] }
   * Friend-of-friend + shared-context suggestions from NarraGraph.
   * Mirrors web api(bearer).listSuggestions().
   */
  listSuggestions: async (bearer: string): Promise<Suggestion[]> => {
    const data = await req<{ results: Suggestion[] }>(bearer, 'GET', '/v1/suggestions');
    return data.results;
  },

  /**
   * POST /v1/invites -> { pendingEdge: PendingInvite }
   * Invite someone not yet on NarraNetwork by email or phone.
   * Mirrors web api(bearer).invite({ email } | { phone }).
   */
  invite: (
    bearer: string,
    input: { email?: string; phone?: string; type?: string; conversationId?: string },
  ): Promise<{ pendingEdge: PendingInvite }> =>
    req<{ pendingEdge: PendingInvite }>(bearer, 'POST', '/v1/invites', input),

  /**
   * POST /v1/invites/accept-ref -> { ok: true }
   * Accept a share-link invite: whoever invited me (?ref=<id>) becomes my friend.
   * Mirrors web api(bearer).acceptInviteRef(inviterId).
   */
  acceptInviteRef: (bearer: string, inviterId: string): Promise<{ ok: true }> =>
    req<{ ok: true }>(bearer, 'POST', '/v1/invites/accept-ref', { inviterId }),

  /**
   * GET /v1/consents -> { results: ConsentDto[] }
   * Lists the caller's consent rows. An absent row means the consent has never been set (default off).
   * Mirrors web api(bearer).listConsents().
   */
  listConsents: async (bearer: string): Promise<ConsentDto[]> => {
    const data = await req<{ results: ConsentDto[] }>(bearer, 'GET', '/v1/consents');
    return data.results;
  },

  /**
   * POST /v1/consents -> ConsentDto
   * Body: { consentType, status: 'granted' | 'revoked' }
   * Creates or updates a single consent row. Mirrors web api(bearer).setConsent(type, status).
   */
  setConsent: (bearer: string, consentType: string, status: 'granted' | 'revoked'): Promise<ConsentDto> =>
    req<ConsentDto>(bearer, 'POST', '/v1/consents', { consentType, status }),

  /**
   * PUT /v1/profile/status-message -> { ok, statusMessage }
   * Sets the short personal message (shown under your name in the chat list).
   * Mirrors web api(bearer).setStatusMessage(text, displayName).
   */
  setStatusMessage: (bearer: string, text: string, displayName: string): Promise<{ ok: boolean; statusMessage: string | null }> =>
    req<{ ok: boolean; statusMessage: string | null }>(bearer, 'PUT', '/v1/profile/status-message', { text, displayName }),

  // -------------------------------------------------------------------------
  // Moments Board (the persistent social feed)
  // Mirrors apps/narratalk-web/src/lib/api.ts lines 713-837 exactly.
  // Endpoint shapes verified against apps/narratalk-api/src/routes/moments.ts.
  // -------------------------------------------------------------------------

  /**
   * GET /v1/moments/feed?limit=<n>&before=<iso> -> { results: MomentDto[] }
   * The caller's circle feed (RLS-filtered). Unwraps .results.
   */
  listMomentsFeed: async (bearer: string, opts?: { limit?: number; before?: string }): Promise<MomentDto[]> => {
    const params = new URLSearchParams();
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.before) params.set('before', opts.before);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    const data = await req<{ results: MomentDto[] }>(bearer, 'GET', `/v1/moments/feed${suffix}`);
    return data.results;
  },

  /**
   * POST /v1/moments/views -> { recorded: number }
   * Record that the caller has seen these moments (cross-device "seen"). Idempotent + batched.
   */
  recordMomentViews: (bearer: string, momentIds: string[]) =>
    req<{ recorded: number }>(bearer, 'POST', '/v1/moments/views', { momentIds }),

  /**
   * GET /v1/moments/mine?limit=<n> -> { results: MomentDto[] }
   * The caller's own moments, oldest first (Memory Lane).
   */
  listMyMoments: async (bearer: string, opts?: { limit?: number }): Promise<MomentDto[]> => {
    const qs = opts?.limit ? `?limit=${opts.limit}` : '';
    const data = await req<{ results: MomentDto[] }>(bearer, 'GET', `/v1/moments/mine${qs}`);
    return data.results;
  },

  /**
   * GET /v1/moments/invites -> { results: MomentInviteDto[] }
   * The caller's pending co-author invites.
   */
  listMomentInvites: async (bearer: string): Promise<MomentInviteDto[]> => {
    const data = await req<{ results: MomentInviteDto[] }>(bearer, 'GET', '/v1/moments/invites');
    return data.results;
  },

  /**
   * POST /v1/moments/:id/collaborators -> { created: number }
   * Tag people on your own moment (creates invites).
   */
  inviteCollaborators: (bearer: string, momentId: string, identityIds: string[], canAddMedia = true) =>
    req<{ created: number }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(momentId)}/collaborators`, { identityIds, canAddMedia }),

  /**
   * POST /v1/moments/:id/collaborators/respond -> { ok: boolean }
   * Accept or decline a co-author invite.
   */
  respondToCollaboration: (bearer: string, momentId: string, accept: boolean) =>
    req<{ ok: boolean }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(momentId)}/collaborators/respond`, { accept }),

  /**
   * GET /v1/moments/:id/collaborators -> { results: MomentCollaboratorDto[] }
   * A moment's accepted and pending collaborators.
   */
  listCollaborators: async (bearer: string, momentId: string): Promise<MomentCollaboratorDto[]> => {
    const data = await req<{ results: MomentCollaboratorDto[] }>(bearer, 'GET', `/v1/moments/${encodeURIComponent(momentId)}/collaborators`);
    return data.results;
  },

  /**
   * POST /v1/moments/:id/media -> { media: MomentMedia[] }
   * Add media items to a shared moment (owner or accepted collaborator with can_add_media).
   */
  addMomentMedia: (bearer: string, momentId: string, media: MomentMedia[]) =>
    req<{ media: MomentMedia[] }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(momentId)}/media`, { media }),

  /**
   * POST /v1/moments -> MomentDto
   * Create a moment. media is an array of MomentMedia; caption and audienceKind are optional.
   * Mirrors web createMoment: type defaults to 'moment'; audienceKind defaults to 'everyone' server-side.
   */
  createMoment: (bearer: string, input: {
    type?: MomentType;
    media: MomentMedia[];
    caption?: string;
    captionLang?: string;
    aspectRatio?: string;
    audienceKind?: StoryAudienceKind;
    customAudience?: string[];
  }) => req<MomentDto>(bearer, 'POST', '/v1/moments', input),

  /**
   * POST /v1/moments/quick-caption -> { caption, photoDescriptions }
   * Caption assist: send the picked photos (base64) plus whatever the user has typed; get back a
   * caption written in the poster's learned voice, plus one description per photo (for alt text).
   * Photos only (videos are skipped client-side). Backend caps at 6 images, 16 MB body. Mirrors
   * the web client's quickCaption. Used by both Story and Moment compose screens.
   */
  quickCaption: (
    bearer: string,
    input: {
      images: Array<{ base64: string; mediaType: string }>;
      existing?: string;
      language?: string;
    },
  ) =>
    req<{ caption: string | null; photoDescriptions: string[] }>(
      bearer,
      'POST',
      '/v1/moments/quick-caption',
      input,
    ),

  /**
   * GET /v1/moments/:id -> MomentDto
   * Fetch a single moment (RLS-gated; returns 404 when not visible to the caller).
   */
  getMoment: (bearer: string, id: string) =>
    req<MomentDto>(bearer, 'GET', `/v1/moments/${encodeURIComponent(id)}`),

  /**
   * DELETE /v1/moments/:id -> { ok: true }
   * Soft-delete your own moment.
   */
  deleteMoment: (bearer: string, id: string) =>
    req<{ ok: true }>(bearer, 'DELETE', `/v1/moments/${encodeURIComponent(id)}`),

  /**
   * PATCH /v1/moments/:id -> { ok: true }
   * Edit the caption and/or rearrange the media order (author only).
   * Omit `media` to edit only the caption, omit `caption` to only reorder.
   */
  editMoment: (bearer: string, id: string, body: { caption?: string; captionLang?: string; media?: MomentMedia[] }) =>
    req<{ ok: true }>(bearer, 'PATCH', `/v1/moments/${encodeURIComponent(id)}`, body),

  /**
   * POST /v1/moments/:id/like -> { ok: true }
   * Like a moment. Idempotent.
   */
  likeMoment: (bearer: string, id: string) =>
    req<{ ok: true }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(id)}/like`),

  /**
   * DELETE /v1/moments/:id/like -> { ok: true }
   * Remove the caller's like from a moment. Idempotent.
   */
  unlikeMoment: (bearer: string, id: string) =>
    req<{ ok: true }>(bearer, 'DELETE', `/v1/moments/${encodeURIComponent(id)}/like`),

  /**
   * POST /v1/moments/:id/save -> { ok: true }
   * Save (bookmark) a moment to the caller's private Saved collection. Idempotent.
   */
  saveMoment: (bearer: string, id: string) =>
    req<{ ok: true }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(id)}/save`),

  /**
   * DELETE /v1/moments/:id/save -> { ok: true }
   * Remove the caller's save. Idempotent.
   */
  unsaveMoment: (bearer: string, id: string) =>
    req<{ ok: true }>(bearer, 'DELETE', `/v1/moments/${encodeURIComponent(id)}/save`),

  /**
   * GET /v1/moments/saved?limit=<n> -> { results: MomentDto[] }
   * The caller's saved (bookmarked) moments, newest-saved first.
   */
  listSavedMoments: async (bearer: string, opts?: { limit?: number }): Promise<MomentDto[]> => {
    const qs = opts?.limit ? `?limit=${opts.limit}` : '';
    const data = await req<{ results: MomentDto[] }>(bearer, 'GET', `/v1/moments/saved${qs}`);
    return data.results;
  },

  /**
   * POST /v1/moments/:id/react -> { ok: true; reaction: string | null }
   * Set or clear an emotion reaction ('like' | 'heart' | 'congrats' | 'haha' | 'surprised' | 'sad' | 'angry').
   * Pass null to remove the current reaction.
   */
  reactMoment: (bearer: string, id: string, reaction: MomentReactionType | null) =>
    req<{ ok: true; reaction: string | null }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(id)}/react`, { reaction }),

  /**
   * POST /v1/moments/:id/view -> { ok: true; viewCount?: number }
   * Records a play (deduped server-side per viewer). Best-effort: callers swallow failures so a
   * missing endpoint (older server) never disrupts playback. Returns the updated count when present.
   */
  recordMomentView: (bearer: string, id: string): Promise<{ ok: boolean; viewCount?: number }> =>
    req<{ ok: boolean; viewCount?: number }>(bearer, 'POST', `/v1/moments/${encodeURIComponent(id)}/view`, {}),

  /**
   * GET /v1/moments/:id/comments -> { results: MomentCommentDto[] }
   * Flat list; the client nests by parentCommentId.
   */
  listMomentComments: async (bearer: string, id: string): Promise<MomentCommentDto[]> => {
    const data = await req<{ results: MomentCommentDto[] }>(
      bearer, 'GET', `/v1/moments/${encodeURIComponent(id)}/comments`,
    );
    return data.results;
  },

  /**
   * POST /v1/moments/:id/comments -> MomentCommentDto
   * Add a comment. Pass parentCommentId to reply to an existing comment.
   */
  addMomentComment: (bearer: string, id: string, body: string, parentCommentId?: string, bodyLang?: string) =>
    req<MomentCommentDto>(bearer, 'POST', `/v1/moments/${encodeURIComponent(id)}/comments`, {
      body,
      ...(parentCommentId ? { parentCommentId } : {}),
      ...(bodyLang ? { bodyLang } : {}),
    }),

  /**
   * DELETE /v1/moment-comments/:commentId -> { ok: true }
   * Soft-delete your own comment.
   */
  deleteMomentComment: (bearer: string, commentId: string) =>
    req<{ ok: true }>(bearer, 'DELETE', `/v1/moment-comments/${encodeURIComponent(commentId)}`),

  /**
   * POST /v1/account/delete -> { ok, deletionEventId, messagesRemoved, storiesRemoved }
   * Tombstones the profile, soft-deletes messages and stories, revokes all consents, and raises the
   * network-wide forget cascade. The caller signs out after this resolves.
   * Body: { confirm: 'DELETE' } (matches the web implementation; server requires the literal string).
   * Mirrors web api(bearer).deleteAccount().
   */
  deleteAccount: (bearer: string): Promise<{ ok: boolean; deletionEventId: string; messagesRemoved: number; storiesRemoved: number }> =>
    req<{ ok: boolean; deletionEventId: string; messagesRemoved: number; storiesRemoved: number }>(
      bearer, 'POST', '/v1/account/delete', { confirm: 'DELETE' },
    ),

  /**
   * GET /v1/sticker-packs/owned -> { results: StickerPack[] }
   * Returns all sticker packs available to the caller (free packs included by default).
   * Mirrors web api(bearer).listStickerPacks().
   */
  listStickerPacks: async (bearer: string): Promise<StickerPack[]> => {
    const data = await req<{ results: StickerPack[] }>(bearer, 'GET', '/v1/sticker-packs/owned');
    return data.results;
  },

  /**
   * GET /v1/sticker-packs/:packId/stickers -> { results: Sticker[] }
   * Returns the individual stickers inside one pack.
   * Mirrors web api(bearer).listStickersInPack(packId).
   */
  listStickersInPack: async (bearer: string, packId: string): Promise<Sticker[]> => {
    const data = await req<{ results: Sticker[] }>(
      bearer, 'GET', `/v1/sticker-packs/${encodeURIComponent(packId)}/stickers`,
    );
    return data.results;
  },

  /**
   * GET /v1/saved-messages -> { conversationId: string }
   * Returns the caller's self-conversation id (saved messages). Creates one on first call.
   * Mirrors web api(bearer).savedConversationId().
   */
  savedConversationId: async (bearer: string): Promise<string> => {
    const data = await req<{ conversationId: string }>(bearer, 'GET', '/v1/saved-messages');
    return data.conversationId;
  },

  /**
   * POST /v1/messages with type:'sticker' and a payload carrying the sticker reference.
   * Mirrors the web sendSticker handler:
   *   client.sendMessage(conversationId, '', 'sticker', { stickerId, stickerSlug, artUrl })
   * body is intentionally empty (''); the sticker is identified entirely through payload.
   */
  sendSticker: (
    bearer: string,
    conversationId: string,
    sticker: { id: string; slug: string; artUrl: string },
  ): Promise<MessageDto> =>
    req<MessageDto>(bearer, 'POST', '/v1/messages', {
      conversationId,
      type: 'sticker',
      body: '',
      payload: {
        stickerId: sticker.id,
        stickerSlug: sticker.slug,
        artUrl: sticker.artUrl,
      },
    }),

  /**
   * POST /v1/messages with type:'voice' and a payload carrying the audio FileRef.
   * Mirrors the web stopRecording -> client.uploadFile -> client.sendMessage(convId, ref.name, 'voice', { ...ref }).
   * body is the filename; payload carries fileUrl, name, contentType, size.
   */
  sendVoiceMessage: (
    bearer: string,
    conversationId: string,
    fileRef: FileRef,
    replyToMessageId?: string,
  ) =>
    req<MessageDto>(bearer, 'POST', '/v1/messages', {
      conversationId,
      type: 'voice',
      body: fileRef.name,
      payload: {
        fileUrl: fileRef.fileUrl,
        name: fileRef.name,
        contentType: fileRef.contentType,
        size: fileRef.size,
      },
      ...(replyToMessageId ? { replyToMessageId } : {}),
    }),

  /**
   * POST /v1/messages with type:'file_share' and a payload carrying the file FileRef.
   * Mirrors the web uploadFile -> sendMessage(convId, ref.name, 'file_share', { ...ref }).
   * body is the filename; payload carries fileUrl, name, contentType, size.
   */
  sendFileShareMessage: (
    bearer: string,
    conversationId: string,
    fileRef: FileRef,
    replyToMessageId?: string,
  ) =>
    req<MessageDto>(bearer, 'POST', '/v1/messages', {
      conversationId,
      type: 'file_share',
      body: fileRef.name,
      payload: {
        fileUrl: fileRef.fileUrl,
        name: fileRef.name,
        contentType: fileRef.contentType,
        size: fileRef.size,
      },
      ...(replyToMessageId ? { replyToMessageId } : {}),
    }),

  /**
   * POST /v1/contacts/match -> { results: Array<{ identityId, displayName, avatarUrl? }> }
   * Mirrors web client.matchContacts(hashes).
   * Body: { hashes: string[] } -- SHA-256 of each contact's phone digits, computed on device.
   * Consent-gated server-side (403 without a granted contact_discovery consent row).
   */
  matchContacts: async (
    bearer: string,
    hashes: string[],
  ): Promise<Array<{ identityId: string; displayName: string; avatarUrl?: string }>> => {
    const r = await req<{ results: Array<{ identityId: string; displayName: string; avatarUrl?: string }> }>(
      bearer,
      'POST',
      '/v1/contacts/match',
      { hashes },
    );
    return r.results ?? [];
  },

  /**
   * POST /v1/nara/summarize -> { result: string }
   * Reads the open conversation and returns an AI-generated summary, notes, or to-do list.
   * Mirrors web api(bearer).naraSummarize(conversationId, mode).
   * Server source: apps/narratalk-api/src/routes/nara.ts
   * Endpoint: POST /v1/nara/summarize
   * Body: { conversationId: string; mode: 'summary' | 'notes' | 'actions' }
   * Response: { result: string }
   * 503 when DEEPSEEK_API_KEY is absent on the server (ai_unavailable).
   */
  naraSummarize: (
    bearer: string,
    conversationId: string,
    mode: 'summary' | 'notes' | 'actions',
  ): Promise<{ result: string }> =>
    req<{ result: string }>(bearer, 'POST', '/v1/nara/summarize', { conversationId, mode }),

  /**
   * GET /v1/conversations/requests -> { results: ConversationSummaryDto[] }
   * Returns conversations where the caller's membership is request_pending (inbound requests).
   * Mirrors web api(bearer).listMessageRequests().
   */
  listMessageRequests: async (bearer: string): Promise<ConversationSummaryDto[]> => {
    const data = await req<{ results: ConversationSummaryDto[] }>(bearer, 'GET', '/v1/conversations/requests');
    return data.results;
  },

  /**
   * POST /v1/conversations/:id/archive -> 204
   * Archives the conversation for the caller (hides from main list).
   * Mirrors web api(bearer).archiveConversation(id).
   */
  archiveConversation: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/archive`),

  /**
   * POST /v1/conversations/:id/leave -> 204
   * Removes the caller from the conversation permanently. Confirm with Alert before calling.
   * Mirrors web api(bearer).leaveConversation(id).
   */
  leaveConversation: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/leave`),

  /**
   * POST /v1/conversations/:id/remove -> 204
   * Remove this conversation from MY list (per-user; the server's "delete chat"). Unlike /leave,
   * this works for conversations the caller CREATED (the creator is role 'owner', and leave's
   * UPDATE excludes owners, silently doing nothing, which made deleted chats resurrect on the
   * next refetch). Mirrors web api(bearer).removeConversation(id).
   */
  removeConversation: (bearer: string, id: string): Promise<void> =>
    req<void>(bearer, 'POST', `/v1/conversations/${encodeURIComponent(id)}/remove`),

  // ---------------------------------------------------------------------------
  // Address register (relationship-aware translation)
  // Mirrors apps/narratalk-web/src/lib/api.ts getAddress / setAddress /
  // proposeAddress / listAddressProposals / resolveAddressProposal exactly.
  // Server routes: apps/narratalk-api/src/routes/address.ts
  // ---------------------------------------------------------------------------

  /**
   * GET /v1/address?to=<identityId>&language=<bcp47> -> AddressTerm | null
   * Returns how I address this person in the given language. 404 = not yet set -> null.
   * Mirrors web api(bearer).getAddress(toIdentityId, language).
   */
  getAddress: async (bearer: string, toIdentityId: string, language: string): Promise<AddressTerm | null> => {
    try {
      return await req<AddressTerm>(
        bearer,
        'GET',
        `/v1/address?to=${encodeURIComponent(toIdentityId)}&language=${encodeURIComponent(language)}`,
      );
    } catch {
      return null; // 404 (unset) or transient -> no register, fall back to neutral pronouns
    }
  },

  /**
   * PUT /v1/address -> AddressTerm
   * Body: { toIdentityId, language, addresseeTerm, selfTerm, role?, roleLabel?, region? }
   * Stores how I address this person. Mirrors web api(bearer).setAddress(input).
   */
  setAddress: (
    bearer: string,
    input: {
      toIdentityId: string;
      language: string;
      addresseeTerm: string;
      selfTerm: string;
      role?: string;
      roleLabel?: string;
      region?: string;
    },
  ): Promise<AddressTerm> =>
    req<AddressTerm>(bearer, 'PUT', '/v1/address', input),

  /**
   * POST /v1/address/propose -> AddressProposalDto
   * Body: { toIdentityId, language, myAddresseeTerm, mySelfTerm, bAddresseeTerm, bSelfTerm, role? }
   * Proposes the mutual address pair and queues the recipient's approval via the AttentionBar.
   * Mirrors web api(bearer).proposeAddress(input).
   */
  proposeAddress: (
    bearer: string,
    input: {
      toIdentityId: string;
      language: string;
      myAddresseeTerm: string;
      mySelfTerm: string;
      bAddresseeTerm: string;
      bSelfTerm: string;
      role?: string;
    },
  ): Promise<AddressProposalDto> =>
    req<AddressProposalDto>(bearer, 'POST', '/v1/address/propose', input),

  /**
   * GET /v1/address/proposals -> { results: AddressProposalDto[] }
   * My incoming pending proposals (for the AttentionBar).
   * Mirrors web api(bearer).listAddressProposals().
   */
  listAddressProposals: async (bearer: string): Promise<AddressProposalDto[]> => {
    try {
      const data = await req<{ results: AddressProposalDto[] }>(bearer, 'GET', '/v1/address/proposals');
      return data.results ?? [];
    } catch {
      return [];
    }
  },

  /**
   * POST /v1/address/proposals/:id/resolve -> { ok: true }
   * Body: { action: 'approve' | 'deny' | 'snooze', snoozeMinutes? }
   * Approve stores the reciprocal terms; deny discards the proposal; snooze defers it.
   * Mirrors web api(bearer).resolveAddressProposal(id, action, snoozeMinutes?).
   */
  resolveAddressProposal: (
    bearer: string,
    id: string,
    action: 'approve' | 'deny' | 'snooze',
    snoozeMinutes?: number,
  ): Promise<{ ok: true }> =>
    req<{ ok: true }>(bearer, 'POST', `/v1/address/proposals/${encodeURIComponent(id)}/resolve`, {
      action,
      ...(snoozeMinutes ? { snoozeMinutes } : {}),
    }),

  /**
   * POST /v1/infer-register -> InferRegisterResult
   * Body: { language, messages: Array<{ fromMe: boolean; text: string }> }
   * Asks NarraLanguage to infer the address register from recent messages.
   * Mirrors web api(bearer).inferRegister(input).
   */
  inferRegister: (
    bearer: string,
    input: { language: string; messages: Array<{ fromMe: boolean; text: string }> },
  ): Promise<InferRegisterResult> =>
    req<InferRegisterResult>(bearer, 'POST', '/v1/infer-register', input),

  // ------------------------------------------------------- commerce (ADR-0040)
  //
  // NarraTalk executes commerce; the substrate records the human facts. These
  // routes are the execution half: catalogue, orders, money. The consent half
  // (address book, deliver-to grants) is src/lib/commerce.ts against the
  // substrate with a different token. Do not merge the two.
  //
  // Nothing here carries a postal address in either direction. The recipient
  // releases theirs once, to the courier, through the substrate (ADR-0041).

  /** GET /v1/storefront/items -> { results: StorefrontItemDto[] } */
  listStorefrontItems: async (bearer: string): Promise<StorefrontItemDto[]> => {
    const data = await req<{ results: StorefrontItemDto[] }>(bearer, 'GET', '/v1/storefront/items');
    return data.results;
  },

  /**
   * POST /v1/orders -> GiftOrderDto
   *
   * The body carries an item id and NOT a price. The server reads price,
   * title, and seller from the catalogue row; anything this client sent about
   * money would be ignored, which is why there is nowhere to put it.
   *
   * Fails 403 recipient_not_reachable if the sender does not already share a
   * conversation with the recipient, and 503 payments_not_configured until
   * Stripe is wired.
   */
  placeOrder: (
    bearer: string,
    input: { itemId: string; recipientIdentityId: string; note?: string },
  ): Promise<GiftOrderDto> => req<GiftOrderDto>(bearer, 'POST', '/v1/orders', input),

  /** GET /v1/orders -> { results: GiftOrderDto[] } (gifts I sent) */
  listSentOrders: async (bearer: string): Promise<GiftOrderDto[]> => {
    const data = await req<{ results: GiftOrderDto[] }>(bearer, 'GET', '/v1/orders');
    return data.results;
  },

  /** GET /v1/orders/received -> { results: GiftOrderDto[] } (gifts coming to me) */
  listReceivedOrders: async (bearer: string): Promise<GiftOrderDto[]> => {
    const data = await req<{ results: GiftOrderDto[] }>(bearer, 'GET', '/v1/orders/received');
    return data.results;
  },

  /** POST /v1/orders/:id/cancel -> { ok: true }. Refused once it has shipped. */
  cancelOrder: (bearer: string, orderId: string): Promise<{ ok: true }> =>
    req<{ ok: true }>(bearer, 'POST', `/v1/orders/${encodeURIComponent(orderId)}/cancel`),
};
