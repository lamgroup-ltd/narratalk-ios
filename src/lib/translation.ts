/**
 * Inbound-translation helper for the seamless UX principle (CLAUDE.md Principle 5).
 *
 * The receiver never taps "translate" or "confirm". When auto-translate is on, an
 * inbound foreign-language message is translated in place; the only control is a
 * subtle "see original" toggle. Revealing the original is a passive signal that the
 * translation may not have landed (receiver_expressed_confusion), fired through the
 * substrate without any "rate this translation" UI.
 *
 * Everything goes through narratalk-api -> NarraLanguage (Principle 10). A failure (the substrate
 * restarting, a network blip, a 503) must NEVER permanently disable translation for the session,
 * because translation is the product's moat. Instead we back off for a few seconds and resume: the
 * next message tries again, and the message that failed will be re-attempted on next render.
 * A transient hiccup can pause translation briefly but can never silently kill it for the rest
 * of the session (which is exactly the bug a permanent latch caused).
 *
 * Ported from apps/narratalk-web/src/lib/translation.ts.
 * Adapted: api(bearer).method() -> api.method(bearer, ...) (mobile calling convention).
 * DOM-free: plain TypeScript, no browser globals.
 */

import { isCacheableForSharedAnonymousStore } from '@narratalk/narralanguage-edge';
import { api } from './api';
import { lookupLocalPackTranslation, syncPacksForTarget } from './translation-packs';

// A short cool-down after a failure, NOT a permanent latch. One transient error must never disable
// the moat for the whole session. After the window the next call tries again.
let cooldownUntil = 0;
const COOLDOWN_MS = 8000;

/**
 * Client-side translation cache.
 *
 * The same message gets re-rendered constantly (polls, focus refreshes, list updates), and without
 * this every render fired a fresh /v1/translate. This memoizes the result per (target, sender,
 * register, text) for the session's lifetime, and de-dupes concurrent in-flight calls, so each
 * unique message is translated exactly once.
 */
const resultCache = new Map<string, InboundTranslation>();
const inflight = new Map<string, Promise<InboundTranslation | null>>();
const MAX_CACHE = 3000;

// Negative cache (1c): a message that just FAILED is not re-attempted for a short window. Without this,
// the 20s conversation refetch re-fires /v1/translate for every message that returned null (a transient
// blip, or text the substrate could not translate), re-billing the same message again and again. The
// global cooldown only pauses ~8s; this stops a specific failed message from being hammered while still
// letting it retry after the window. Cleared the moment that message succeeds.
const negativeCache = new Map<string, number>();
const NEGATIVE_TTL_MS = 60_000;

function cacheKey(
  text: string,
  targetLanguage: string,
  senderId?: string,
  address?: { firstPerson?: string; secondPerson?: string },
  conversationId?: string,
): string {
  return [
    targetLanguage,
    senderId ?? '',
    conversationId ?? '',
    address?.firstPerson ?? '',
    address?.secondPerson ?? '',
    text.trim(),
  ].join('');
}

/** Clear the failure cool-down immediately (e.g. after configuring NarraLanguage). Test/dev use. */
export function resetLanguageAvailability(): void {
  cooldownUntil = 0;
}

export interface InboundTranslation {
  translatedText: string;
  sourceLanguage?: string;
  translationKey?: string;
  /** True when the message is already in the target language (no indicator needed). */
  sameLanguage: boolean;
}

/**
 * Translate an inbound message into the target language. Returns null when the
 * substrate is unavailable (so the caller shows the original silently).
 */
