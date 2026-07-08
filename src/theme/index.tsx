/**
 * NarraTalk design tokens — 4 themes adopted from design_handoff_rn_ios/theme.ts.
 * Blush (the handoff's "girly") is the default. Theme persists via AsyncStorage.
 * Male gender in onboarding defaults to Business; female/unset defaults to Blush.
 *
 * Backward compatibility: every key existing screens already read stays present
 * (primary, ink, bg, surface, blush, grape, coral, fg2, fg3, border,
 * fontDisplay, fontBody). `primary` is an alias of the brand color `grape`.
 * The full handoff token set is layered alongside for later screen passes.
 * spacing / radii / typography / shadows / motion / safeArea / fonts are
 * re-exported from here so screens can import them from one place.
 */
import React, { createContext, useContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeName = 'blush' | 'business' | 'elegant' | 'comic';

/** Full handoff palette carried by every theme (no font fields). */
export interface ThemePalette {
  // Ink / text
  ink: string;
  inkDeep: string;
  inkSoft: string;
  // Backgrounds
  bg: string;
  bgAlt: string;
  surface: string;
  surfaceSunken: string;
  chatBg: string;
  // Text hierarchy
  fg1: string;
  fg2: string;
  fg3: string;
  fg4: string;
  // Borders
  border: string;
  borderStrong: string;
  // Brand primary
  grape: string;
  grapeDeep: string;
  grapeSoft: string;
  // Outgoing bubble
  sun: string;
  sunSoft: string;
  sunDeep: string;
  onSun: string;
  // Status
  mint: string;
  mintSoft: string;
  coral: string;
  coralSoft: string;
  // Accent palette
  blush: string;
  lilac: string;
  peach: string;
  plum: string;
  // Backward-compatible alias of the brand color.
  primary: string;
}

export interface Theme extends ThemePalette {
  name: ThemeName;
  /** Display font family name (loaded via @expo-google-fonts/fredoka). */
  fontDisplay: string;
  /** Body font family name (loaded via @expo-google-fonts/manrope). */
  fontBody: string;
}

const STORAGE_KEY = 'narratalk:theme';

// ── Blush (the handoff's "girly", default) ── blush, warm, flat-anime ──
const blush: ThemePalette = {
  ink:           '#4A3A55',
  inkDeep:       '#372B42',
  inkSoft:       '#6A5876',
  bg:            '#FFF7F5',
  bgAlt:         '#FCEEEC',
  surface:       '#FFFFFF',
  surfaceSunken: '#FBEFEF',
  chatBg:        '#F8EEF1',
  fg1:           '#4A3A55',
  fg2:           '#7C6D80',
  fg3:           '#AA9CAD',
  fg4:           '#CFC3D0',
  border:        '#F1E5E5',
  borderStrong:  '#E5D4D5',
  grape:         '#C98BB0',
  grapeDeep:     '#A85F82',
  grapeSoft:     '#F6E7EF',
  sun:           '#EFA9B8',
  sunSoft:       '#FCE7EC',
  sunDeep:       '#C77B95',
  onSun:         '#4A3A55',
  mint:          '#AFD8C4',
  mintSoft:      '#E7F3ED',
  coral:         '#EFA59B',
  coralSoft:     '#FBE7E3',
  blush:         '#EFA9B8',
  lilac:         '#C9A0DE',
  peach:         '#F3C29E',
  plum:          '#2E2740',
  primary:       '#C98BB0',
};

// ── Business ── navy, corporate, squared ──
const business: ThemePalette = {
  ink:           '#1B2A4A',
  inkDeep:       '#0F1B33',
  inkSoft:       '#3A4D75',
  bg:            '#F5F7FB',
  bgAlt:         '#EBEFF6',
  surface:       '#FFFFFF',
  surfaceSunken: '#EEF2F8',
  chatBg:        '#EFF3F9',
  fg1:           '#1B2A4A',
  fg2:           '#51607A',
  fg3:           '#8A96AC',
  fg4:           '#BAC3D4',
  border:        '#E2E7F0',
  borderStrong:  '#CAD2E0',
  grape:         '#6E92CC',
  grapeDeep:     '#4E72AC',
  grapeSoft:     '#E5ECFB',
  sun:           '#A9CAEF',
  sunSoft:       '#E5ECFB',
  sunDeep:       '#7B9EC7',
  onSun:         '#1B2A4A',
  mint:          '#2E9E7B',
  mintSoft:      '#DEF1EA',
  coral:         '#D8604E',
  coralSoft:     '#F7E1DC',
  blush:         '#A9CAEF',
  lilac:         '#8FB0E8',
  peach:         '#2E9E7B',
  plum:          '#13213D',
  primary:       '#6E92CC',
};

// ── Elegant ── warm off-white, taupe, teal accent ──
const elegant: ThemePalette = {
  ink:           '#2B2B2E',
  inkDeep:       '#1A1A1C',
  inkSoft:       '#55555A',
  bg:            '#FBFAF7',
  bgAlt:         '#F3F1EB',
  surface:       '#FFFFFF',
  surfaceSunken: '#F5F3EE',
  chatBg:        '#F8F6F2',
  fg1:           '#2B2B2E',
  fg2:           '#6B6B70',
  fg3:           '#9C9CA2',
  fg4:           '#C7C6C2',
  border:        '#ECE9E2',
  borderStrong:  '#DAD6CC',
  grape:         '#4F8385',
  grapeDeep:     '#3C6668',
  grapeSoft:     '#E6EFEE',
  sun:           '#ECE7DD',
  sunSoft:       '#F3EFE8',
  sunDeep:       '#8E8071',
  onSun:         '#2B2B2E',
  mint:          '#5A8A8C',
  mintSoft:      '#E6EFEE',
  coral:         '#B5705E',
  coralSoft:     '#F2E4DE',
  blush:         '#4F8385',
  lilac:         '#A9B7A0',
  peach:         '#D8C7A8',
  plum:          '#23231F',
  primary:       '#4F8385',
};

// ── Comic ── manga ink, halftone, hard offsets ──
const comic: ThemePalette = {
  ink:           '#15110F',
  inkDeep:       '#000000',
  inkSoft:       '#333333',
  bg:            '#FFF8E6',
  bgAlt:         '#FFEFC4',
  surface:       '#FFFFFF',
  surfaceSunken: '#FFF3D2',
  chatBg:        '#FFFDF3',
  fg1:           '#15110F',
  fg2:           '#3A352F',
  fg3:           '#6E6A63',
  fg4:           '#A09A90',
  border:        '#15110F',
  borderStrong:  '#15110F',
  grape:         '#FF3D7F',
  grapeDeep:     '#15110F',
  grapeSoft:     '#FFE0EC',
  sun:           '#FFD43B',
  sunSoft:       '#FFF2C2',
  sunDeep:       '#15110F',
  onSun:         '#15110F',
  mint:          '#16C172',
  mintSoft:      '#D6F7E6',
  coral:         '#FF5A3C',
  coralSoft:     '#FFE2DB',
  blush:         '#FF3D7F',
  lilac:         '#FF8FB1',
  peach:         '#16C172',
  plum:          '#15110F',
  primary:       '#FF3D7F',
};

const palettes: Record<ThemeName, ThemePalette> = {
  blush,
  business,
  elegant,
  comic,
};

// ── Font family name strings (loaded in app/_layout.tsx via useFonts) ──
// These are the @expo-google-fonts family names. Exposed so any screen can
// pick a weight directly, e.g. fontFamily: fonts.displaySemiBold.
export const fonts = {
  display:           'Fredoka_400Regular',
  displayMedium:     'Fredoka_500Medium',
  displaySemiBold:   'Fredoka_600SemiBold',
  displayBold:       'Fredoka_700Bold',
  body:              'Manrope_400Regular',
  bodyMedium:        'Manrope_500Medium',
  bodySemiBold:      'Manrope_600SemiBold',
  bodyBold:          'Manrope_700Bold',
  bodyExtraBold:     'Manrope_800ExtraBold',
} as const;

function makeTheme(name: ThemeName): Theme {
  return {
    name,
    ...palettes[name],
    // Screens read theme.fontDisplay / theme.fontBody as fontFamily strings.
    fontDisplay: fonts.displaySemiBold, // 'Fredoka_600SemiBold'
    fontBody: fonts.body,               // 'Manrope_400Regular'
  };
}

interface ThemeCtx {
  theme: Theme;
  setTheme: (n: ThemeName) => void;
}

const Ctx = createContext<ThemeCtx>({
  theme: makeTheme('blush'),
  setTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [name, setName] = useState<ThemeName>('blush');

  // Restore persisted theme on mount.
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((v) => {
      if (v && v in palettes) setName(v as ThemeName);
    }).catch(() => {});
  }, []);

  const applyTheme = (n: ThemeName) => {
    setName(n);
    AsyncStorage.setItem(STORAGE_KEY, n).catch(() => {});
  };

  return (
    <Ctx.Provider value={{ theme: makeTheme(name), setTheme: applyTheme }}>
      {children}
    </Ctx.Provider>
  );
}

