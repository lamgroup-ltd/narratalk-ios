/**
 * Sender-side commerce for NarraTalk (ADR-0040): storefronts, and sending a
 * real thing to someone you love.
 *
 * ============================ READ THIS FIRST ============================
 * The checkout in here is a MOCK. It moves no money, talks to no bank, and
 * stores nothing outside this device. It exists so the sending experience
 * can be built and felt before Stripe Connect is wired, and so the shape of
 * every call is already correct when the real backend arrives.
 *
 * Every mock function is behind the `StorefrontBackend` interface below.
 * Swapping to production is: implement that interface against the NarraChat
 * backend and change ONE line (the `backend` export at the bottom). No
 * screen changes.
 * ========================================================================
 *
 * Why the app cannot just call the substrate directly for this half:
 * creating an order (an engagement) and opening a deliver-to grant are
 * SERVICE-authenticated on the substrate. This app holds a human token, by
 * design, so those calls must be made by the NarraTalk backend on the
 * sender's behalf. The mock stands exactly where that backend will stand.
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
  /** Opaque reference the backend gets from the payments provider. */
  payment_ref: string;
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

const mockBackend: StorefrontBackend = {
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
      payment_ref: `mock_pi_${Math.random().toString(36).slice(2, 10)}`,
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

/**
 * THE ONE LINE TO CHANGE when the NarraTalk backend can take orders:
 * replace mockBackend with the real implementation. Screens import
 * `backend` and never know the difference.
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
