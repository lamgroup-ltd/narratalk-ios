/**
 * In-app message banner for NarraTalk mobile.
 *
 * Slides down from the top of the screen when a message arrives in a conversation
 * the user is NOT currently viewing, while the app is foregrounded. Mirrors
 * apps/narratalk-web/src/components/InAppBanner.tsx in behavior and copy.
 *
 * Trigger: the per-user realtime channel (user:<id> on Centrifugo) publishes a
 * 'message.notify' event for every new message. The InAppBannerProvider subscribes
 * to that channel once, app-wide (mounted in app/(tabs)/_layout.tsx or app/_layout.tsx),
 * and fires this banner when the event is for a conversation other than the one
 * currently on screen.
 *
 * Tap the banner -> router.push('/conversation/<id>').
 * Auto-dismisses after 4 seconds.
 */

import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme } from '../theme';

export interface BannerData {
  conversationId: string;
  senderId: string;
  senderName: string;
  preview: string;
}

interface Props {
  banner: BannerData | null;
  onTap: () => void;
  onDismiss: () => void;
}

export function InAppBanner({ banner, onTap, onDismiss }: Props) {
  const th = useTheme();
  const translateY = useRef(new Animated.Value(-120)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (banner) {
      // Slide in.
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
        tension: 70,
        friction: 10,
      }).start();
      // Auto-dismiss after 4 seconds.
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        dismiss();
      }, 4000);
    } else {
      // Slide out immediately (caller already cleared it).
      if (timerRef.current) clearTimeout(timerRef.current);
      Animated.timing(translateY, {
        toValue: -120,
        duration: 220,
        useNativeDriver: true,
      }).start();
    }
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [banner]);

  const dismiss = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    Animated.timing(translateY, {
      toValue: -120,
      duration: 220,
      useNativeDriver: true,
    }).start(() => onDismiss());
  };

  if (!banner) return null;

  return (
    <Animated.View
      style={[
        styles.container,
        {
          backgroundColor: th.surface,
          borderColor: th.border,
          shadowColor: th.ink,
          transform: [{ translateY }],
        },
      ]}
      pointerEvents="box-none"
    >
      <Pressable style={styles.row} onPress={onTap} android_ripple={{ color: th.blush + '55' }}>
        {/* Avatar placeholder -- initials from sender name */}
        <View style={[styles.avatar, { backgroundColor: th.primary }]}>
          <Text style={styles.avatarText} numberOfLines={1}>
            {(banner.senderName || '?').trim().slice(0, 2).toUpperCase()}
          </Text>
        </View>

        <View style={styles.textBlock}>
          <Text style={[styles.name, { color: th.ink }]} numberOfLines={1}>
            {banner.senderName || 'NarraTalk'}
          </Text>
          <Text style={[styles.preview, { color: th.fg2 }]} numberOfLines={1}>
            {banner.preview}
          </Text>
        </View>

        <TouchableOpacity onPress={dismiss} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} style={styles.closeBtn}>
          <Text style={[styles.closeText, { color: th.fg3 }]}>x</Text>
        </TouchableOpacity>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 999,
    marginHorizontal: 12,
    marginTop: 52, // sits below the status bar on both platforms
    borderRadius: 16,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 8,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  textBlock: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 1,
  },
  preview: {
    fontSize: 12,
    lineHeight: 16,
  },
  closeBtn: {
    flexShrink: 0,
    paddingLeft: 6,
  },
  closeText: {
    fontSize: 16,
    fontWeight: '600',
  },
});