export function useTheme(): Theme { return useContext(Ctx).theme; }
export function useSetTheme() { return useContext(Ctx).setTheme; }

/** Apply the default theme based on gender. Call after onboarding saves. */
export function genderTheme(gender: string): ThemeName {
  return gender === 'male' ? 'business' : 'blush';
}

// ── Typography ──────────────────────────────────────────────
// Mirrors the handoff. Load via expo-google-fonts (see app/_layout.tsx).
export const typography = {
  display: 'Fredoka_600SemiBold',   // headings, logo, wordmark
  displayBold: 'Fredoka_700Bold',
  sans: 'Manrope_400Regular',       // body, labels, input
  sansMedium: 'Manrope_600SemiBold',
  sansBold: 'Manrope_700Bold',
  sansBlack: 'Manrope_800ExtraBold',
} as const;

// ── Spacing scale (4px base) ────────────────────────────────
export const spacing = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const;

// ── Radii ───────────────────────────────────────────────────
export const radii = {
  xs:     4,
  sm:     10,
  md:     16,
  lg:     22,
  xl:     28,
  xl2:    36,
  bubble: 24,
  pill:   999,
} as const;

// ── Shadows (warm ink-tinted, per elevation) ────────────────
// React Native: `elevation` drives Android, `shadow*` drives iOS.
// shadowColor is the brand ink #4A3A55 (= rgba(74,58,85,...)), matching the
// web's warm soft contact shadows (e.g. `.crow .av` 0 3px 7px rgba(74,58,85,.16),
// `.mobile-nav` 0 -2px 12px rgba(74,58,85,.06)). RN applies opacity separately,
// so the color stays solid ink and `shadowOpacity` carries the alpha.
const INK_SHADOW = '#4A3A55';
export const shadows = {
  xs: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  sm: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.10,
    shadowRadius: 8,
    elevation: 3,
  },
  md: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.13,
    shadowRadius: 16,
    elevation: 6,
  },
  lg: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.16,
    shadowRadius: 32,
    elevation: 12,
  },
} as const;

