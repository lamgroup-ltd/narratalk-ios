/**
 * Local message search text helpers (E2EE Directive P0.3, local recall index).
 *
 * Shared by web and mobile so local search behaves identically everywhere. Vietnamese
 * is the launch language, so matching must be DIACRITIC-INSENSITIVE: users type quick
 * unaccented queries ("chuc mung") and expect accented text ("Chúc mừng") to match,
 * the same forgiveness telex gives them when composing. NFD strips combining marks;
 * the đ/Đ pair is a distinct letter (not a combining mark) and folds explicitly.
 *
 * Pure functions, no platform APIs: safe for the vendored mobile mirror.
 */

export function foldDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/** Lowercased, diacritic-folded, whitespace-collapsed form used for matching. */
export function normalizeForSearch(text: string): string {
  return foldDiacritics(text.toLowerCase()).replace(/\s+/g, ' ').trim();
}

/** True when the message text matches the query, diacritic- and case-insensitive. */
export function matchesSearchQuery(body: string, query: string): boolean {
  const q = normalizeForSearch(query);
  if (!q) return false;
  return normalizeForSearch(body).includes(q);
}
