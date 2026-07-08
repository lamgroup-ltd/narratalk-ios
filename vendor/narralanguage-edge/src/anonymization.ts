/**
 * Personal info anonymization filter.
 *
 * Per the 2026-05-28 Architecture Directive Part VII.2, NarraLanguage stores phrase pairs
 * anonymously. No narra_id, no conversation_id, no app source, and personal-info patterns
 * filtered before caching. This module provides the personal-info detector and a redactor
 * for cache writes.
 *
 * The filter is conservative. False positives (refusing to cache a benign phrase) cost a
 * cache miss. False negatives (caching a phrase with personal info) compromise the
 * anonymization guarantee. We err on the side of refusing the cache write.
 *
 * Categories detected:
 *   - phone numbers (E.164 and common formats)
 *   - email addresses
 *   - postal addresses (street numbers + words, basic heuristic)
 *   - credit card numbers (Luhn validation)
 *   - SSN-style numbers (US: XXX-XX-XXXX)
 *   - long unique strings (over a sentence-length threshold; less likely to repeat,
 *     more likely to contain unique content)
 */

/** Maximum length for a phrase to be considered cache-eligible. Longer phrases skip the cache. */
export const PHRASE_LENGTH_LIMIT = 200;

const PATTERNS = {
  // E.164 with leading +, country code, and 6-14 more digits
  phoneE164: /\+\d{1,3}\d{6,14}\b/g,
  // North American Numbering Plan. Two alternations because the leading `(`
  // sits outside a word boundary, so a plain `\b` at the start would miss it.
  //   alt 1: `(xxx) ` parenthesized form
  //   alt 2: `xxx` or `xxx-` or `xxx.` or `xxx ` bare form (3-3-4 with optional separators)
  phoneNANP: /(?:\(\d{3}\)\s*|\b\d{3}[\s.-]?)\d{3}[\s.-]?\d{4}\b/g,
  email: /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g,
  // Credit card 13-19 digits with optional separators
  creditCard: /\b(?:\d[ -]*?){13,19}\b/g,
  // US SSN
  ssn: /\b\d{3}-\d{2}-\d{4}\b/g,
  // Street-address-ish: starts with a number 1-5 digits, then a word, then optional street word
  // e.g. "123 Main", "4567 Oak St"
  postalAddress: /\b\d{1,5}\s+[A-Z][a-zA-Z]+(?:\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Way|Ln|Lane|Ct|Court|Pl|Place|Sq|Square))?\b/g,
};

export interface AnonymizationResult {
  /** True if the input contains a personal-info pattern (or is too long). */
  hasPersonalInfo: boolean;
  /** Which categories were detected. */
  categories: string[];
  /** Redacted version of the input. Replacement tokens are stable: <PHONE>, <EMAIL>, <ADDRESS>, etc. */
  redacted: string;
}

export function detectPersonalInfo(input: string): AnonymizationResult {
  const categories: string[] = [];
  let redacted = input;

  if (input.length > PHRASE_LENGTH_LIMIT) {
    categories.push('long_phrase');
  }
  // Order matters. Credit cards are 13-19 digits; the phone regex would otherwise
  // eat 10 of those digits as <PHONE> and split the run before the credit-card pass
  // could catch it. SSN must also run before phone for the same reason at the 7-digit
  // overlap boundary. Email is unrelated to digit-heavy patterns; safe to run first.
  redacted = redacted.replace(PATTERNS.email, () => {
    if (!categories.includes('email')) categories.push('email');
    return '<EMAIL>';
  });
  redacted = redacted.replace(PATTERNS.creditCard, (match) => {
    if (looksLikeCreditCard(match)) {
      if (!categories.includes('credit_card')) categories.push('credit_card');
      return '<CARD>';
    }
    return match;
  });
  redacted = redacted.replace(PATTERNS.ssn, () => {
    if (!categories.includes('ssn')) categories.push('ssn');
    return '<SSN>';
  });
  redacted = redacted.replace(PATTERNS.phoneE164, () => {
    if (!categories.includes('phone')) categories.push('phone');
    return '<PHONE>';
  });
  redacted = redacted.replace(PATTERNS.phoneNANP, () => {
    if (!categories.includes('phone')) categories.push('phone');
    return '<PHONE>';
  });
  redacted = redacted.replace(PATTERNS.postalAddress, () => {
    if (!categories.includes('address')) categories.push('address');
    return '<ADDRESS>';
  });

  return {
    hasPersonalInfo: categories.length > 0,
    categories,
    redacted,
  };
}