// ── Soft-neumorphic depth helpers (warm, low-opacity, large-radius) ──────────
// Gentle "soft contact shadow" look for the chat-list polish pass: lower opacity
// and a larger blur than the elevation `shadows` above so raised surfaces read
// as floating just slightly off a warm background. All warm ink (#4A3A55).
// `lift` = barely-there row lift; `soft` = card elevation; `softer` = the
// share-a-moment card's slightly stronger lift.
export const warmShadows = {
  lift: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 1,
  },
  soft: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 3,
  },
  softer: {
    shadowColor: INK_SHADOW,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.10,
    shadowRadius: 18,
    elevation: 5,
  },
} as const;

// A faint white inset top border for the neumorphic top-left lighting on raised
// surfaces (1px translucent white on the top edge). Apply alongside the surface
// background so the top catches the light. Subtle on purpose.
export const topHighlight = {
  borderTopWidth: 1,
  borderTopColor: 'rgba(255,255,255,0.55)',
} as const;

// ── Motion ──────────────────────────────────────────────────
export const motion = {
  fast:   120,   // button press feedback
  normal: 220,   // transitions, fades
  slow:   360,   // page/screen transitions
} as const;

// ── Safe area constants (iOS) ───────────────────────────────
// Actual values come from react-native-safe-area-context; these are minimums.
export const safeArea = {
  statusBarHeight: 52,  // Dynamic Island devices: 59pt
  homeIndicator:   26,  // PT to reserve above home indicator
} as const;
