/**
 * Auth visual kit — shared building blocks for the sign-in / sign-up screens.
 *
 * Reskinned to design_handoff_rn_ios/screens/01-AUTH.md. These are presentation
 * components only: they hold no auth state and emit plain callbacks, so the
 * NarraID flow in app/sign-in.tsx and app/sign-up.tsx stays untouched.
 *
 *   AuthShell    butterfly mascot + "NarraTalk" Fredoka wordmark lockup
 *   AuthTabs     segmented Sign in / Create pill
 *   ThemeDots    4-dot theme switcher (top-right)
 *   OAuthButton  Google / Apple pill with brand glyph
 *   AuthField    large rounded input (52pt), focus ring, optional reveal toggle
 *   PrimaryButton chunky grape button, grape-tinted offset shadow, press collapse
 *   CodeInput    big centered 6-digit one-time-code field
 *
 * Comic theme gets the hard ink borders / offset shadows called out in the spec.
 */
import React, { useState } from 'react';
import {
  View, Text, TextInput, StyleSheet, Pressable, ActivityIndicator,
  type TextInputProps, type ViewStyle, type TextStyle,
} from 'react-native';
import { useTheme, fonts, type ThemeName, type Theme } from '../theme';
import {
  ButterflyMark, GoogleGlyph, AppleGlyph, EyeIcon, EyeOffIcon,
} from './icons';
import { t } from '../lib/i18n';

// Active-theme accent dots (top-right switcher). Matches the spec palette.
const THEME_DOT: Record<ThemeName, string> = {
  blush:    '#C98BB0',
  business: '#6E92CC',
  elegant:  '#4F8385',
  comic:    '#FF3D7F',
};

const THEME_KEYS: ThemeName[] = ['blush', 'business', 'elegant', 'comic'];

// Comic theme: hard ink border + solid offset shadow on form surfaces.
// Only border/shadow keys, so it slots into both View and TextInput styles.
type EdgeStyle = Pick<
  ViewStyle & TextStyle,
  'borderColor' | 'borderWidth' | 'shadowColor' | 'shadowOffset' | 'shadowOpacity' | 'shadowRadius' | 'elevation'
>;

function comicSurface(thm: Theme): EdgeStyle | null {
  if (thm.name !== 'comic') return null;
  return {
    borderColor: '#15110F',
    borderWidth: 2.5,
    shadowColor: '#15110F',
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 0,
  };
}

// ── Logo lockup ─────────────────────────────────────────────
// Matches the web .form-logo: butterfly + "Narra" in ink and "Talk" in sun-deep,
// Fredoka 600 at 22px, centered above the form.
export function AuthShell() {
  const thm = useTheme();
  return (
    <View style={shell.row}>
      <ButterflyMark size={34} />
      <Text style={[shell.word, { color: thm.ink }]}>
        Narra<Text style={{ color: thm.sunDeep }}>Talk</Text>
      </Text>
    </View>
  );
}

const shell = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 26 },
  word: { fontFamily: fonts.displaySemiBold, fontSize: 22, letterSpacing: -0.3 },
});

// ── Segmented Sign in / Create tabs ─────────────────────────
export function AuthTabs({
  active,
  onSignIn,
  onCreate,
}: {
  active: 'signin' | 'signup';
  onSignIn: () => void;
  onCreate: () => void;
}) {
  const thm = useTheme();
  return (
    <View style={[tabs.bar, { backgroundColor: thm.surfaceSunken }]}>
      <Tab label={t('Sign in')} isActive={active === 'signin'} onPress={onSignIn} thm={thm} />
      <Tab label={t('Create account')} isActive={active === 'signup'} onPress={onCreate} thm={thm} />
    </View>
  );
}

function Tab({ label, isActive, onPress, thm }: { label: string; isActive: boolean; onPress: () => void; thm: Theme }) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        tabs.tab,
        isActive && [{ backgroundColor: thm.surface }, shadowSm, comicSurface(thm)],
      ]}
    >
      <Text style={[tabs.label, { color: isActive ? thm.ink : thm.fg2 }]}>{label}</Text>
    </Pressable>
  );
}

