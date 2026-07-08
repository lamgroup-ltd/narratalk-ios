/**
 * Inline SVG icon set (Feather/Lucide-style strokes) for the chat list.
 *
 * This app does not bundle @expo/vector-icons; every icon in the codebase is an
 * inline react-native-svg path (see app/(tabs)/_layout.tsx). These follow the
 * same convention: 24x24 viewBox, stroke-based, round caps/joins. Each takes a
 * uniform { size, color } so callers can drop them in like an icon font.
 *
 * `fill` variants (AddIcon glyph, CloseCircleIcon) use solid fills where the
 * design calls for a filled glyph.
 */

import React from 'react';
import Svg, { Path, Circle, Line, G } from 'react-native-svg';

interface IconProps {
  size?: number;
  color: string;
  strokeWidth?: number;
}

function Base({ size = 20, children }: { size?: number; children: React.ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {children}
    </Svg>
  );
}

/** Translation globe (preview row). */
export function GlobeIcon({ size = 13, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Circle cx={12} cy={12} r={9.5} stroke={color} strokeWidth={strokeWidth} />
      <Line x1={2.5} y1={12} x2={21.5} y2={12} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <Path
        d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5Z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Base>
  );
}

/** Search (magnifier). */
export function SearchIcon({ size = 20, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Circle cx={11} cy={11} r={7} stroke={color} strokeWidth={strokeWidth} />
      <Path d="m21 21-3.5-3.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </Base>
  );
}

/** Compose / new chat (pencil + square). */
export function ComposeIcon({ size = 20, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Path
        d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5Z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Base>
  );
}

/** Horizontal ellipsis (overflow). */
export function MoreIcon({ size = 20, color }: IconProps) {
  return (
    <Base size={size}>
      <Circle cx={5} cy={12} r={1.8} fill={color} />
      <Circle cx={12} cy={12} r={1.8} fill={color} />
      <Circle cx={19} cy={12} r={1.8} fill={color} />
    </Base>
  );
}

/** Plus glyph (story add badge / add ring). */
export function AddIcon({ size = 18, color, strokeWidth = 2.4 }: IconProps) {
  return (
    <Base size={size}>
      <Line x1={12} y1={5} x2={12} y2={19} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <Line x1={5} y1={12} x2={19} y2={12} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    </Base>
  );
}

/** Filled close circle (clear search). */
export function CloseCircleIcon({ size = 16, color }: IconProps) {
  return (
    <Base size={size}>
      <Circle cx={12} cy={12} r={10} fill={color} />
      <Path d="m9 9 6 6M15 9l-6 6" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
    </Base>
  );
}

/** Sparkles (Moments). */
export function SparklesIcon({ size = 19, color, strokeWidth = 1.7 }: IconProps) {
  return (
    <Base size={size}>
      <Path
        d="M12 3.5 13.6 9 19 10.5 13.6 12 12 17.5 10.4 12 5 10.5 10.4 9 12 3.5Z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <Path d="M19 16.5 19.7 19 22 19.7 19.7 20.5 19 23 18.3 20.5 16 19.7 18.3 19 19 16.5Z" fill={color} />
    </Base>
  );
}

/** Film strip (Memory Lane). */
export function FilmIcon({ size = 19, color, strokeWidth = 1.7 }: IconProps) {
  return (
    <Base size={size}>
      <Path d="M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" />
      <Line x1={8} y1={4} x2={8} y2={20} stroke={color} strokeWidth={strokeWidth} />
      <Line x1={16} y1={4} x2={16} y2={20} stroke={color} strokeWidth={strokeWidth} />
      <Line x1={3} y1={9.3} x2={8} y2={9.3} stroke={color} strokeWidth={strokeWidth} />
      <Line x1={3} y1={14.7} x2={8} y2={14.7} stroke={color} strokeWidth={strokeWidth} />
      <Line x1={16} y1={9.3} x2={21} y2={9.3} stroke={color} strokeWidth={strokeWidth} />
      <Line x1={16} y1={14.7} x2={21} y2={14.7} stroke={color} strokeWidth={strokeWidth} />
    </Base>
  );
}