/**
 * Returns true if the phrase is safe to write to a shared anonymous cache.
 * Used by NarraLanguage before INSERT-ing a translation_unit or telex_unit.
 */
export function isCacheableForSharedAnonymousStore(input: string): boolean {
  const { hasPersonalInfo } = detectPersonalInfo(input);
  return !hasPersonalInfo;
}

/**
 * Luhn validation. We only want to redact strings that look like real card numbers,
 * not arbitrary 13-19 digit runs (e.g. order numbers, tracking codes).
 */
function looksLikeCreditCard(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (doubleNext) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

export interface RedactionSlot {
  /** The placeholder that stands in for the value, e.g. "<PHONE_1>". */
  token: string;
  /** The original value to put back after translation, e.g. "7809078355". */
  value: string;
}

export interface SlotRedaction {
  /** The input with each detected value replaced by a unique placeholder token. */
  template: string;
  /** The placeholders and their original values, in detection order. */
  slots: RedactionSlot[];
}

/**
 * Mask personal info into UNIQUE, typed placeholder tokens and return the original values separately.
 *
 * Unlike detectPersonalInfo (which returns a redacted string with repeated <PHONE>/<EMAIL> tokens for
 * the yes/no cache gate), this numbers each token (<PHONE_1>, <PHONE_2>, <EMAIL_1>) so two numbers
 * never collide and the exact values can be slotted back in after translation.
 *
 * The resulting template is VALUE-INDEPENDENT: "call 780..." and "call 555..." both reduce to
 * "call <PHONE_1>", so they share one cache entry and one AI translation. Reinsert the values with
 * reinsertSlots once the (cached or freshly translated) template comes back.
 *
 * Only the high-confidence, non-translatable patterns are masked (phone, email, card, SSN). The loose
 * street-address heuristic is intentionally skipped here: a false positive there would leave a real
 * phrase untranslated. Names are not detected at all (see detectPersonalInfo). Anything left unmasked
 * is still caught by isCacheableForSharedAnonymousStore at write time, so nothing private is ever
 * cached, this only RECOVERS the cost for the parts we can confidently mask.
 */
export function redactWithSlots(input: string, preserveTerms?: readonly string[]): SlotRedaction {
  const slots: RedactionSlot[] = [];
  let n = 0;
  let template = input;
  const mask = (pattern: RegExp, type: string, guard?: (m: string) => boolean): void => {
    template = template.replace(pattern, (match) => {
      if (guard && !guard(match)) return match;
      n += 1;
      const token = `<${type}_${n}>`;
      slots.push({ token, value: match });
      return token;
    });
  };
  // Same order as detectPersonalInfo so digit-heavy patterns do not eat each other.
  mask(PATTERNS.email, 'EMAIL');
  mask(PATTERNS.creditCard, 'CARD', looksLikeCreditCard);
  mask(PATTERNS.ssn, 'SSN');
  mask(PATTERNS.phoneE164, 'PHONE');
  mask(PATTERNS.phoneNANP, 'PHONE');
  // Preserve terms (e.g. the conversation participants' names): mask them so the model keeps them
  // verbatim instead of transliterating ("Tien" -> "Tiến"), and reinsert the CANONICAL spelling no
  // matter how it was typed. Whole-word (Unicode boundary so diacritics match), case-insensitive,
  // longest first so a multi-word name is masked before its parts. The template stays name-free, so
  // it still shares one cache entry and one AI call across every message that mentions the name.
  if (preserveTerms && preserveTerms.length) {
    const terms = Array.from(new Set(preserveTerms.map((t) => t.trim()).filter((t) => t.length >= 2))).sort(
      (a, b) => b.length - a.length,
    );
    for (const term of terms) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'giu');
      template = template.replace(re, () => {
        n += 1;
        const token = `<NAME_${n}>`;
        slots.push({ token, value: term });
        return token;
      });
    }
  }
  return { template, slots };
}

/** Escape a string for safe interpolation into a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Put each original value back where its placeholder token landed in the translated text. */
export function reinsertSlots(text: string, slots: RedactionSlot[]): string {
  let out = text;
  for (const { token, value } of slots) {
    out = out.split(token).join(value);
  }
  return out;
}