const tabs = StyleSheet.create({
  // Web mobile (.tabs @ max-width:880px): radius 999, padding 5, margin-bottom 18.
  bar: { flexDirection: 'row', height: 52, borderRadius: 999, padding: 5, marginBottom: 18 },
  tab: { flex: 1, height: 42, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.bodyBold, fontSize: 15 },
});

// ── Theme switcher dots ─────────────────────────────────────
export function ThemeDots({
  active,
  onPick,
  topInset,
}: {
  active: ThemeName;
  onPick: (k: ThemeName) => void;
  topInset: number;
}) {
  const thm = useTheme();
  return (
    <View style={[dots.wrap, { top: topInset + 12, right: 16 }]} pointerEvents="box-none">
      {THEME_KEYS.map((key) => {
        const isActive = active === key;
        return (
          <Pressable key={key} onPress={() => onPick(key)} hitSlop={6} accessibilityLabel={key}>
            {/* Active ring: bg-colored gap + ink outline via a wrapper view. */}
            <View style={[dots.ring, isActive && { borderColor: thm.ink, backgroundColor: thm.bg }]}>
              <View style={[dots.dot, { backgroundColor: THEME_DOT[key] }]} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const dots = StyleSheet.create({
  wrap: { position: 'absolute', flexDirection: 'row', gap: 8, zIndex: 10 },
  ring: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 22, height: 22, borderRadius: 11 },
});

// ── OAuth pill button ───────────────────────────────────────
export function OAuthButton({
  provider,
  onPress,
  disabled,
}: {
  provider: 'google' | 'apple';
  onPress: () => void;
  disabled?: boolean;
}) {
  const thm = useTheme();
  const label = provider === 'google' ? t('Continue with Google') : t('Continue with Apple');
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        oauth.btn,
        // Secondary pills tuned to the web auth field family: surface fill, 2px
        // --border, radius 14 (the .ob-input look), so they sit cleanly with the
        // inputs below the chunky grape primary.
        { backgroundColor: thm.surface, borderColor: thm.border },
        comicSurface(thm),
        pressed && oauth.pressed,
        disabled && { opacity: 0.55 },
      ]}
    >
      {provider === 'google' ? <GoogleGlyph size={20} /> : <AppleGlyph size={20} color={thm.ink} />}
      <Text style={[oauth.label, { color: thm.ink }]}>{label}</Text>
    </Pressable>
  );
}

const oauth = StyleSheet.create({
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    height: 54, borderRadius: 14, borderWidth: 2, gap: 10,
  },
  label: { fontFamily: fonts.bodyBold, fontSize: 15 },
  pressed: { transform: [{ translateY: 2 }] },
});

// ── Text field ──────────────────────────────────────────────
type AuthFieldProps = TextInputProps & {
  reveal?: boolean;
  onToggleReveal?: () => void;
};

export function AuthField({ reveal, onToggleReveal, style, ...rest }: AuthFieldProps) {
  const thm = useTheme();
  const [focused, setFocused] = useState(false);
  const hasToggle = typeof onToggleReveal === 'function';
  return (
    <View
      style={[
        field.wrap,
        { backgroundColor: focused ? thm.surface : thm.surfaceSunken, borderColor: focused ? thm.grape : thm.border },
        comicSurface(thm),
      ]}
    >
      <TextInput
        {...rest}
        style={[field.input, { color: thm.ink }, style]}
        placeholderTextColor={thm.fg3}
        onFocus={(e) => { setFocused(true); rest.onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); rest.onBlur?.(e); }}
      />
      {hasToggle ? (
        <Pressable onPress={onToggleReveal} hitSlop={8} style={field.toggle} accessibilityLabel={reveal ? t('Hide password') : t('Show password')}>
          {reveal ? <EyeOffIcon size={20} color={thm.fg3} /> : <EyeIcon size={20} color={thm.fg3} />}
        </Pressable>
      ) : null}
    </View>
  );
}