/** Google "G" mark, full brand colors (used on the SSO button). */
export function GoogleGlyph({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8a12 12 0 0 1 0-24c3.1 0 5.9 1.2 8 3.1l5.7-5.7A20 20 0 1 0 24 44c11 0 20-8 20-20 0-1.3-.1-2.3-.4-3.5Z" />
      <Path fill="#FF3D00" d="m6.3 14.7 6.6 4.8A12 12 0 0 1 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7A20 20 0 0 0 6.3 14.7Z" />
      <Path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2A12 12 0 0 1 12.7 28l-6.6 5.1A20 20 0 0 0 24 44Z" />
      <Path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C39.9 38.6 44 32 44 24c0-1.3-.1-2.3-.4-3.5Z" />
    </Svg>
  );
}

/** Apple logo, solid. Color follows the button label (ink on light pill). */
export function AppleGlyph({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill={color}
        d="M16.36 12.78c.02 2.3 2.02 3.07 2.04 3.08-.02.05-.32 1.1-1.06 2.18-.64.93-1.3 1.86-2.35 1.88-1.02.02-1.36-.61-2.53-.61-1.18 0-1.55.59-2.52.63-1.01.04-1.78-1-2.43-1.93-1.32-1.92-2.33-5.42-.98-7.79.67-1.17 1.87-1.92 3.18-1.94.99-.02 1.93.67 2.53.67.6 0 1.74-.83 2.94-.71.5.02 1.9.2 2.81 1.53-.07.05-1.68.99-1.16 3.21M14.4 5.36c.53-.65.9-1.55.8-2.46-.77.03-1.71.51-2.27 1.16-.5.57-.93 1.49-.82 2.37.86.07 1.74-.43 2.29-1.07" />
    </Svg>
  );
}

/** Eye (password reveal, on). */
export function EyeIcon({ size = 20, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={12} cy={12} r={3} stroke={color} strokeWidth={strokeWidth} />
    </Base>
  );
}

/** Eye off (password reveal, hidden). */
export function EyeOffIcon({ size = 20, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Path d="M10.6 6.2A9.6 9.6 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-2.7 3.4M6.6 6.6A17 17 0 0 0 2 12s3.6 6 10 6a9.6 9.6 0 0 0 3.9-.8" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Line x1={3} y1={3} x2={21} y2={21} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    </Base>
  );
}

/** Butterfly mascot lockup (matches the chat-list header butterfly). */
export function ButterflyMark({ size = 48 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Path d="M54 47C36 22 6 25 8 53c1.7 19 28 21 48 8Z" fill="#EFA9B8" />
      <Path d="M66 47c18-25 48-22 46 6-1.7 19-28 21-48 8Z" fill="#C9A0DE" />
      <Path d="M54 67C38 67 15 73 19 95c3 15 28 13 37-8Z" fill="#F3C29E" />
      <Path d="M66 67c16 0 37 6 33 30-3 15-28 13-37-8Z" fill="#AFD8C4" />
      <Path d="M47 56c0-7.2 5.8-13 13-13s13 5.8 13 13v18c0 7.2-5.8 13-13 13s-13-5.8-13-13V56Z" fill="#2E2740" />
      <G>
        <Path d="M55 55.5a4 5.5 0 1 0 0 11 4 5.5 0 0 0 0-11Z" fill="#14101C" />
        <Path d="M65 55.5a4 5.5 0 1 0 0 11 4 5.5 0 0 0 0-11Z" fill="#14101C" />
        <Circle cx={53.3} cy={58.4} r={1.8} fill="#fff" />
        <Circle cx={63.3} cy={58.4} r={1.8} fill="#fff" />
      </G>
    </Svg>
  );
}

/** Phone handset (Calls). */
export function PhoneIcon({ size = 20, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Path
        d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Base>
  );
}

/** Person (You / profile hub). */
export function UserIcon({ size = 20, color, strokeWidth = 1.9 }: IconProps) {
  return (
    <Base size={size}>
      <Path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={12} cy={7} r={4} stroke={color} strokeWidth={strokeWidth} />
    </Base>
  );
}

/** Gear (Settings). */
export function SettingsIcon({ size = 19, color, strokeWidth = 1.7 }: IconProps) {
  return (
    <Base size={size}>
      <Circle cx={12} cy={12} r={3} stroke={color} strokeWidth={strokeWidth} />
      <Path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Base>
  );
}
