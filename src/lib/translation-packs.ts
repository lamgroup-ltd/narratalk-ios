/**
 * Local translation cache packs (E2EE Directive P0.2, NarraLanguage Edge Runtime).
 *
 * Downloads per-language-pair slices of NarraLanguage's shared anonymous cache through
 * narratalk-api and resolves translation cache HITS on this device: no message text
 * leaves the phone for a hit, it works offline, and it stays free (Principle 6,
 * "translation through cache, unlimited"). Misses fall through to the existing server
 * path unchanged. Lookup logic lives in @narratalk/narralanguage-edge (vendored) so
 * this client and the substrate can never drift.
 *
 * Ported from apps/narratalk-web/src/lib/translation-packs.ts.
 * Adapted: IndexedDB -> AsyncStorage, crypto.subtle -> expo-crypto, api(bearer).x -> api.x(bearer).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import {
  hasVietnameseDiacritics,
  hydratePack,
  hydrateTelexPack,
  lookupLocalTelex,
  lookupLocalTranslation,
  type HydratedPack,
  type HydratedTelexPack,
  type LocalTelexHit,
  type LocalTranslationHit,
  type TelexPack,
  type TranslationPack,
} from '@narratalk/narralanguage-edge';
import { api } from './api';

const packs = new Map<string, HydratedPack>();
const versions = new Map<string, string>();

const RESYNC_MS = 12 * 60 * 60 * 1000;
const FAIL_BACKOFF_MS = 10 * 60 * 1000;
/** Source languages worth holding packs for at launch. Vietnamese-English is the traffic. */
const PACK_SOURCES = ['vi', 'en'];

const syncState = new Map<string, { at: number; failed: boolean }>();

const KEY_PREFIX = 'langpack:';
const INDEX_KEY = 'langpack-pairs';

async function persistedPairs(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(INDEX_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

async function persistPack(pack: TranslationPack): Promise<void> {
  try {
    const pairs = await persistedPairs();
    if (!pairs.includes(pack.pair)) {
      await AsyncStorage.setItem(INDEX_KEY, JSON.stringify([...pairs, pack.pair]));
    }
    await AsyncStorage.setItem(KEY_PREFIX + pack.pair, JSON.stringify(pack));
  } catch {
    /* persistence is best-effort; in-memory packs still serve this session */
  }
}

/** Hydrate persisted packs once per session so offline sessions still get local hits. */
let hydrated: Promise<void> | null = null;
function ensureHydrated(): Promise<void> {
  hydrated ??= (async () => {
    for (const pair of await persistedPairs()) {
      try {
        const raw = await AsyncStorage.getItem(KEY_PREFIX + pair);
        if (!raw) continue;
        const pack = JSON.parse(raw) as TranslationPack;
        if (pack?.v !== 1 || !Array.isArray(pack.rows)) continue;
        packs.set(pack.pair, hydratePack(pack));
        versions.set(pack.pair, pack.version);
      } catch {
        /* skip a corrupt entry; it gets rewritten on the next sync */
      }
    }
  })();
  return hydrated;
}

function sha256Hex(input: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, input);
}

function pairsForTarget(targetLanguage: string): string[] {
  const target = targetLanguage.toLowerCase();
  return PACK_SOURCES.filter((s) => s !== target).map((s) => `${s}-${target}`);
}

/**
 * Background-sync the packs that can serve this target language. Fire-and-forget from
 * the translate path; throttled per pair set; failures back off quietly (the server
 * path keeps working regardless).
 */
export function syncPacksForTarget(bearer: string, targetLanguage: string): void {
  const pairs = pairsForTarget(targetLanguage);
  if (pairs.length === 0) return;
  const stateKey = pairs.join(',');
  const state = syncState.get(stateKey);
  if (state && Date.now() - state.at < (state.failed ? FAIL_BACKOFF_MS : RESYNC_MS)) return;
  syncState.set(stateKey, { at: Date.now(), failed: false });
  void (async () => {
    try {
      await ensureHydrated();
      const manifest = await api.translationPackManifest(bearer, pairs);
      for (const entry of manifest.packs) {
        if (entry.rows === 0) continue;
        if (versions.get(entry.pair) === entry.version) continue;
        const pack = (await api.translationPack(bearer, entry.pair)) as TranslationPack;
        if (pack?.v !== 1 || !Array.isArray(pack.rows)) continue;
        packs.set(pack.pair, hydratePack(pack));
        versions.set(pack.pair, pack.version);
        await persistPack(pack);
      }
    } catch {
      // Quiet failure: local packs are an optimization, never a dependency.
      syncState.set(stateKey, { at: Date.now(), failed: true });
    }
  })();
}

/**
 * Resolve a translation from local packs. Null on miss (caller falls through to the
 * server). Callers must skip this when an address register is active: the server
 * returns the relationship-correct rendering and a neutral local hit must not
 * silently replace it.
 */
export async function lookupLocalPackTranslation(
  text: string,
  targetLanguage: string,
): Promise<LocalTranslationHit | null> {
  await ensureHydrated();
  if (packs.size === 0) return null;
  try {
    return await lookupLocalTranslation(packs, text, targetLanguage, sha256Hex);
  } catch {
    return null;
  }
}

// --- Telex packs (P0.1): same machinery over the telex cache. ---

const telexPacks = new Map<string, HydratedTelexPack>();
const telexVersions = new Map<string, string>();
const TELEX_KEY_PREFIX = 'telexpack:';
const TELEX_INDEX_KEY = 'telexpack-langs';

let telexHydrated: Promise<void> | null = null;
function ensureTelexHydrated(): Promise<void> {
  telexHydrated ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(TELEX_INDEX_KEY);
      const langs = raw ? (JSON.parse(raw) as unknown) : [];
      if (!Array.isArray(langs)) return;
      for (const lang of langs) {
        if (typeof lang !== 'string') continue;
        const packRaw = await AsyncStorage.getItem(TELEX_KEY_PREFIX + lang);
        if (!packRaw) continue;
        const pack = JSON.parse(packRaw) as TelexPack;
        if (pack?.v !== 1 || !Array.isArray(pack.rows)) continue;
        telexPacks.set(pack.language, hydrateTelexPack(pack));
        telexVersions.set(pack.language, pack.version);
      }
    } catch {
      /* corrupt index: next sync rebuilds it */
    }
  })();
  return telexHydrated;
}

