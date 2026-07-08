/**
 * Avatar -- shared squircle avatar. Matches the web app's `Avatar` component
 * (apps/narratalk-web/src/components/Avatar.tsx) and the `.crow .av` styling.
 *
 * Squircle (rounded-rect, LINE/Kakao style), NOT a circle. Web sizes:
 *   sm = w-9  (36px) rounded-xl,  md = w-10 (40px) rounded-xl,
 *   lg = w-12 (48px) rounded-2xl, xl = w-16 (64px) rounded-2xl.
 * Radius is ~ size * 0.3 ("rounded-xl" feel). 2.5px white border + a soft
 * warm contact shadow (shadows.sm, ink #4A3A55), matching `.crow .av` (2.5px
 * #fff border, 0 3px 7px rgba(74,58,85,.16)). A soft top-left white highlight
 * blob (the web `.crow .av::before`: left 20% / top 13%, 32% wide, 22% tall,
 * rgba(255,255,255,.5)) gives the 3D soft-light look. Renders a remote image
 * when `uri` is given, otherwise a solid color tile with brand-color initials.
 * Default size md (40), matching the web chat rows. Optional mint online dot.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
// expo-image (build 20): decodes at the rendered size + caches to disk. Full-resolution profile
// photos were being decoded into 36-40pt circles by RN core Image (a 12MP photo is ~48MB RGBA),
// in every chat row. Avatars are the hottest image surface in the app.
import { Image } from 'expo-image';
import { useTheme, fonts, shadows } from '../theme';
import { mediaUrl } from '../lib/api';

interface AvatarProps {
  /** Background color when there is no image. */
  color: string;
  /** Initial(s) to show when there is no image. */
  initial: string;
  /** Optional remote avatar image. Falls back to color + initial on absence. */
  uri?: string;
  /** Box size in px. Web: sm 36 / md 40 / lg 48 / xl 64. Default md (40). */
  size?: number;
  /** Corner radius. Defaults to a squircle ~ size * 0.3 (rounded-xl feel). */
  radius?: number;
  online?: boolean;
}

// Memoized: Avatar takes only primitive props, so the shallow compare is exact, and it renders in
// every chat row, every message group, and headers. This skips re-renders when its props are unchanged.
export const Avatar = React.memo(function Avatar({ color, initial, uri, size = 40, radius, online }: AvatarProps) {
  const theme = useTheme();
  // Absolutize the avatar URL so root-relative backend paths (e.g. /v1/uploads/file/<key>)
  // load on native; local/data/absolute URIs pass through unchanged.
  const src = mediaUrl(uri);
  // Circular avatars, matching the current Android app (Tan's reference
  // screenshot, 2026-06-08). Callers may override radius for a squircle.
  const r = radius ?? Math.round(size / 2);
  return (
    <View style={{ width: size, height: size, position: 'relative' }}>
      <View
        style={[
          {
            width: size,
            height: size,
            borderRadius: r,
            backgroundColor: color,
            borderWidth: 2.5,
            borderColor: '#fff',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          },
          shadows.sm,
        ]}
      >
        {src ? (
          <Image
            source={{ uri: src }}
            style={{ width: size, height: size }}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={0}
          />
        ) : (
          <Text
            style={{
              fontFamily: fonts.displaySemiBold,
              fontSize: size * 0.38,
              color: '#fff',
            }}
            numberOfLines={1}
          >
            {initial}
          </Text>
        )}
        {/* Soft top-left highlight (web `.crow .av::before`): a faint white
            ellipse offset to the upper-left for the neumorphic top-left light.
            Sits above the image, clipped by the parent's overflow:hidden. */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: size * 0.2,
            top: size * 0.13,
            width: size * 0.32,
            height: size * 0.22,
            borderRadius: size * 0.16,
            backgroundColor: 'rgba(255,255,255,0.5)',
          }}
        />
      </View>
      {online && (
        <View
          style={[
            styles.dot,
            { backgroundColor: theme.mint, borderColor: theme.surface },
          ]}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  dot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 3,
  },
});
