/**
 * NarraLanguage Edge Runtime (E2EE Directive Section 8.1, P0.2).
 *
 * The substrate's on-device half: everything a client needs to resolve translation
 * cache hits LOCALLY from downloaded cache packs, without sending the message text
 * anywhere. Consumer apps embed THIS package instead of rolling their own lookup
 * (Principle 10: apps never build their own translation, they embed NarraLanguage's
 * runtime). The server (apps/narralanguage-api) uses the same functions to build
 * packs and to hash lookups, so client and server can never drift.
 *
 * Environment-neutral by design: no node:crypto, no WebCrypto, no storage. Hashing
 * and persistence differ per platform (node createHash, browser crypto.subtle,
 * React Native expo-crypto), so callers inject a sha256-hex function and their own
 * storage. Everything here is pure.
 */

export * from './anonymization';

/** Identical to the server's cache normalization. Byte-for-byte parity is the contract. */
export function normalizeSourceText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface EdgeAddressRegister {
  firstPerson?: string;
  secondPerson?: string;
}

/**
 * Build the EXACT pre-hash string the substrate hashes for a translation_unit key
 * (apps/narralanguage-api/src/lib/cache.ts hashTranslationKey). sha256-hex of this
 * string IS the translation key / source_hash. The voice and closeness segments are
 * deliberately absent: they are server-known context a device cannot reproduce, so
 * rows keyed with them are never shipped in packs (see isBaseHash below).
 */
export function buildTranslationHashInput(
  sourceLanguage: string,
  targetLanguage: string,
  sourceText: string,
  register?: EdgeAddressRegister,
): string {
  let norm = `${sourceLanguage}|${targetLanguage}|${normalizeSourceText(sourceText)}`;
  if (register && (register.firstPerson || register.secondPerson)) {
    norm += `|reg:${(register.firstPerson ?? '').toLowerCase()}>${(register.secondPerson ?? '').toLowerCase()}`;
  }
  return norm;
}

export type Sha256Hex = (input: string) => string;
export type Sha256HexAsync = (input: string) => Promise<string>;

/**
 * Build the EXACT pre-hash string the substrate hashes for a telex_unit key
 * (apps/narralanguage-api/src/lib/cache.ts hashTelexKey). sha256-hex of this string
 * IS the input_hash. The proofread cache shares the table under a sentinel language
 * with a case-preserving key shape, so those rows never collide with telex keys.
 */
export function buildTelexHashInput(language: string, inputText: string): string {
  return `${language}|${normalizeSourceText(inputText)}`;
}

/**
 * True when the text already carries Vietnamese diacritics (precomposed tone vowels or
 * the letter set beyond ASCII). Client-side gate ONLY: a message that is already accented
 * has nothing for telex restoration to do, so local lookups skip it. The server keeps its
 * own detection; this one just avoids pointless hashing on the device.
 */
export function hasVietnameseDiacritics(text: string): boolean {
  return /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(text);
}

/** A language pair in pack naming: `${source}-${target}`, BCP-47 primary tags. */
export type PackPair = `${string}-${string}`;

export function parsePackPair(pair: string): { source: string; target: string } | null {
  const m = /^([a-z]{2,3}(?:-[a-z0-9]{2,8})?)-([a-z]{2,3}(?:-[a-z0-9]{2,8})?)$/i.exec(pair);
  if (!m || m[1] === undefined || m[2] === undefined) return null;
  return { source: m[1].toLowerCase(), target: m[2].toLowerCase() };
}

/**
 * Pack wire format. Rows are tuples to keep packs small:
 * [source_hash, domain, target_text, confidence].
 * No source text ships in a pack: lookups are hash-only, so packs never spread the
 * cache's source phrases to devices that have not typed them.
 */
export type PackRow = [hash: string, domain: string, targetText: string, confidence: number];

export interface TranslationPack {
  v: 1;
  pair: string;
  version: string;
  builtAt: string;
  rows: PackRow[];
}

export interface PackManifestEntry {
  pair: string;
  version: string;
  rows: number;
  bytes: number;
}

/** Lookup key inside a hydrated pack: hash + domain (the server's cache key shape). */
export function packRowKey(hash: string, domain: string): string {
  return `${hash}:${domain}`;
}

export const DEFAULT_TRANSLATION_DOMAIN = 'general';

