/**
 * Sender-side commerce for NarraTalk (ADR-0040): storefronts, and sending a
 * real thing to someone you love.
 *
 * ============================ READ THIS FIRST ============================
 * There are TWO implementations of `StorefrontBackend` in this file:
 *
 *   mockBackend  moves no money, talks to no bank, stores nothing off this
 *                device. Built so the sending experience could be felt
 *                before Stripe existed.
 *   httpBackend  the real one, against the NarraChat order endpoints.
 *
 * `backend` at the bottom picks which one the app uses. It is on the mock
 * today because the NarraChat backend is not deployed and Stripe Connect is
 * not configured; see the note there for exactly when to flip it. Screens
 * import `backend` and never know the difference.
 * ========================================================================
 *
 * Why the app cannot just call the substrate directly for this half:
 * creating an order (an engagement) and opening a deliver-to grant are
 * SERVICE-authenticated on the substrate. This app holds a human token, by
 * design, so those calls must be made by the NarraTalk backend on the
 * sender's behalf. That is what httpBackend talks to, and the seat the mock
 * was holding.
 *
 * What the sender is allowed to know, now and forever (ADR-0041):
 *   - that the gift was paid for
 *   - that the recipient has been asked where it should go
 *   - that it shipped, and later that it arrived
 * They never learn the address. There is no field for it in any type here,
 * which is the point: the shape of the data makes the leak unrepresentable.
 */
import { formatMinor } from './commerce';

export { formatMinor };

// --------------------------------------------------------------- the types

export interface StorefrontItem {
  id: string;
  seller_id: string;
  seller_name: string;
  title: string;
  blurb: string;
  price_minor: number;
  currency: string;
  /** Emoji stand-in for product imagery until sellers upload their own. */
  emoji: string;
  /** False when the seller is out of stock; the UI greys it rather than hiding it. */
  available: boolean;
}

export type OrderStatus =
  /** Paid. The recipient has been asked where it should go. */
  | 'awaiting_address'
  /** They chose. The courier has what it needs. */
  | 'preparing'
  /** On its way. */
  | 'shipped'
  | 'delivered'
  | 'cancelled';

/**
 * A gift the signed-in person sent. Deliberately has no address field and
 * no recipient contact details: the sender's view of their own gift is
 * "who, what, how much, where in the journey", and nothing more.
 */
export interface SentGift {
  id: string;
  item_title: string;
  seller_name: string;
  price_minor: number;
  currency: string;
  recipient_identity_id: string;
  recipient_name: string;
  note: string;
  status: OrderStatus;
  placed_at: string;
  /**
   * The substrate's durable handle for this transaction (the engagement id).
   * Deliberately NOT the payment reference: that is Stripe's, it belongs to
   * the backend, and the app has no use for it. This is the id that makes the
   * gift reviewable later (ADR-0039).
   */
  reference: string;
}

export interface PlaceGiftInput {
  item: StorefrontItem;
  recipient_identity_id: string;
  recipient_name: string;
  note: string;
}

/**
 * The seam. Production implements this against the NarraTalk backend, which
 * in turn talks to Stripe and to the substrate's service-authenticated
 * commerce routes (docs/architecture/15 in the narraid repo).
 */
export interface StorefrontBackend {
  readonly isMock: boolean;
  listItems(): Promise<StorefrontItem[]>;
  listSentGifts(): Promise<SentGift[]>;
  placeGift(input: PlaceGiftInput): Promise<SentGift>;
  cancelGift(giftId: string): Promise<void>;
}

// ---------------------------------------------------------------- the mock

import AsyncStorage from '@react-native-async-storage/async-storage';

const MOCK_GIFTS_KEY = 'narratalk.mock.sentGifts.v1';

/**
 * A small catalogue that reads like the kind of thing people actually send
 * across a distance: food to a parent's door, flowers for a birthday, a
 * coffee for someone having a week. Prices in minor units, the substrate's
 * convention, so nothing has to be converted later.
 */
