/**
 * Full-screen incoming-call (ringing) screen.
 *
 * The backend publishes a `call.invite` to the callee's user:<id> Centrifugo channel.
 * The tab layout (app/(tabs)/_layout.tsx) catches it and pushes this screen. Here we
 * ring (repeating vibration + a pulsing avatar/ring animation; a ringtone too if an
 * asset exists) and let the user Accept (join the LiveKit room) or Decline.
 *
 * Receives via route params:
 *   id             - call session id (callId)
 *   kind           - 'voice' | 'video'
 *   callerId       - NarraID of the caller (best-effort avatar/name lookup)
 *   callerName     - display name from the invite payload (shown immediately)
 *   conversationId - the conversation the call belongs to
 *
 * Accept  -> mint join creds via api.callToken, replace into /call/[id].
 * Decline -> api.endCall(..., { status: 'missed', endReason: 'declined' }), go back.
 * Auto-dismiss -> watch user:<myId> for a `call.ended` with the matching callId
 *                 (caller canceled) and pop the screen.
 *
 * Visual language matches app/call/[id].tsx: dark stage, blush palette via useTheme(),
 * Fredoka display + Manrope body, grape Accept, coral Decline. Safe-area aware.
 * House style: no em dashes, plain language.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Easing,
  Vibration,
  ActivityIndicator,
  Platform,
} from 'react-native';
import Svg, { Path, Line } from 'react-native-svg';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, mediaUrl } from '../../src/lib/api';
import { dismissNativeRing } from '../../src/lib/callkit';
import { useApiToken } from '../../src/lib/auth';
import { subscribeToChannel } from '../../src/lib/realtime';
import { useTheme, fonts, radii, spacing, shadows } from '../../src/theme';

// Dark ringing stage, matching the in-room call screen so the transition is seamless.
const STAGE = '#0E0B12';

// Ringtone: drop a sound file at assets/ringtone.mp3 and wire it here (createAudioPlayer
// from 'expo-audio', looping: true) to add audio. No asset ships today, so this screen
// rings with vibration + the visual pulse only.
// const RINGTONE = require('../../assets/ringtone.mp3');

export default function IncomingCallScreen() {
  const { id, kind: kindParam, callerId, callerName, conversationId } = useLocalSearchParams<{
    id: string;
    kind?: string;
    callerId?: string;
    callerName?: string;
    conversationId?: string;
  }>();
  const router = useRouter();
  const getToken = useApiToken();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const kind: 'voice' | 'video' = kindParam === 'video' ? 'video' : 'voice';

  // Best-effort caller details. Start from the invite payload, enrich from NarraGraph.
  const [name, setName] = useState<string>(callerName || 'Unknown caller');
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);

  // Guards so unmount cleanup and the two actions never double-fire.
  const [busy, setBusy] = useState(false);
  const endedRef = useRef(false);

  // ---- Ring: repeating vibration (visual pulse handled by the Animated values below) ----
  useEffect(() => {
    // [wait, vibrate, pause] repeated. Web has no Vibration; the call is a no-op there.
    if (Platform.OS !== 'web') {
      Vibration.vibrate([0, 1000, 1000], true);
    }
    return () => {
      Vibration.cancel();
    };
  }, []);

  // ---- Visual pulse: an expanding/fading ring + a gentle avatar breathe ----
  const ringScale = useRef(new Animated.Value(0)).current;
  const ringOpacity = useRef(new Animated.Value(0)).current;
  const avatarScale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const ring = Animated.loop(
      Animated.parallel([
        Animated.timing(ringScale, {
          toValue: 1,
          duration: 1800,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(ringOpacity, {
            toValue: 0.5,
            duration: 200,
            useNativeDriver: true,
          }),
          Animated.timing(ringOpacity, {
            toValue: 0,
            duration: 1600,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      ]),
    );
    const breathe = Animated.loop(
      Animated.sequence([
        Animated.timing(avatarScale, {
          toValue: 1.06,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(avatarScale, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    ring.start();
    breathe.start();
    return () => {
      ring.stop();
      breathe.stop();
    };
  }, [ringScale, ringOpacity, avatarScale]);

  // ---- Enrich caller name + avatar from NarraGraph (best-effort) ----
  useEffect(() => {
    if (!callerId) return;
    let cancelled = false;
    void (async () => {
      try {
        const bearer = await getToken();
        const profiles = await api.resolveChatProfiles(bearer, [callerId]);
        const p = profiles[0];
        if (!cancelled && p) {
          if (p.displayName) setName(p.displayName);
          if (p.avatarUrl) setAvatarUrl(p.avatarUrl);
        }
      } catch {
        // Non-fatal: keep the name from the invite payload, no avatar.
      }
    })();
    return () => { cancelled = true; };
  }, [callerId, getToken]);

  // ---- Auto-dismiss: watch user:<myId> for a matching call.ended (caller canceled) ----
  useEffect(() => {
    let teardown = () => {};
    let cancelled = false;
    void (async () => {
      try {
        const bearer = await getToken();
        const me = await api.whoami(bearer);
        if (cancelled) return;
        teardown = subscribeToChannel(getToken, `user:${me.identityId}`, {
          onEvent: (data) => {
            const ev = data as { type?: string; callId?: string };
            if (ev?.type === 'call.ended' && ev.callId === id) {
              // Caller canceled or the call ended elsewhere. Stop ringing and dismiss.
              endedRef.current = true;
              Vibration.cancel();
              router.back();
            }
          },
        });
      } catch {
        // No subscription: the screen still works via Accept/Decline.
      }
    })();
    return () => {
      cancelled = true;
      teardown();
    };
  }, [id, getToken, router]);

  const handleAccept = useCallback(async () => {
    if (busy || endedRef.current) return;
    setBusy(true);
    Vibration.cancel();
    // Foreground overlap: the VoIP push may have CallKit ringing for this same call;
    // answering here must silence the system UI (no-op when CallKit is not ringing).
    void dismissNativeRing(id, 'answeredElsewhere');
    try {
      const bearer = await getToken();
      // Best-effort: tell the server we answered. Joining still works if this fails.
      await api.answerCall(bearer, id).catch(() => {});
      const creds = await api.callToken(bearer, id);
      router.replace({
        pathname: '/call/[id]',
        params: { id, kind, url: creds.url, token: creds.token },
      } as never);
    } catch {
      // Could not get media creds (LiveKit down, call gone). Back out of ringing.
      setBusy(false);
      router.back();
    }
  }, [busy, getToken, id, kind, router]);

  const handleDecline = useCallback(async () => {
    if (busy || endedRef.current) return;
    setBusy(true);
    endedRef.current = true;
    Vibration.cancel();
    void dismissNativeRing(id, 'declinedElsewhere');
    try {
      const bearer = await getToken();
      await api.endCall(bearer, id, { status: 'missed', endReason: 'declined' });
    } catch {
      // Best-effort. Leave the ringing screen regardless.
    } finally {
      router.back();
    }
  }, [busy, getToken, id, router]);

  const initials = (name || '?').trim().slice(0, 2).toUpperCase();
  const subtitle = kind === 'video' ? 'Incoming video call' : 'Incoming voice call';

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {/* Top: who is calling */}
      <View style={styles.topBlock}>
        <Text style={styles.subtitle}>{subtitle}</Text>

        <View style={styles.avatarStage}>
          {/* Expanding pulse ring behind the avatar */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pulseRing,
              {
                borderColor: theme.grape,
                opacity: ringOpacity,
                transform: [{ scale: ringScale.interpolate({ inputRange: [0, 1], outputRange: [1, 2.1] }) }],
              },
            ]}
          />
          <Animated.View style={[styles.avatarOuter, { transform: [{ scale: avatarScale }] }]}>
            <View style={[styles.avatarRing, { borderColor: theme.grapeSoft }]}>
              {avatarUrl ? (
                <Animated.Image source={{ uri: mediaUrl(avatarUrl) }} style={styles.avatarImage} />
              ) : (
                <View style={[styles.avatar, { backgroundColor: theme.grape }]}>
                  <Text style={styles.avatarText}>{initials}</Text>
                </View>
              )}
            </View>
          </Animated.View>
        </View>

        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        <Text style={styles.ringing}>Ringing...</Text>
      </View>

      {/* Bottom: decline / accept */}
      <View style={styles.actions}>
        <View style={styles.actionCell}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: theme.coral }]}
            onPress={handleDecline}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityLabel="Decline call"
          >
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <DeclineIcon />}
          </TouchableOpacity>
          <Text style={styles.actionLabel}>Decline</Text>
        </View>

        <View style={styles.actionCell}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: theme.grape }]}
            onPress={handleAccept}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityLabel="Accept call"
          >
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <AcceptIcon kind={kind} />}
          </TouchableOpacity>
          <Text style={styles.actionLabel}>Accept</Text>
        </View>
      </View>
    </View>
  );
}

