/**
 * The languages NarraTalk can translate into. DeepSeek (via NarraLanguage) is an LLM, so it
 * handles effectively any human language; this is the picker list, grouped by region for a
 * navigable dropdown. Codes are BCP-47 and match LANGUAGE_NAMES in the NarraLanguage prompt
 * (apps/narralanguage-api/src/lib/deepseek-translator.ts). Keep the two in sync when adding.
 *
 * `native` is the language's own name; the picker shows "English (Native)". languageLabel()
 * returns the short English name for the "translated from X" affordance.
 */

export interface Lang {
  code: string;
  name: string; // English name
  native?: string; // endonym (own script), shown in the picker
  group: string;
}

const LANGS: Lang[] = [
  // Most common first
  { code: 'en', name: 'English', group: 'Common' },
  { code: 'es', name: 'Spanish', native: 'Español', group: 'Common' },
  { code: 'zh-Hans', name: 'Chinese, Simplified', native: '简体中文', group: 'Common' },
  { code: 'zh-Hant', name: 'Chinese, Traditional', native: '繁體中文', group: 'Common' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt', group: 'Common' },
  { code: 'fr', name: 'French', native: 'Français', group: 'Common' },
  { code: 'tl', name: 'Filipino', native: 'Tagalog', group: 'Common' },

  // East Asian
  { code: 'yue', name: 'Cantonese', native: '粵語', group: 'East Asian' },
  { code: 'ja', name: 'Japanese', native: '日本語', group: 'East Asian' },
  { code: 'ko', name: 'Korean', native: '한국어', group: 'East Asian' },
  { code: 'mn', name: 'Mongolian', native: 'Монгол', group: 'East Asian' },

  // Southeast Asian
  { code: 'th', name: 'Thai', native: 'ไทย', group: 'Southeast Asian' },
  { code: 'km', name: 'Khmer', native: 'ខ្មែរ', group: 'Southeast Asian' },
  { code: 'lo', name: 'Lao', native: 'ລາວ', group: 'Southeast Asian' },
  { code: 'my', name: 'Burmese', native: 'မြန်မာ', group: 'Southeast Asian' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia', group: 'Southeast Asian' },
  { code: 'ms', name: 'Malay', native: 'Bahasa Melayu', group: 'Southeast Asian' },
  { code: 'ceb', name: 'Cebuano', group: 'Southeast Asian' },
  { code: 'jv', name: 'Javanese', group: 'Southeast Asian' },

  // South Asian (India and neighbours)
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', group: 'South Asian' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা', group: 'South Asian' },
  { code: 'ur', name: 'Urdu', native: 'اردو', group: 'South Asian' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', group: 'South Asian' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు', group: 'South Asian' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்', group: 'South Asian' },
  { code: 'mr', name: 'Marathi', native: 'मराठी', group: 'South Asian' },
  { code: 'gu', name: 'Gujarati', native: 'ગુજરાતી', group: 'South Asian' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ', group: 'South Asian' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം', group: 'South Asian' },
  { code: 'or', name: 'Odia', native: 'ଓଡ଼ିଆ', group: 'South Asian' },
  { code: 'as', name: 'Assamese', native: 'অসমীয়া', group: 'South Asian' },
  { code: 'ne', name: 'Nepali', native: 'नेपाली', group: 'South Asian' },
  { code: 'si', name: 'Sinhala', native: 'සිංහල', group: 'South Asian' },
  { code: 'sd', name: 'Sindhi', group: 'South Asian' },

  // Middle East and West Asia
  { code: 'ar', name: 'Arabic', native: 'العربية', group: 'Middle East and West Asia' },
  { code: 'he', name: 'Hebrew', native: 'עברית', group: 'Middle East and West Asia' },
  { code: 'fa', name: 'Persian', native: 'فارسی', group: 'Middle East and West Asia' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe', group: 'Middle East and West Asia' },
  { code: 'ku', name: 'Kurdish', group: 'Middle East and West Asia' },
  { code: 'ps', name: 'Pashto', native: 'پښتو', group: 'Middle East and West Asia' },
  { code: 'az', name: 'Azerbaijani', native: 'Azərbaycan', group: 'Middle East and West Asia' },
  { code: 'hy', name: 'Armenian', native: 'Հայերեն', group: 'Middle East and West Asia' },
  { code: 'ka', name: 'Georgian', native: 'ქართული', group: 'Middle East and West Asia' },

  // Central Asia
  { code: 'kk', name: 'Kazakh', native: 'Қазақ', group: 'Central Asia' },
  { code: 'uz', name: 'Uzbek', native: 'Oʻzbek', group: 'Central Asia' },
  { code: 'ky', name: 'Kyrgyz', native: 'Кыргызча', group: 'Central Asia' },
  { code: 'tg', name: 'Tajik', native: 'Тоҷикӣ', group: 'Central Asia' },
  { code: 'tk', name: 'Turkmen', group: 'Central Asia' },

  // European
  { code: 'de', name: 'German', native: 'Deutsch', group: 'European' },
  { code: 'it', name: 'Italian', native: 'Italiano', group: 'European' },
  { code: 'pt', name: 'Portuguese', native: 'Português', group: 'European' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands', group: 'European' },
  { code: 'pl', name: 'Polish', native: 'Polski', group: 'European' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська', group: 'European' },
  { code: 'ru', name: 'Russian', native: 'Русский', group: 'European' },
  { code: 'cs', name: 'Czech', native: 'Čeština', group: 'European' },
  { code: 'sk', name: 'Slovak', native: 'Slovenčina', group: 'European' },
  { code: 'ro', name: 'Romanian', native: 'Română', group: 'European' },
  { code: 'hu', name: 'Hungarian', native: 'Magyar', group: 'European' },
  { code: 'el', name: 'Greek', native: 'Ελληνικά', group: 'European' },
  { code: 'bg', name: 'Bulgarian', native: 'Български', group: 'European' },
  { code: 'sr', name: 'Serbian', native: 'Српски', group: 'European' },
  { code: 'hr', name: 'Croatian', native: 'Hrvatski', group: 'European' },
  { code: 'bs', name: 'Bosnian', group: 'European' },
  { code: 'sl', name: 'Slovenian', native: 'Slovenščina', group: 'European' },
  { code: 'mk', name: 'Macedonian', native: 'Македонски', group: 'European' },
  { code: 'sq', name: 'Albanian', native: 'Shqip', group: 'European' },
  { code: 'be', name: 'Belarusian', native: 'Беларуская', group: 'European' },
  { code: 'sv', name: 'Swedish', native: 'Svenska', group: 'European' },
  { code: 'da', name: 'Danish', native: 'Dansk', group: 'European' },
  { code: 'no', name: 'Norwegian', native: 'Norsk', group: 'European' },
  { code: 'fi', name: 'Finnish', native: 'Suomi', group: 'European' },
  { code: 'is', name: 'Icelandic', native: 'Íslenska', group: 'European' },
  { code: 'et', name: 'Estonian', native: 'Eesti', group: 'European' },
  { code: 'lv', name: 'Latvian', native: 'Latviešu', group: 'European' },
  { code: 'lt', name: 'Lithuanian', native: 'Lietuvių', group: 'European' },
  { code: 'ca', name: 'Catalan', native: 'Català', group: 'European' },
  { code: 'gl', name: 'Galician', group: 'European' },
  { code: 'eu', name: 'Basque', native: 'Euskara', group: 'European' },
  { code: 'ga', name: 'Irish', native: 'Gaeilge', group: 'European' },
  { code: 'cy', name: 'Welsh', native: 'Cymraeg', group: 'European' },
  { code: 'mt', name: 'Maltese', group: 'European' },

  // African
  { code: 'sw', name: 'Swahili', native: 'Kiswahili', group: 'African' },
  { code: 'am', name: 'Amharic', native: 'አማርኛ', group: 'African' },
  { code: 'ha', name: 'Hausa', group: 'African' },
  { code: 'yo', name: 'Yoruba', group: 'African' },
  { code: 'ig', name: 'Igbo', group: 'African' },
  { code: 'zu', name: 'Zulu', native: 'isiZulu', group: 'African' },
  { code: 'xh', name: 'Xhosa', group: 'African' },
  { code: 'af', name: 'Afrikaans', group: 'African' },
  { code: 'so', name: 'Somali', native: 'Soomaali', group: 'African' },
  { code: 'mg', name: 'Malagasy', group: 'African' },

  // Other
  { code: 'ht', name: 'Haitian Creole', group: 'Other' },
];

export interface LanguageOption {
  code: string;
  label: string;
}

function optionLabel(l: Lang): string {
  return l.native ? `${l.name} (${l.native})` : l.name;
}

/** Region-grouped options for an <optgroup> picker. */
export const LANGUAGE_GROUPS: Array<{ group: string; options: LanguageOption[] }> = (() => {
  const order: string[] = [];
  const byGroup = new Map<string, LanguageOption[]>();
  for (const l of LANGS) {
    if (!byGroup.has(l.group)) {
      byGroup.set(l.group, []);
      order.push(l.group);
    }
    byGroup.get(l.group)!.push({ code: l.code, label: optionLabel(l) });
  }
  return order.map((group) => ({ group, options: byGroup.get(group)! }));
})();

/** Flat list (no group), e.g. for lookups. */
export const LANGUAGES: LanguageOption[] = LANGS.map((l) => ({ code: l.code, label: optionLabel(l) }));

const NAME_BY_CODE = new Map<string, string>(LANGS.map((l) => [l.code, l.name]));

/** Short English name for a code (the "translated from X" affordance). */
export function languageLabel(code: string | undefined): string {
  if (!code) return 'another language';
  return NAME_BY_CODE.get(code) ?? code.toUpperCase();
}