const MOCK_CATALOGUE: StorefrontItem[] = [
  {
    id: 'mock-pho',
    seller_id: 'mock-seller-kitchen',
    seller_name: 'Mai Kitchen',
    title: 'Bowl of pho, delivered hot',
    blurb: 'Enough for two. Sent to their door at dinner time.',
    price_minor: 2400,
    currency: 'CAD',
    emoji: '🍜',
    available: true,
  },
  {
    id: 'mock-flowers',
    seller_id: 'mock-seller-florist',
    seller_name: 'Corner Florist',
    title: 'Seasonal bouquet',
    blurb: "Whatever is best that morning, wrapped by hand.",
    price_minor: 5500,
    currency: 'CAD',
    emoji: '💐',
    available: true,
  },
  {
    id: 'mock-coffee',
    seller_id: 'mock-seller-roaster',
    seller_name: 'Ritual Roasters',
    title: 'A bag of coffee',
    blurb: 'Ground for whatever they brew with.',
    price_minor: 2200,
    currency: 'CAD',
    emoji: '☕',
    available: true,
  },
  {
    id: 'mock-cake',
    seller_id: 'mock-seller-bakery',
    seller_name: 'Bà Ngoại Bakery',
    title: 'Birthday cake, written on',
    blurb: 'Say what you want on top. They read it before they cut it.',
    price_minor: 4800,
    currency: 'CAD',
    emoji: '🎂',
    available: true,
  },
  {
    id: 'mock-hamper',
    seller_id: 'mock-seller-grocer',
    seller_name: 'Family Grocer',
    title: 'Week of groceries',
    blurb: 'The quiet one. Rice, oil, eggs, greens, fruit.',
    price_minor: 9000,
    currency: 'CAD',
    emoji: '🧺',
    available: false,
  },
];

async function readMockGifts(): Promise<SentGift[]> {
  try {
    const raw = await AsyncStorage.getItem(MOCK_GIFTS_KEY);
    return raw ? (JSON.parse(raw) as SentGift[]) : [];
  } catch {
    return [];
  }
}

async function writeMockGifts(gifts: SentGift[]): Promise<void> {
  try {
    await AsyncStorage.setItem(MOCK_GIFTS_KEY, JSON.stringify(gifts));
  } catch {
    // A failed local write only loses mock history; never block the flow.
  }
}

export const mockBackend: StorefrontBackend = {
  isMock: true,

  async listItems() {
    // A beat of latency so the loading states are real, not theoretical.
    await new Promise((r) => setTimeout(r, 250));
    return MOCK_CATALOGUE;
  },

  async listSentGifts() {
    const gifts = await readMockGifts();
    return gifts.sort((a, b) => (a.placed_at < b.placed_at ? 1 : -1));
  },

  async placeGift(input) {
    await new Promise((r) => setTimeout(r, 700));
    const gift: SentGift = {
      id: `mock-gift-${Date.now()}`,
      item_title: input.item.title,
      seller_name: input.item.seller_name,
      price_minor: input.item.price_minor,
      currency: input.item.currency,
      recipient_identity_id: input.recipient_identity_id,
      recipient_name: input.recipient_name,
      note: input.note,
      // Every real gift lands here first: paid, waiting on the recipient to
      // say where it goes. The sender never advances past this on their own.
      status: 'awaiting_address',
      placed_at: new Date().toISOString(),
      reference: `mock_engagement_${Math.random().toString(36).slice(2, 10)}`,
    };
    const gifts = await readMockGifts();
    await writeMockGifts([gift, ...gifts]);
    return gift;
  },

  async cancelGift(giftId) {
    const gifts = await readMockGifts();
    await writeMockGifts(
      gifts.map((g) => (g.id === giftId ? { ...g, status: 'cancelled' as const } : g)),
    );
  },
};

// ------------------------------------------------------------ the real thing

import { api, type GiftOrderDto, type StorefrontItemDto } from './api';
import { getNarraToken } from './session';
import { getNarraIdAccessToken } from './narraid';

/**
 * The HTTP backend, against the NarraChat order endpoints
 * (apps/narratalk-api/src/routes/orders.ts).
 *
 * Three things worth knowing before you edit this.
 *
 * IT SENDS AN ITEM ID, NOT A PRICE. The server reads price, title, and
 * seller from its own catalogue row. There is nowhere in placeGift to put a
 * price, and that is deliberate: the version of this that posted
 * {title, price} let a modified client buy a $50 hamper for one cent.
 *
 * RECIPIENT NAMES ARE RESOLVED LOCALLY. The server never returns them; a
 * gift order carries identity ids only. We fill the display name from
 * resolveChatProfiles, the same cache the conversation list uses. An
 * unresolvable name degrades to empty rather than failing the list, because
 * a gift you cannot see is worse than a gift with a missing name.
 *
 * THERE IS NO ADDRESS ANYWHERE IN HERE, in either direction, and no code
 * path that could add one: the server has no field to send and no endpoint
 * to ask. The recipient releases theirs once, to the courier, through the
 * substrate (ADR-0041, src/lib/commerce.ts).
 */
const bearer = () => getNarraToken(getNarraIdAccessToken);