// ---- Icons (local to this screen) ----

// Filled phone glyph for Accept (voice) and the base for video.
function AcceptIcon({ kind }: { kind: 'voice' | 'video' }) {
  if (kind === 'video') {
    return (
      <Svg width={30} height={30} viewBox="0 0 24 24" fill="none">
        <Path
          d="M15 10.5V7a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1v-3.5l4 3.5V7l-4 3.5z"
          fill="#fff"
        />
      </Svg>
    );
  }
  return (
    <Svg width={30} height={30} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.58a1 1 0 01-.24 1.01l-2.21 2.2z"
        fill="#fff"
      />
    </Svg>
  );
}

// Phone glyph with a strike for Decline.
function DeclineIcon() {
  return (
    <Svg width={30} height={30} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.58a1 1 0 01-.24 1.01l-2.21 2.2z"
        fill="#fff"
      />
      <Line x1={5} y1={5} x2={19} y2={19} stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

// ---- Styles ----

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: STAGE,
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  topBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
  },
  subtitle: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 15,
    fontFamily: fonts.bodyMedium,
    letterSpacing: 0.3,
    marginBottom: spacing[10],
  },

  avatarStage: {
    width: 200,
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[8],
  },
  pulseRing: {
    position: 'absolute',
    width: 132,
    height: 132,
    borderRadius: 66,
    borderWidth: 2,
  },
  avatarOuter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarRing: {
    width: 132,
    height: 132,
    borderRadius: 66,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.lg,
  },
  avatar: {
    width: 116,
    height: 116,
    borderRadius: 58,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: 116,
    height: 116,
    borderRadius: 58,
  },
  avatarText: {
    color: '#fff',
    fontSize: 40,
    fontFamily: fonts.displaySemiBold,
  },

  name: {
    color: '#fff',
    fontSize: 28,
    fontFamily: fonts.displaySemiBold,
    textAlign: 'center',
    maxWidth: '100%',
  },
  ringing: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 15,
    fontFamily: fonts.body,
    marginTop: spacing[2],
  },

  actions: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'flex-start',
    alignSelf: 'stretch',
    paddingHorizontal: spacing[10],
    paddingBottom: spacing[8],
    paddingTop: spacing[4],
  },
  actionCell: { alignItems: 'center' },
  actionBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.lg,
  },
  actionLabel: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 13,
    fontFamily: fonts.bodyMedium,
    marginTop: spacing[3],
  },
});
