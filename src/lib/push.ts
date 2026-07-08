/**
 * Push notification client for NarraTalk mobile.
 *
 * Uses native device tokens (not Expo push tokens) because the server posts directly
 * to APNs ( /3/device/<token> ) and FCM v1. See narratalk-api/src/lib/push.ts.
 *
 * Call registerForPush(getToken) once after the user is signed in. It is best-effort:
 * a denied permission or any network error is swallowed silently so it never blocks the UI.
 *
 * On Android a "messages" channel is created to match the channel_id the server sends
 * in the FCM android.notification block. iOS needs no channel.
 *
 * Tap handling: the server spreads the data map at the top level of the APNs payload, so
 * tapping a notification gives notification.request.content.data = { conversationId, messageId,
 * senderId, kind }. We navigate to /conversation/<conversationId>.
 */

import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { api } from './api';

// A chat message that arrives while the app is FOREGROUNDED is already shown by the live realtime
// in-app banner (app/(tabs)/_layout.tsx), which is itself suppressed when you are viewing that
// conversation. Stacking an OS banner on top is redundant and jarring while you are using the app
// (Tan, 2026-06-15: a notification should not pop while I am in a conversation talking to someone).
// This handler runs ONLY for notifications received in the foreground, so suppressing here never
// affects backgrounded pushes (the OS presents those itself). Mirrors the web (lib/webpush.ts),
// which raises the in-app banner instead of an OS notification when the tab is visible.
// Non-conversation notifications (no conversationId) still show.
const SUPPRESS_IN_FOREGROUND = {
  shouldShowAlert: false,
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};
const SHOW_IN_FOREGROUND = {
  shouldShowAlert: true,
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data as { conversationId?: unknown } | undefined;
    const isConversationMessage =
      typeof data?.conversationId === 'string' && data.conversationId.length > 0;
    return isConversationMessage ? SUPPRESS_IN_FOREGROUND : SHOW_IN_FOREGROUND;
  },
});

/** Create the Android notification channel the server targets. No-op on iOS. */
async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('messages', {
    name: 'Messages',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#C98BB0',
  });
}

/**
 * Register this device's native push token with the NarraTalk server.
 *
 * Steps:
 * 1. Ensure the Android channel exists (no-op on iOS).
 * 2. Request permission; bail silently if denied.
 * 3. Get the native device token (not the Expo push token).
 * 4. POST to /v1/push/register with the raw token + platform.
 *
 * Returns the token string on success, null on any error or denial.
 */
export async function registerForPush(getBearer: () => Promise<string>): Promise<string | null> {
  try {
    await ensureAndroidChannel();

    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== 'granted') return null;

    // getDevicePushTokenAsync returns { type: 'ios' | 'android', data: '<raw token>' }, the raw
    // token the server posts to APNs / FCM. On iOS it can throw or return empty in the moment right
    // after a fresh permission grant (the OS has not finished registering with APNs yet), which is a
    // common reason the token never reaches the server. Retry a few times with a growing delay.
    let token: string | null = null;
    for (let attempt = 0; attempt < 4 && !token; attempt += 1) {
      try {
        const res = await Notifications.getDevicePushTokenAsync();
        if (res?.data) token = String(res.data);
      } catch {
        /* not registered with APNs yet; retry below */
      }
      if (!token && attempt < 3) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
    if (!token) return null;

    const bearer = await getBearer();
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    await api.registerPush(bearer, token, platform);

    return token;
  } catch {
    return null;
  }
}

export interface PushDiagnosis {
  permission: string;
  tokenPreview: string | null;
  registered: boolean;
  error: string | null;
}

/**
 * On-demand push diagnostic for the settings "Test notifications" button. Unlike registerForPush
 * (which swallows everything silently), this reports WHICH step failed: permission, the native token
 * fetch, or the POST. It forces a fresh registration on tap, so it does not depend on a cold-launch
 * remount of useRegisterPush.
 */
export async function diagnosePush(getBearer: () => Promise<string>): Promise<PushDiagnosis> {
  const out: PushDiagnosis = { permission: 'unknown', tokenPreview: null, registered: false, error: null };
  try {
    await ensureAndroidChannel();
    let perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') perm = await Notifications.requestPermissionsAsync();
    out.permission = perm.status;
    if (perm.status !== 'granted') {
      out.error = 'notification permission not granted';
      return out;
    }
    let token: string | null = null;
    for (let attempt = 0; attempt < 4 && !token; attempt += 1) {
      try {
        const res = await Notifications.getDevicePushTokenAsync();
        if (res?.data) token = String(res.data);
      } catch (e) {
        out.error = `getDevicePushTokenAsync: ${e instanceof Error ? e.message : String(e)}`;
      }
      if (!token && attempt < 3) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
    if (!token) {
      out.error = out.error ?? 'no native device token (device not registered with APNs/FCM)';
      return out;
    }
    out.tokenPreview = `${token.slice(0, 8)}…${token.slice(-4)} (${token.length} chars)`;
    const bearer = await getBearer();
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    await api.registerPush(bearer, token, platform);
    out.registered = true;
    return out;
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
    return out;
  }
}

/**
 * Hook: call once in a component that is mounted after sign-in.
 *
 * Registers the device push token and sets up a tap listener that navigates
 * to /conversation/<conversationId> when the user taps a message notification.
 * The listener is cleaned up on unmount.
 *
 * The data key the server sends is `conversationId` (set in routes/messages.ts:
 *   data: { conversationId: msg.conversationId, messageId: msg.id, senderId, kind: 'message' }
 * For APNs the data map is spread at the top level of the payload body, so
 * notification.request.content.data will contain those keys directly.)
 */
export function useRegisterPush(getBearer: () => Promise<string>): void {
  // Stable ref so the listener closure never stales.
  const getBearerRef = useRef(getBearer);
  getBearerRef.current = getBearer;

  useEffect(() => {
    // Register once, best-effort.
    void registerForPush(getBearerRef.current);

    // Tap handler: navigate to the relevant conversation.
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      // data can be absent on system/malformed payloads; indexing undefined here would throw
      // uncaught inside the tap listener (fatal in release). The receive path already guards.
      const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
      const conversationId = typeof data['conversationId'] === 'string' ? data['conversationId'] : null;
      if (conversationId) {
        router.push(`/conversation/${conversationId}`);
      }
    });

    // Re-register if the device token rotates (iOS reissues it on reinstall, restore, or rarely at
    // runtime). Without this, the server keeps sending to a dead token and pushes silently stop.
    const tokenSub = Notifications.addPushTokenListener((dpt) => {
      const data = (dpt as { data?: unknown }).data;
      if (typeof data === 'string' && data) {
        const platform = Platform.OS === 'ios' ? 'ios' : 'android';
        void getBearerRef.current().then((b) => api.registerPush(b, data, platform)).catch(() => {});
      }
    });

    return () => {
      sub.remove();
      tokenSub.remove();
    };
  }, []); // run once on mount; bearer is accessed via ref
}