/**
 * Server-side pack builder helper: keep only rows whose stored source_hash equals the
 * BASE hash of (pair, source_text). Rows written with register, voice, or closeness
 * segments fail this equality and stay server-only, because a device cannot recompute
 * their keys (voice, closeness) or should not receive another relationship's rendering
 * (register). source_text is stored normalized, so hashing it again is idempotent.
 */
export function isBaseHashRow(
  sourceLanguage: string,
  targetLanguage: string,
  storedNormalizedSourceText: string,
  storedSourceHash: string,
  sha256Hex: Sha256Hex,
): boolean {
  const input = buildTranslationHashInput(sourceLanguage, targetLanguage, storedNormalizedSourceText);
  return sha256Hex(input) === storedSourceHash;
}

/** A hydrated, queryable pack: Map of packRowKey -> [targetText, confidence]. */
export type HydratedPack = Map<string, [targetText: string, confidence: number]>;

export function hydratePack(pack: TranslationPack): HydratedPack {
  const map: HydratedPack = new Map();
  for (const [hash, domain, target, confidence] of pack.rows) {
    map.set(packRowKey(hash, domain), [target, confidence]);
  }
  return map;
}

/**
 * Telex pack wire format (P0.1). Rows are [input_hash, output_text, confidence] tuples;
 * like translation packs, no input text ships, lookups are hash-only.
 */
export type TelexPackRow = [hash: string, outputText: string, confidence: number];

export interface TelexPack {
  v: 1;
  language: string;
  version: string;
  builtAt: string;
  rows: TelexPackRow[];
}

/** A hydrated, queryable telex pack: Map of input_hash -> [outputText, confidence]. */
export type HydratedTelexPack = Map<string, [outputText: string, confidence: number]>;

export function hydrateTelexPack(pack: TelexPack): HydratedTelexPack {
  const map: HydratedTelexPack = new Map();
  for (const [hash, output, confidence] of pack.rows) map.set(hash, [output, confidence]);
  return map;
}

export interface LocalTelexHit {
  correctedText: string;
  confidence: number;
}

/**
 * Resolve a telex correction locally from a hydrated pack. Null on miss (caller falls
 * through to the server exactly as before). Callers should skip already-accented text
 * (hasVietnameseDiacritics) since there is nothing to restore.
 */
export async function lookupLocalTelex(
  pack: HydratedTelexPack | undefined,
  language: string,
  text: string,
  sha256Hex: Sha256HexAsync,
): Promise<LocalTelexHit | null> {
  const trimmed = text.trim();
  if (!pack || pack.size === 0 || !trimmed) return null;
  const hash = await sha256Hex(buildTelexHashInput(language, trimmed));
  const row = pack.get(hash);
  if (!row) return null;
  return { correctedText: row[0], confidence: row[1] };
}

export interface LocalTranslationHit {
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  confidence: number;
  /** The matched source_hash. Doubles as translationKey, so implicit learning signals
   * (sent_as_is, receiver_expressed_confusion, ...) keep flowing on local hits and the
   * Principle 5 loop stays intact even when no text ever left the device. */
  translationKey: string;
}

/**
 * Resolve a translation locally from hydrated packs. The caller does not need to know
 * the source language: every held pair whose target matches is tried (one sha256 per
 * candidate), and the matched pair reveals the source language for the "translated
 * from X" affordance. Returns null on miss; the caller falls through to the server
 * exactly as before. Callers should SKIP this when an address register is active for
 * the conversation: the server path returns the relationship-correct rendering, and a
 * neutral local hit must not silently replace it.
 */
export async function lookupLocalTranslation(
  packs: ReadonlyMap<string, HydratedPack>,
  text: string,
  targetLanguage: string,
  sha256Hex: Sha256HexAsync,
  domain: string = DEFAULT_TRANSLATION_DOMAIN,
): Promise<LocalTranslationHit | null> {
  const trimmed = text.trim();
  if (!trimmed || !targetLanguage) return null;
  const target = targetLanguage.toLowerCase();
  for (const [pair, pack] of packs) {
    const parsed = parsePackPair(pair);
    if (!parsed || parsed.target !== target || pack.size === 0) continue;
    const hash = await sha256Hex(buildTranslationHashInput(parsed.source, parsed.target, trimmed));
    const row = pack.get(packRowKey(hash, domain));
    if (!row) continue;
    return {
      translatedText: row[0],
      sourceLanguage: parsed.source,
      targetLanguage: parsed.target,
      confidence: row[1],
      translationKey: hash,
    };
  }
  return null;
}