/**
 * Why the sending failed, in terms a screen can act on.
 *
 * This exists because "Could not send that, please try again" is a lie for
 * most of these. Retrying will never make a stranger reachable and will
 * never turn Stripe on. Telling someone to try again when trying again
 * cannot work is a small dishonesty, and small dishonesties are what a
 * network built on trust cannot afford.
 */
export type SendFailure =
  /** They are not someone you have a conversation with. */
  | 'not_reachable'
  /** The seller pulled it, or it went hidden between browsing and paying. */
  | 'gone'
  /** Payments are not switched on yet. Nothing the sender can do. */
  | 'payments_off'
  /** Anything else. This is the only one where retrying is sensible advice. */
  | 'unknown';

/**
 * Pull the server's error slug out of a thrown request error.
 *
 * api.ts's `req` throws `Error("POST /v1/orders 403: {json}")`, so the slug
 * has to be read back out of the message. If that format ever changes this
 * returns undefined and every failure degrades to 'unknown', which is
 * correct-but-vague rather than wrong.
 */
export function sendFailureOf(e: unknown): SendFailure {
  const msg = e instanceof Error ? e.message : String(e);
  const code = /"error"\s*:\s*"([a-z_]+)"/.exec(msg)?.[1];
  switch (code) {
    case 'recipient_not_reachable':
      return 'not_reachable';
    case 'item_not_found':
      return 'gone';
    case 'payments_not_configured':
    case 'payments_not_implemented':
    case 'commerce_not_enabled':
    case 'substrate_not_configured':
      return 'payments_off';
    default:
      return 'unknown';
  }
}

function toItem(d: StorefrontItemDto): StorefrontItem {
  return {
    id: d.id,
    seller_id: d.seller_id,
    seller_name: d.seller_name,
    title: d.title,
    blurb: d.description,
    price_minor: d.price_minor,
    currency: d.currency,
    emoji: d.emoji,
    // The server returns active items only, so anything we can see is
    // purchasable. Out-of-stock arrives when sellers have inventory.
    available: true,
  };
}

function toGift(d: GiftOrderDto, recipientName: string): SentGift {
  return {
    id: d.id,
    item_title: d.item_title,
    seller_name: d.seller_name,
    price_minor: d.price_minor,
    currency: d.currency,
    recipient_identity_id: d.recipient_identity_id,
    recipient_name: recipientName,
    note: d.note,
    status: d.status,
    placed_at: d.placed_at,
    reference: d.engagement_id,
  };
}

/** One batched profile lookup for a page of gifts, not one per row. */
async function namesFor(token: string, orders: GiftOrderDto[]): Promise<Map<string, string>> {
  const ids = [...new Set(orders.map((o) => o.recipient_identity_id))];
  if (ids.length === 0) return new Map();
  try {
    const profiles = await api.resolveChatProfiles(token, ids);
    return new Map(profiles.map((p) => [p.identityId, p.displayName]));
  } catch {
    // A failed name lookup must not hide someone's gifts.
    return new Map();
  }
}

export const httpBackend: StorefrontBackend = {
  isMock: false,

  async listItems() {
    const items = await api.listStorefrontItems(await bearer());
    return items.map(toItem);
  },

  async listSentGifts() {
    const token = await bearer();
    const orders = await api.listSentOrders(token);
    const names = await namesFor(token, orders);
    return orders.map((o) => toGift(o, names.get(o.recipient_identity_id) ?? ''));
  },

  async placeGift(input) {
    const order = await api.placeOrder(await bearer(), {
      itemId: input.item.id,
      recipientIdentityId: input.recipient_identity_id,
      note: input.note,
    });
    // The caller already knows who they picked, so no lookup is needed here.
    return toGift(order, input.recipient_name);
  },

  async cancelGift(giftId) {
    await api.cancelOrder(await bearer(), giftId);
  },
};

/**
 * THE ONE LINE. `mockBackend` runs entirely on-device and moves no money;
 * `httpBackend` talks to the NarraChat order endpoints for real.
 *
 * It stays on the mock until two things are true, both of them Tan's:
 * the NarraChat backend is deployed with migration 0097 applied, and Stripe
 * Connect is configured. Until then httpBackend answers 503
 * payments_not_configured on every checkout, which is the correct behaviour
 * (the server refuses rather than pretending) but a poor demo.
 *
 * Screens import `backend` and never know which one they got.
 */
export const backend: StorefrontBackend = mockBackend;

/** What the sender is told at each step. Never mentions an address. */
export function statusLabel(status: OrderStatus): string {
  switch (status) {
    case 'awaiting_address':
      return 'Waiting for them to choose where it goes';
    case 'preparing':
      return 'Being prepared';
    case 'shipped':
      return 'On its way';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Cancelled';
  }
}
