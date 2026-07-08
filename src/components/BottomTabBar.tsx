/**
 * BottomTabBar -- the 4 product tabs (Chats / Find / Channels / Photowall),
 * matching the web `.mobile-nav` (apps/narratalk-web/src/design.css ~531-535).
 *
 * FLAT bar (no active pill, no blur): `surface` background, a 1px top border,
 * a subtle top shadow (0 -2px 12px rgba(74,58,85,.06)), and a safe-area bottom
 * inset so the row sits above the iOS home indicator. Each tab is icon 22 +
 * label Manrope 700/10. Active tab tints the icon and label `grape`; inactive
 * tabs render in `fg-3`. Each tab fires a light selection haptic (native only).
 *
 * Wired into expo-router's <Tabs tabBar={...} />, which passes the React
 * Navigation bottom-tab runtime shape (state / descriptors / navigation). We
 * type only the fields we read to avoid depending on internal type re-exports.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import { useTheme, fonts } from '../theme';

// ---------------------------------------------------------------------------
// Tab icons (stroke-based, 24x24, matching src/components/icons.tsx convention)
// ---------------------------------------------------------------------------

interface TabIconProps {
  color: string;
  size?: number;
}

function ChatsTabIcon({ color, size = 23 }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5Z" />
    </Svg>
  );
}

function FindTabIcon({ color, size = 23 }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Circle cx={11} cy={11} r={7} />
      <Path d="m21 21-3.5-3.5" />
    </Svg>
  );
}

function ChannelsTabIcon({ color, size = 23 }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <Circle cx={9} cy={7} r={4} />
      <Path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
    </Svg>
  );
}

function PhotowallTabIcon({ color, size = 23 }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Rect x={3} y={3} width={18} height={18} rx={2} />
      <Circle cx={9} cy={9} r={2} />
      <Path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
    </Svg>
  );
}

// Map each expo-router route name to its label + icon. The route names match
// the file names under app/(tabs)/ (chats, find, channels, photowall).
const TAB_META: Record<string, { label: string; Icon: (p: TabIconProps) => React.ReactElement }> = {
  chats:     { label: 'Chats',     Icon: ChatsTabIcon },
  find:      { label: 'Find',      Icon: FindTabIcon },
  channels:  { label: 'Channels',  Icon: ChannelsTabIcon },
  photowall: { label: 'Photowall', Icon: PhotowallTabIcon },
};

// ---------------------------------------------------------------------------
// Minimal shape of the props expo-router / React Navigation passes to `tabBar`.
// We only read what we use so we do not depend on internal type re-exports.
// ---------------------------------------------------------------------------

interface TabBarRoute {
  key: string;
  name: string;
}

interface TabBarNavigation {
  navigate: (name: string) => void;
  emit: (event: {
    type: 'tabPress';
    target: string;
    canPreventDefault: true;
  }) => { defaultPrevented: boolean };
}

interface CustomTabBarProps {
  state: { index: number; routes: TabBarRoute[] };
  navigation: TabBarNavigation;
}

export function BottomTabBar({ state, navigation }: CustomTabBarProps) {
  const th = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: th.surface,
          borderTopColor: th.border,
          paddingBottom: insets.bottom > 0 ? insets.bottom : 10,
        },
      ]}
    >
      {state.routes.map((route, idx) => {
        const meta = TAB_META[route.name];
        // Skip any non-tab route that may slip into the navigator state.
        if (!meta) return null;

        const active = state.index === idx;
        const tint = active ? th.grape : th.fg3;
        const { Icon, label } = meta;

        const onPress = () => {
          if (Platform.OS !== 'web') {
            Haptics.selectionAsync().catch(() => {});
          }
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!active && !event.defaultPrevented) {
            navigation.navigate(route.name);
          }
        };

        return (
          <Pressable
            key={route.key}
            onPress={onPress}
            style={styles.tab}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={label}
            hitSlop={6}
          >
            <Icon color={tint} size={22} />
            <Text style={[styles.label, { color: tint }]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // .mobile-nav: flat surface bar, 1px top border, subtle top shadow.
  bar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 9,
    // Soft upward shadow (0 -2px 12px rgba(74,58,85,.06)).
    shadowColor: 'rgba(74, 58, 85, 1)',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 8,
  },
  // .mobile-nav button: column, gap 3, icon over a 10/700 label.
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingBottom: 7,
  },
  label: {
    fontSize: 10,
    fontFamily: fonts.bodyBold,
    letterSpacing: 0.1,
  },
});