async function persistTelexPack(pack: TelexPack): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(TELEX_INDEX_KEY);
    const langs = raw ? (JSON.parse(raw) as string[]) : [];
    if (Array.isArray(langs) && !langs.includes(pack.language)) {
      await AsyncStorage.setItem(TELEX_INDEX_KEY, JSON.stringify([...langs, pack.language]));
    }
    await AsyncStorage.setItem(TELEX_KEY_PREFIX + pack.language, JSON.stringify(pack));
  } catch {
    /* best-effort */
  }
}

/** Background-sync the telex pack for a language. Throttled; quiet failure. */
export function syncTelexPack(bearer: string, language: string): void {
  const lang = language.toLowerCase();
  const stateKey = `telex:${lang}`;
  const state = syncState.get(stateKey);
  if (state && Date.now() - state.at < (state.failed ? FAIL_BACKOFF_MS : RESYNC_MS)) return;
  syncState.set(stateKey, { at: Date.now(), failed: false });
  void (async () => {
    try {
      await ensureTelexHydrated();
      const manifest = await api.telexPackManifest(bearer, [lang]);
      for (const entry of manifest.packs) {
        if (entry.rows === 0) continue;
        if (telexVersions.get(entry.pair) === entry.version) continue;
        const pack = (await api.telexPack(bearer, entry.pair)) as TelexPack;
        if (pack?.v !== 1 || !Array.isArray(pack.rows)) continue;
        telexPacks.set(pack.language, hydrateTelexPack(pack));
        telexVersions.set(pack.language, pack.version);
        await persistTelexPack(pack);
      }
    } catch {
      syncState.set(stateKey, { at: Date.now(), failed: true });
    }
  })();
}

/**
 * Resolve a telex correction locally. Null on miss or when the text is already accented
 * (nothing to restore); the caller falls through to the server path.
 */
export async function lookupLocalTelexCorrection(
  text: string,
  language: string,
): Promise<LocalTelexHit | null> {
  if (hasVietnameseDiacritics(text)) return null;
  await ensureTelexHydrated();
  try {
    return await lookupLocalTelex(telexPacks.get(language.toLowerCase()), language.toLowerCase(), text, sha256Hex);
  } catch {
    return null;
  }
}

/** Storage & data (settings slice 4): held pack pairs/languages and total cached phrases. */
export async function packStats(): Promise<{ pairs: number; phrases: number }> {
  await ensureHydrated();
  await ensureTelexHydrated();
  let phrases = 0;
  for (const p of packs.values()) phrases += p.size;
  for (const p of telexPacks.values()) phrases += p.size;
  return { pairs: packs.size + telexPacks.size, phrases };
}

/** Drop all downloaded language packs (memory + disk). They re-sync automatically on
 *  the next translation, so this only reclaims space, nothing is lost for good. */
export async function clearPacks(): Promise<void> {
  try {
    packs.clear();
    versions.clear();
    telexPacks.clear();
    telexVersions.clear();
    syncState.clear();
    const keys = (await AsyncStorage.getAllKeys()).filter(
      (k) => k.startsWith('langpack') || k.startsWith('telexpack'),
    );
    if (keys.length > 0) await AsyncStorage.multiRemove(keys);
  } catch {
    /* best-effort */
  }
}
