// Per-conversation translation display mode. Tan, 2026-06-17: a conversation setting to choose how
// received messages render. Three options:
//   - translated: show just the translation (cleanest).
//   - both:       show the translation with the original underneath.
//   - original:   show the original message only, no translation (effectively translate-off for reading).
//
// Shared by web and mobile so the option set, labels, and storage key never drift. The render resolves
// a per-conversation value first and otherwise falls back to each platform's existing default, so this
// is additive: existing conversations keep rendering exactly as they did until the user picks per chat.

export const TRANSLATION_DISPLAY_MODES = ['translated', 'both', 'original'] as const;
export type TranslationDisplayMode = (typeof TRANSLATION_DISPLAY_MODES)[number];

// Order shown in the segmented picker, with the user-facing label and one-line hint (English source
// strings; the UI wraps these with its i18n t()).
export const TRANSLATION_DISPLAY_ORDER: ReadonlyArray<{
  mode: TranslationDisplayMode;
  label: string;
  hint: string;
}> = [
  { mode: 'translated', label: 'Translated', hint: 'Show just the translation.' },
  { mode: 'both', label: 'Both', hint: 'Show the translation with the original underneath.' },
  { mode: 'original', label: 'Original', hint: 'Show the original message only, no translation.' },
];

// Per-conversation storage key (localStorage on web, AsyncStorage on mobile).
export function translationDisplayKey(conversationId: string): string {
  return `narratalk:td:${conversationId}`;
}

export function isTranslationDisplayMode(v: unknown): v is TranslationDisplayMode {
  return v === 'translated' || v === 'both' || v === 'original';
}