export async function translateInbound(
  bearer: string,
  text: string,
  targetLanguage: string,
  senderId?: string,
  address?: { firstPerson?: string; secondPerson?: string },
  conversationId?: string,
): Promise<InboundTranslation | null> {
  if (Date.now() < cooldownUntil || !text.trim() || !targetLanguage) return null;

  const key = cacheKey(text, targetLanguage, senderId, address, conversationId);
  const hit = resultCache.get(key);
  if (hit) return hit; // already translated this session: no network, no AI
  const negUntil = negativeCache.get(key);
  if (negUntil !== undefined) {
    if (Date.now() < negUntil) return null; // failed recently: do not re-bill this message yet
    negativeCache.delete(key); // window elapsed: allow a retry
  }
  const pending = inflight.get(key);
  if (pending) return pending; // identical request already in flight: ride it instead of firing again

  // Keep this device's cache packs fresh in the background (throttled; never blocks).
  syncPacksForTarget(bearer, targetLanguage);

  const promise = (async (): Promise<InboundTranslation | null> => {
    // Local pack hit first (E2EE Directive P0.2): free, offline, and the text never leaves
    // the device. SKIPPED when an address register is active, because the server returns the
    // relationship-correct rendering and a neutral local hit must not silently replace it.
    // The matched hash doubles as translationKey, so the Principle 5 signal loop is intact.
    if (!address || (!address.firstPerson && !address.secondPerson)) {
      const local = await lookupLocalPackTranslation(text, targetLanguage);
      if (local) {
        const out: InboundTranslation = {
          translatedText: local.translatedText,
          sourceLanguage: local.sourceLanguage,
          translationKey: local.translationKey,
          sameLanguage: false,
        };
        if (resultCache.size >= MAX_CACHE) {
          const oldest = resultCache.keys().next().value;
          if (oldest !== undefined) resultCache.delete(oldest);
        }
        resultCache.set(key, out);
        negativeCache.delete(key);
        inflight.delete(key);
        return out;
      }
    }
    try {
      // Pass the message sender so the substrate can use the sender's profile language as the
      // translation source, instead of re-detecting every message. The address register
      // (anonymous pronouns) makes the translation use the relationship-correct form.
      const res = await api.translate(bearer, {
        text,
        targetLanguage,
        ...(senderId ? { senderId } : {}),
        ...(conversationId ? { conversationId } : {}),
        ...(address && (address.firstPerson || address.secondPerson) ? { address } : {}),
      });
      // Only treat it as "same language" on POSITIVE evidence: the detected source equals the
      // target, or the returned text is unchanged. A MISSING detected source is not evidence of
      // same-language (it usually means detection was skipped), and treating it as such used to
      // hide real translations. When in doubt, show the translation.
      const sameLanguage =
        res.sourceLanguage === targetLanguage || res.translatedText.trim() === text.trim();
      const out: InboundTranslation = {
        translatedText: res.translatedText,
        sameLanguage,
      };
      if (res.sourceLanguage !== undefined) out.sourceLanguage = res.sourceLanguage;
      if (res.translationKey !== undefined) out.translationKey = res.translationKey;
      // Memoize so re-renders of this exact message never cost another call.
      if (resultCache.size >= MAX_CACHE) {
        const oldest = resultCache.keys().next().value;
        if (oldest !== undefined) resultCache.delete(oldest);
      }
      resultCache.set(key, out);
      negativeCache.delete(key); // success: clear any prior failure marker for this message
      return out;
    } catch {
      // Any failure: back off briefly (global), AND mark THIS message so the 20s refetch does not
      // re-bill it every cycle. Both are short windows, never a permanent latch.
      cooldownUntil = Date.now() + COOLDOWN_MS;
      negativeCache.set(key, Date.now() + NEGATIVE_TTL_MS);
      return null;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}

/**
 * Client-side learning extractor (E2EE Directive P0.4).
 *
 * A user's translation FIX teaches the shared cache, which makes the corrected text a
 * derived-data crossing: it may leave the device only when (a) the on-device
 * anonymization filter passes it and (b) the user's translation_caching consent row
 * is granted (the settings toggle that governs anonymized phrases entering the shared cache) (principle 4: no row, no crossing). Returns the text to attach, or
 * undefined to send the signal text-free (confidence still tunes server-side; the
 * user's own local rendering is already fixed either way, so the seamless UX loses
 * nothing). The BFF and substrate enforce the same rules as backstops.
 * Ported from apps/narratalk-web/src/lib/translation.ts.
 */
const CONSENT_TTL_MS = 10 * 60 * 1000;
let consentCache: { granted: boolean; at: number } | null = null;

async function hasImprovementConsent(bearer: string): Promise<boolean> {
  if (consentCache && Date.now() - consentCache.at < CONSENT_TTL_MS) return consentCache.granted;
  try {
    const consents = await api.listConsents(bearer);
    const granted = consents.some((c) => c.consentType === 'translation_caching' && c.status === 'granted');
    consentCache = { granted, at: Date.now() };
    return granted;
  } catch {
    // Unknown consent state: be conservative, withhold the text this time. Do not cache
    // the failure long; the next correction re-checks.
    consentCache = { granted: false, at: Date.now() - CONSENT_TTL_MS + 30_000 };
    return false;
  }
}

export async function prepareCorrectionForSharing(
  bearer: string,
  correctedText: string,
): Promise<string | undefined> {
  const text = correctedText.trim();
  if (!text) return undefined;
  if (!isCacheableForSharedAnonymousStore(text)) return undefined;
  return (await hasImprovementConsent(bearer)) ? text : undefined;
}

/**
 * Fire a passive learning signal. Best-effort: never throws into the UI. Used when
 * the receiver reveals the original (a hint the translation was unclear).
 */
export function recordSignal(
  bearer: string,
  translationKey: string,
  signal: 'receiver_responded_normally' | 'receiver_expressed_confusion',
): void {
  if (Date.now() < cooldownUntil) return;
  void api
    .signal(bearer, { translationKey, signal })
    .catch(() => {
      /* swallow: signals are fire-and-forget */
    });
}

// languageLabel (the "translated from X" affordance) is re-exported from the shared languages
// list so the picker and this label stay in sync across all supported languages.
export { languageLabel } from '@narratalk/domain';
