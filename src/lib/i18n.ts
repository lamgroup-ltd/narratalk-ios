/**
 * App UI language (i18n) for NarraTalk mobile.
 * Mirrors the web lib/i18n.ts but uses AsyncStorage instead of localStorage.
 * Translates app chrome (buttons, labels). Chat messages auto-translate separately.
 *
 * Usage: wrap user-facing strings in t('Save'). Falls back to English if no dict entry.
 *
 * Static import (not dynamic): the whole bundle ships in the app on RN, so
 * code-splitting has no benefit and Metro's async-chunk handling can break builds.
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
// Shared dictionary: one source of truth across web and mobile (monorepo package).
import { DICTS } from '@narratalk/i18n';

export interface LocaleOption {
  code: string;
  label: string;
}

export const LOCALES: LocaleOption[] = [
  { code: 'en', label: 'English' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'zh', label: '中文' },
  { code: 'ko', label: '한국어' },
  { code: 'ja', label: '日本語' },
  { code: 'es', label: 'Español' },
  { code: 'tl', label: 'Tagalog' },
  { code: 'fr', label: 'Français' },
];

const STORAGE_KEY = 'narratalk:lang';

let locale = 'en';
// Initial load is async on mobile; we seed from memory and update once storage resolves.
AsyncStorage.getItem(STORAGE_KEY).then((v) => {
  if (v && v !== locale) {
    locale = v;
    for (const l of listeners) l();
  }
}).catch(() => {});

const listeners = new Set<() => void>();

/**
 * Map a chat language code (BCP-47 from LANGUAGES) to the nearest UI locale.
 * zh-Hans, zh-Hant, yue -> zh. Others: base language before first '-'.
 */
export function chatLangToLocale(code: string): string {
  if (code.startsWith('zh') || code === 'yue') return 'zh';
  const base = code.split('-')[0];
  const supported = LOCALES.map((l) => l.code);
  return supported.includes(base ?? '') ? (base ?? 'en') : 'en';
}

export function getLocale(): string { return locale; }

export function setLocale(code: string): void {
  locale = code;
  AsyncStorage.setItem(STORAGE_KEY, code).catch(() => {});
  for (const l of listeners) l();
}

/** Translate an English UI string to the active locale, falling back to the source text. */
export function t(text: string): string {
  if (locale === 'en') return text;
  const dict = (DICTS as Record<string, Record<string, string>>)[locale];
  return dict?.[text] ?? text;
}

/** React hook: re-renders when the locale changes. */
export function useLocale(): string {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => locale,
    () => 'en',
  );
}