const field = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', height: 54, borderRadius: 14, borderWidth: 2, paddingHorizontal: 16 },
  input: { flex: 1, fontFamily: fonts.body, fontSize: 15, padding: 0 },
  toggle: { paddingLeft: 8, height: '100%', justifyContent: 'center' },
});

// ── Primary button ──────────────────────────────────────────
export function PrimaryButton({
  label,
  onPress,
  loading,
  disabled,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const thm = useTheme();
  const off = !!disabled;
  // Web .primary: box-shadow 0 4px 0 var(--grape-deep), 0 8px 16px rgba(199,123,158,0.3).
  // That is a flat 4px grape-deep "shelf" under a soft grape glow; :active collapses to
  // 0 1px 0 grape-deep. RN can only paint one shadow per view, and a 0-blur offset shadow
  // renders as a hairline, not a solid edge. So we draw the grape-deep shelf as a sibling
  // view behind the button and translate the cap up by the offset; pressing drops the cap
  // onto the shelf (4px -> 1px), reproducing the chunky press-collapse.
  const isComic = thm.name === 'comic';
  return (
    <Pressable onPress={onPress} disabled={off} style={primary.tap}>
      {({ pressed }) => {
        // Comic and disabled have no grape shelf, so the cap sits flush (no lift).
        const lift = off || isComic ? 0 : pressed ? 1 : 4; // shelf depth (web 4px, active 1px)
        return (
          <View style={primary.stack}>
            {/* grape-deep shelf (the flat bottom edge). Hidden when disabled or comic. */}
            {!off && !isComic ? (
              <View style={[primary.shelf, { backgroundColor: thm.grapeDeep }]} />
            ) : null}
            <View
              style={[
                primary.cap,
                {
                  top: -lift,
                  backgroundColor: off ? thm.fg4 : thm.grape,
                  // Soft grape glow (the second web shadow). Fades on press.
                  shadowColor: off ? 'transparent' : thm.grape,
                  shadowOffset: { width: 0, height: pressed ? 2 : 8 },
                  shadowOpacity: off ? 0 : pressed ? 0.18 : 0.3,
                  shadowRadius: pressed ? 8 : 16,
                  elevation: off ? 0 : pressed ? 2 : 6,
                },
                isComic && !off && primary.comic,
              ]}
            >
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={primary.label}>{label}</Text>}
            </View>
          </View>
        );
      }}
    </Pressable>
  );
}

const primary = StyleSheet.create({
  // Reserve room for the 4px shelf so layout below the button does not shift on press.
  tap: { height: 56 + 4 },
  stack: { height: 56 + 4 },
  shelf: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 56, borderRadius: 16 },
  cap: { position: 'absolute', left: 0, right: 0, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.bodyBold, color: '#fff', fontSize: 16 },
  comic: { borderWidth: 2.5, borderColor: '#15110F', shadowColor: '#15110F', shadowOffset: { width: 3, height: 3 }, shadowOpacity: 1, shadowRadius: 0 },
});

// ── 6-digit code field ──────────────────────────────────────
// Large centered single field (iOS surfaces the OTP autofill on this).
export function CodeInput(props: TextInputProps) {
  const thm = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...props}
      style={[
        code.input,
        { color: thm.ink, backgroundColor: focused ? thm.surface : thm.surfaceSunken, borderColor: focused ? thm.grape : thm.borderStrong },
        comicSurface(thm),
      ]}
      placeholderTextColor={thm.fg4}
      onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
      onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
    />
  );
}

const code = StyleSheet.create({
  input: {
    height: 70, borderRadius: 16, borderWidth: 2, textAlign: 'center',
    fontFamily: fonts.displaySemiBold, fontSize: 30, letterSpacing: 10,
  },
});

// Active-tab elevation. Web: box-shadow 0 2px 6px rgba(46, 39, 64, 0.1) — a soft
// warm ink-tinted lift (#2E2740 == rgba(46,39,64)), not the cooler indigo lift.
const shadowSm = {
  shadowColor: '#2E2740',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.1,
  shadowRadius: 6,
  elevation: 2,
} as const;
