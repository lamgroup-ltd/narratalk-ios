/**
 * MomentsComposeCard -- the "Share a moment" entry that sits on the chats home,
 * directly under the header. Matches the web `.moments-compose` card
 * (apps/narratalk-web/src/moments.css lines 30-82) and `MomentsComposeCard`
 * markup (apps/narratalk-web/src/components/MomentsBoard.tsx ~2499-2517).
 *
 * Layout: a row with coral-soft background, radii.lg corners, the user's
 * squircle Avatar (44), a meta column ("Share a moment" Manrope 800/15 ink,
 * then a 12/fg-2 sub line), and a 40x40 grape circle camera button on the
 * right with a chunky hard shadow (0 3px 0 grape-deep). Tapping the card opens
 * the moments composer.
 */

import React from 'react';
import { Pressable, View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { useTheme, fonts, radii, warmShadows } from '../theme';
import { Avatar } from './Avatar';
import { t } from '../lib/i18n';

/** Camera glyph for the round action button (Lucide "camera", white stroke). */
function CameraGlyph({ size = 20, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M14.5 4h-5L8 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-4l-1.5-2Z" />
      <Circle cx={12} cy={13} r={3.5} />
    </Svg>
  );
}

interface MomentsComposeCardProps {
  /** Avatar fallback color (brand color from id). */
  avatarColor: string;
  /** Avatar fallback initial. */
  avatarInitial: string;
  /** Optional avatar image. */
  avatarUri?: string;
  onPress: () => void;
}

export function MomentsComposeCard({ avatarColor, avatarInitial, avatarUri, onPress }: MomentsComposeCardProps) {
  const thm = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('Share a moment')}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: thm.coralSoft, borderColor: pressed ? thm.grape : 'transparent' },
        pressed && styles.cardPressed,
      ]}
    >
      {/* Subtle inner top highlight: a faint white sliver hugging the top edge
          inside the card for the soft top-left lighting. Detail only. */}
      <View pointerEvents="none" style={styles.topHi} />
      <Avatar color={avatarColor} initial={avatarInitial} uri={avatarUri} size={44} />
      <View style={styles.meta}>
        <Text style={[styles.label, { color: thm.ink }]} numberOfLines={1}>
          {t('Share a moment')}
        </Text>
        <Text style={[styles.sub, { color: thm.fg2 }]} numberOfLines={1}>
          {t('Add a photo, short, or a few words →')}
        </Text>
      </View>
      {/* Camera circle wrapped in a soft grape glow (colored shadow) so it has
          both the chunky hard offset and a gentle halo. */}
      <View style={[styles.camGlow, { shadowColor: thm.grape }]}>
        <View style={[styles.cam, { backgroundColor: thm.grape, shadowColor: thm.grapeDeep }]}>
          <CameraGlyph size={20} color="#fff" />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 20,
    borderRadius: radii.lg, // 22
    borderWidth: 1.5,
    // Slightly stronger soft warm elevation so the card lifts off the page.
    ...warmShadows.softer,
  },
  cardPressed: { transform: [{ scale: 0.99 }] },
  // Faint white inner top highlight hugging the top edge (top-left lighting).
  topHi: {
    position: 'absolute',
    top: 1.5,
    left: 14,
    right: 14,
    height: 1,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.5)',
  },
  meta: { flex: 1, minWidth: 0 },
  label: { fontFamily: fonts.bodyExtraBold, fontSize: 15, lineHeight: 17 },
  sub: { fontFamily: fonts.body, fontSize: 12, marginTop: 2 },
  // Soft grape glow halo around the camera circle (a colored blurred shadow).
  camGlow: {
    borderRadius: 20,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
  },
  cam: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    // Chunky hard shadow: 0 3px 0 grape-deep (no blur, full opacity).
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
});
