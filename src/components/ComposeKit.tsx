/**
 * Shared compose-screen affordances for the Story + Moment composers.
 *
 *   - PostingToast: a top-center progress card (white pill, grape -> coral gradient
 *     fill bar) shown while media uploads and the post is created. Matches the web
 *     `.fl-posting` toast (apps/narratalk-web/src/moments.css). On mobile it is driven
 *     by REAL byte progress from uploadFile's onProgress; the web can only step per
 *     file, so this is actually smoother than the web.
 *
 *   - QuickCaptionPill: the Sparkles "Quick Caption" button that overlays the caption
 *     field. Matches the web `.mc-quickcap` button. Tapping asks NarraLanguage to write
 *     a caption in the poster's learned voice from the picked photos (seamless: the
 *     result drops straight into the caption box, no confirm step).
 *
 * OTA-safe: every gradient is drawn with react-native-svg (already a dependency). No
 * expo-linear-gradient or any other native module is added.
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  type ViewStyle,
} from 'react-native';
import Svg, { Path, Defs, LinearGradient as SvgLinearGradient, Stop, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, fonts } from '../theme';

// ---------------------------------------------------------------------------
// Sparkles glyph (lucide "sparkles"), matching the web Quick Caption button.
// ---------------------------------------------------------------------------
export function SparklesIcon({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <Path d="M20 3v4" />
      <Path d="M22 5h-4" />
      <Path d="M4 17v2" />
      <Path d="M5 18H3" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// PostingToast: top-center upload/post progress card.
// pct is 0..1 (real byte fraction). label is the caller's copy ("Uploading…",
// "Almost there…", "Posting…").
// ---------------------------------------------------------------------------
export function PostingToast({ pct, label }: { pct: number; label: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // Web keeps a visible sliver at the start (min-width 8%); mirror that so the bar
  // never looks empty, and clamp to 1.
  const clamped = Math.max(0.08, Math.min(1, Number.isFinite(pct) ? pct : 0.08));
  const widthPct = `${Math.round(clamped * 100)}%`;
  return (
    <View pointerEvents="none" style={[styles.toastWrap, { top: insets.top + 14 }]}>
      <View style={[styles.toastCard, { backgroundColor: t.surface }]}>
        <Text style={[styles.toastLbl, { color: t.ink }]} numberOfLines={1}>
          {label}
        </Text>
        <View style={styles.toastTrack}>
          <Svg width="100%" height="100%">
            <Defs>
              <SvgLinearGradient id="ptfill" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={t.grape} />
                <Stop offset="1" stopColor={t.coral} />
              </SvgLinearGradient>
            </Defs>
            <Rect x="0" y="0" width={widthPct} height="100%" rx={2.5} fill="url(#ptfill)" />
          </Svg>
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// QuickCaptionPill: Sparkles "Quick Caption" button.
// Solid grape (the brand primary) with a soft lift; web uses a grape->coral
// gradient, but a solid pill avoids the iOS shadow/overflow clip and reads as the
// same affordance. `style` lets each screen position it (absolute over the caption).
// ---------------------------------------------------------------------------
export function QuickCaptionPill({
  busy,
  onPress,
  style,
  label,
}: {
  busy: boolean;
  onPress: () => void;
  style?: ViewStyle;
  label?: string;
}) {
  const t = useTheme();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={busy}
      activeOpacity={0.85}
      style={[styles.qc, { backgroundColor: t.grape, shadowColor: t.grape, opacity: busy ? 0.7 : 1 }, style]}
      accessibilityLabel="Write a caption for me"
    >
      {busy ? <ActivityIndicator color="#fff" size="small" /> : <SparklesIcon size={14} color="#fff" />}
      <Text style={styles.qcTxt}>{busy ? 'Writing…' : label ?? 'Quick Caption'}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  // .fl-posting: fixed top-center card.
  toastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 100,
    elevation: 100,
  },
  toastCard: {
    width: '76%',
    maxWidth: 300,
    borderRadius: 16,
    paddingTop: 9,
    paddingHorizontal: 14,
    paddingBottom: 11,
    gap: 6,
    // box-shadow: 0 10px 30px rgba(40,25,50,0.22)
    shadowColor: '#281932',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 18,
    elevation: 12,
  },
  toastLbl: { fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 0.1 },
  toastTrack: {
    height: 5,
    width: '100%',
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: 'rgba(120,90,120,0.16)',
  },

  // .mc-quickcap
  qc: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.38,
    shadowRadius: 10,
    elevation: 4,
  },
  qcTxt: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 12 },
});
