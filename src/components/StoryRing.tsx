/**
 * StoryRing -- the ring drawn around a story avatar in the stories row.
 * Matches design_handoff_rn_ios/screens/02-CHAT_LIST.md.
 *
 * Unseen stories get the conic-style gradient ring (blush -> grape -> peach ->
 * blush), faked with an SVG stroke gradient plus a strokeDasharray gap so it
 * reads as a near-full circle. Seen stories get a flat borderStrong ring.
 *
 * The ring is an absolutely-positioned overlay drawn behind the avatar by the
 * caller; it only paints the stroke, so the avatar (with its own surface
 * border + 3px padding gap) sits inside it.
 */

import React from 'react';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

interface StoryRingProps {
  seen: boolean;
  size?: number;     // outer ring diameter, default 56 (web .story .ring on mobile)
  strokeWidth?: number;
  /** Unique id for the gradient def (avoids SVG id collisions across rings). */
  gradientId: string;
}

export function StoryRing({ seen, size = 56, strokeWidth = 3, gradientId }: StoryRingProps) {
  const theme = useTheme();
  const r = (size - strokeWidth) / 2;
  const cx = size / 2;

  if (seen) {
    return (
      <Svg width={size} height={size}>
        <Circle
          cx={cx}
          cy={cx}
          r={r}
          stroke={theme.borderStrong}
          strokeWidth={strokeWidth}
          fill="none"
        />
      </Svg>
    );
  }

  const circumference = Math.PI * 2 * r;
  // Soft colored glow under the gradient ring (low-opacity blush halo). The
  // shadow follows the rendered ring stroke. iOS reads shadow*; elevation is
  // intentionally omitted so Android does not draw a hard box behind the Svg.
  const glow = {
    shadowColor: theme.blush,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
  };
  return (
    <Svg width={size} height={size} style={glow}>
      <Defs>
        <LinearGradient id={gradientId} x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor={theme.blush} />
          <Stop offset="40%" stopColor={theme.grape} />
          <Stop offset="75%" stopColor={theme.peach} />
          <Stop offset="100%" stopColor={theme.blush} />
        </LinearGradient>
      </Defs>
      <Circle
        cx={cx}
        cy={cx}
        r={r}
        stroke={`url(#${gradientId})`}
        strokeWidth={strokeWidth}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${circumference * 0.85} ${circumference * 0.15}`}
      />
    </Svg>
  );
}
