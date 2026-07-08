/**
 * Full-screen call room screen.
 *
 * V1 scope: outgoing calls + the in-room experience (connect, see/hear participants,
 * controls, end call). Incoming-call ringing is out of scope.
 *
 * Receives via route params:
 *   id        - call session id (used for endCall)
 *   url       - LiveKit server URL (wss://...)
 *   token     - LiveKit join token
 *   kind      - 'voice' | 'video'
 *
 * If url/token are missing (LiveKit not configured on server), shows a friendly
 * "calls not available" fallback.
 *
 * Visual language matches the iOS handoff: Fredoka display + Manrope body,
 * rounded-square chrome, blush palette, coral end-call. The video stage stays
 * full-bleed black (correct for a call); only the chrome (tiles, PIP, control
 * bar, status states, fallback) is reskinned. LiveKit hooks, the VideoTrack
 * renderer, track subscriptions, and all call behavior are untouched.
 * House style: no em dashes, plain language.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  SafeAreaView,
  Platform,
} from 'react-native';
import Svg, { Path, Line, Circle, Rect } from 'react-native-svg';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  LiveKitRoom,
  useLocalParticipant,
  useRemoteParticipants,
  useTracks,
  useConnectionState,
  useRoomContext,
  isTrackReference,
} from '@livekit/react-native';
import { VideoTrack } from '@livekit/react-native';
import { Track, ConnectionState } from 'livekit-client';
import type { TrackReference } from '@livekit/components-react';
import { api } from '../../src/lib/api';
import { useApiToken } from '../../src/lib/auth';
import { useTheme, fonts, radii, spacing, shadows } from '../../src/theme';

// Dark-stage palette. The video stage is intentionally near-black so video and
// avatars pop; chrome on top uses translucent ink + brand accents.
const STAGE = '#0E0B12';
const TILE = '#17131D';
const TILE_BORDER = 'rgba(255,255,255,0.07)';
const GLASS = 'rgba(20,16,26,0.78)';
const GLASS_BTN = 'rgba(255,255,255,0.10)';
const GLASS_BTN_ON = 'rgba(255,255,255,0.92)';

// ---- inner components (must live inside RoomContext) ----

function ParticipantTiles({ kind }: { kind: 'voice' | 'video' }) {
  const remoteParticipants = useRemoteParticipants();
  const theme = useTheme();

  // Remote video tracks (only for video calls). Filter to real TrackReferences only.
  const allRemoteVideoTracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: false }]);
  const remoteVideoTracks = allRemoteVideoTracks.filter(isTrackReference) as TrackReference[];

  if (kind === 'voice') {
    // Voice call: show avatar rings for each participant on the dark stage.
    if (remoteParticipants.length === 0) {
      return (
        <View style={voiceStyles.waiting}>
          <View style={[voiceStyles.bigAvatar, { backgroundColor: theme.grape }]}>
            <CallGlyph size={44} color="#fff" />
          </View>
          <Text style={voiceStyles.waitingText}>Calling...</Text>
          <Text style={voiceStyles.waitingSub}>Waiting for others to join</Text>
        </View>
      );
    }
    return (
      <View style={voiceStyles.avatarRow}>
        {remoteParticipants.map((p) => {
          const initials = (p.name ?? p.identity ?? '?').slice(0, 2).toUpperCase();
          return (
            <View key={p.identity} style={voiceStyles.avatarCell}>
              <View style={[voiceStyles.avatarRing, { borderColor: theme.grapeSoft }]}>
                <View style={[voiceStyles.avatar, { backgroundColor: theme.grape }]}>
                  <Text style={voiceStyles.avatarText}>{initials}</Text>
                </View>
              </View>
              <Text style={voiceStyles.avatarName} numberOfLines={1}>
                {p.name ?? p.identity}
              </Text>
            </View>
          );
        })}
      </View>
    );
  }

  // Video call: tile grid.
  if (remoteVideoTracks.length === 0) {
    return (
      <View style={voiceStyles.waiting}>
        <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
        <Text style={[voiceStyles.waitingText, { marginTop: spacing[3] }]}>Waiting for video</Text>
        <Text style={voiceStyles.waitingSub}>Their camera will appear here</Text>
      </View>
    );
  }

  // 1 remote participant: full-bleed tile.
  // 2-4 participants: 2-col grid.
  // 5+ participants: 3-col grid.
  // Group calls cap at 8 people (you plus up to 7 others). Cap the rendered tiles so the grid never
  // lays out an unbounded number of video views; anyone beyond the cap collapses into a "+N" tile.
  // (The hard cap, refusing the 9th join, is a server-side follow-up.)
  const MAX_REMOTE_TILES = 7;
  const shownTracks = remoteVideoTracks.slice(0, MAX_REMOTE_TILES);
  const overflow = remoteVideoTracks.length - shownTracks.length;
  const count = shownTracks.length + (overflow > 0 ? 1 : 0);
  const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
  const single = count === 1;
  const tileStyle = {
    width: `${100 / cols}%` as unknown as number,
    aspectRatio: single ? 9 / 16 : 1,
  };

  return (
    <View style={videoStyles.grid}>
      {shownTracks.map((trackRef) => {
        const muted = trackRef.participant.isMicrophoneEnabled === false;
        return (
          <View
            key={`${trackRef.participant.identity}-${trackRef.publication?.trackSid}`}
            style={[videoStyles.tileOuter, tileStyle]}
          >
            <View style={[videoStyles.tileInner, single && videoStyles.tileInnerSingle]}>
              {/* Renderer left untouched. */}
              <VideoTrack trackRef={trackRef} style={videoStyles.video} />
              {/* Name + mute chip */}
              <View style={videoStyles.tileChip}>
                {muted ? <MutedDot /> : null}
                <Text style={videoStyles.tileChipText} numberOfLines={1}>
                  {trackRef.participant.name ?? trackRef.participant.identity}
                </Text>
              </View>
            </View>
          </View>
        );
      })}
      {overflow > 0 ? (
        <View
          style={[
            videoStyles.tileOuter,
            tileStyle,
            { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(20,16,26,0.7)' },
          ]}
        >
          <Text style={{ color: '#fff', fontSize: 20, fontWeight: '700' }}>+{overflow}</Text>
        </View>
      ) : null}
    </View>
  );
}

function LocalPreview({ kind }: { kind: 'voice' | 'video' }) {
  const allLocalCameraTracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: false }]);
  const localCameraTracks = allLocalCameraTracks.filter(isTrackReference) as TrackReference[];
  const localTrack = localCameraTracks.find(
    (t) => t.participant && 'isLocal' in t.participant && (t.participant as { isLocal?: boolean }).isLocal,
  );

  if (kind !== 'video' || !localTrack) return null;

  return (
    <View style={videoStyles.localPreviewWrap}>
      <View style={videoStyles.localPreviewInner}>
        <VideoTrack trackRef={localTrack} style={videoStyles.localPreview} />
        <View style={videoStyles.localBadge}>
          <Text style={videoStyles.localBadgeText}>You</Text>
        </View>
      </View>
    </View>
  );
}

// Round control button: glass when off, bright fill when "on/active".
function CtrlButton({
  label,
  active,
  danger,
  onPress,
  disabled,
  children,
}: {
  label: string;
  active?: boolean;
  danger?: boolean;
  onPress: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={ctrlStyles.cell}>
      <TouchableOpacity
        style={[
          ctrlStyles.btn,
          danger
            ? { backgroundColor: theme.coral }
            : { backgroundColor: active ? GLASS_BTN_ON : GLASS_BTN },
        ]}
        onPress={onPress}
        disabled={disabled}
        activeOpacity={0.75}
        accessibilityLabel={label}
      >
        {children}
      </TouchableOpacity>
      <Text style={ctrlStyles.label} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function Controls({
  kind,
  sessionId,
  bearer,
}: {
  kind: 'voice' | 'video';
  sessionId: string;
  bearer: string;
}) {
  const theme = useTheme();
  const router = useRouter();
  const room = useRoomContext();
  const insets = useSafeAreaInsets();
  const { localParticipant } = useLocalParticipant();

  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [screenOn, setScreenOn] = useState(false);
  const [blurOn, setBlurOn] = useState(false);
  const [ending, setEnding] = useState(false);

  // Mic/cam toggles revert their optimistic state on failure (permission denied, device busy).
  // Without the revert the UI could show MUTED while the track was still live, a privacy-grade
  // desync on a call surface; the rejection was also unhandled.
  const handleMic = useCallback(async () => {
    const next = !micMuted;
    setMicMuted(next);
    try {
      await localParticipant.setMicrophoneEnabled(!next);
    } catch {
      setMicMuted(!next);
    }
  }, [micMuted, localParticipant]);

  const handleCam = useCallback(async () => {
    const next = !camOff;
    setCamOff(next);
    try {
      await localParticipant.setCameraEnabled(!next);
    } catch {
      setCamOff(!next);
    }
  }, [camOff, localParticipant]);

  const handleFlipCam = useCallback(async () => {
    const camTrack = localParticipant.getTrackPublication(Track.Source.Camera);
    if (camTrack?.track) {
      await (camTrack.track as { switchActiveDevice?: (kind: string, deviceId: string) => Promise<void> }).switchActiveDevice?.('videoinput', 'environment');
    }
  }, [localParticipant]);

  const handleSpeaker = useCallback(async () => {
    const next = !speakerOn;
    setSpeakerOn(next);
    // Best-effort: route audio to speaker/earpiece. No-op if unsupported.
    try {
      const lk = await import('@livekit/react-native');
      const setAudioOutput = (lk as { AudioSession?: { selectAudioOutput?: (id: string) => Promise<void> } }).AudioSession?.selectAudioOutput;
      await setAudioOutput?.(next ? 'speaker' : 'earpiece');
    } catch {
      // Unsupported on this platform/version. State still reflects intent.
    }
  }, [speakerOn]);

  const handleScreen = useCallback(async () => {
    const next = !screenOn;
    try {
      await (localParticipant as { setScreenShareEnabled?: (on: boolean) => Promise<void> }).setScreenShareEnabled?.(next);
      setScreenOn(next);
    } catch {
      // Screen share unavailable. Leave state as-is.
    }
  }, [screenOn, localParticipant]);

  const handleBlur = useCallback(() => {
    // Background blur processor is a published-track effect. Toggle intent;
    // the processor wiring is no-op safe where unsupported.
    setBlurOn((b) => !b);
  }, []);

  const handleEnd = useCallback(async () => {
    if (ending) return;
    setEnding(true);
    try {
      await room.disconnect();
      await api.endCall(bearer, sessionId, { status: 'ended' });
    } catch {
      // Best-effort. Navigate back regardless.
    } finally {
      router.back();
    }
  }, [ending, room, bearer, sessionId, router]);

  return (
    <View
      style={[
        ctrlStyles.dock,
        { paddingBottom: insets.bottom > 0 ? insets.bottom : spacing[4] },
      ]}
      pointerEvents="box-none"
    >
      <View style={ctrlStyles.bar}>
        {/* Mic */}
        <CtrlButton
          label={micMuted ? 'Unmute' : 'Mute'}
          active={!micMuted}
          onPress={handleMic}
        >
          <MicIcon muted={micMuted} theme={theme} />
        </CtrlButton>

        {/* Camera (video calls only) */}
        {kind === 'video' && (
          <CtrlButton
            label={camOff ? 'Cam off' : 'Camera'}
            active={!camOff}
            onPress={handleCam}
          >
            <CamIcon off={camOff} theme={theme} />
          </CtrlButton>
        )}

        {/* Flip camera (video + iOS/Android only) */}
        {kind === 'video' && Platform.OS !== 'web' && (
          <CtrlButton label="Flip" onPress={handleFlipCam}>
            <FlipIcon color="#fff" />
          </CtrlButton>
        )}

        {/* Speaker */}
        <CtrlButton
          label={speakerOn ? 'Speaker' : 'Earpiece'}
          active={speakerOn}
          onPress={handleSpeaker}
        >
          <SpeakerIcon on={speakerOn} theme={theme} />
        </CtrlButton>

        {/* Screen share (video + native only) */}
        {kind === 'video' && Platform.OS !== 'web' && (
          <CtrlButton label="Share" active={screenOn} onPress={handleScreen}>
            <ScreenIcon on={screenOn} theme={theme} />
          </CtrlButton>
        )}

        {/* Background blur hidden for now: the LiveKit blur processor is not wired yet
            (the toggle was a no-op), so the control is removed until it actually blurs.
            Flip `false` back to `kind === 'video'` once the processor is in. */}
        {false && (
          <CtrlButton label="Blur" active={blurOn} onPress={handleBlur}>
            <BlurIcon on={blurOn} theme={theme} />
          </CtrlButton>
        )}

        {/* End call */}
        <CtrlButton label="End" danger onPress={handleEnd} disabled={ending}>
          {ending ? <ActivityIndicator size="small" color="#fff" /> : <EndIcon />}
        </CtrlButton>
      </View>
    </View>
  );
}

// ---- Connected room shell ----

function CallRoom({
  kind,
  sessionId,
  bearer,
}: {
  kind: 'voice' | 'video';
  sessionId: string;
  bearer: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const connectionState = useConnectionState();
  const remoteParticipants = useRemoteParticipants();
  const router = useRouter();

  // Live call duration timer (starts once connected).
  const [seconds, setSeconds] = useState(0);
  const connected = connectionState === ConnectionState.Connected;
  useEffect(() => {
    if (!connected) return;
    const iv = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(iv);
  }, [connected]);

  // Navigate back when the room is disconnected by the remote (server closes room).
  useEffect(() => {
    if (connectionState === ConnectionState.Disconnected) {
      router.back();
    }
  }, [connectionState, router]);

  const connecting =
    connectionState === ConnectionState.Connecting ||
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.SignalReconnecting;

  const reconnecting =
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.SignalReconnecting;

  const statusLabel = connecting
    ? reconnecting
      ? 'Reconnecting...'
      : 'Connecting...'
    : remoteParticipants.length === 0
      ? 'Ringing...'
      : formatDuration(seconds);

  return (
    <View style={{ flex: 1, backgroundColor: STAGE }}>
      {/* Remote tiles / avatars */}
      <View style={{ flex: 1 }}>
        {connecting ? (
          <View style={[StyleSheet.absoluteFill, sharedStyles.center]}>
            <View style={[sharedStyles.connectGlyph, { backgroundColor: theme.grape }]}>
              <ActivityIndicator size="large" color="#fff" />
            </View>
            <Text style={sharedStyles.connectText}>
              {reconnecting ? 'Reconnecting...' : 'Connecting...'}
            </Text>
            <Text style={sharedStyles.connectSub}>Setting up a secure line</Text>
          </View>
        ) : (
          <ParticipantTiles kind={kind} />
        )}
      </View>

      {/* Top status pill (call kind + state/duration), safe-area aware. */}
      <View style={[topStyles.wrap, { top: insets.top + spacing[2] }]} pointerEvents="none">
        <View style={topStyles.pill}>
          <View
            style={[
              topStyles.dot,
              { backgroundColor: connecting ? theme.peach : connected ? theme.mint : theme.peach },
            ]}
          />
          <Text style={topStyles.pillText}>
            {kind === 'video' ? 'Video call' : 'Voice call'}
          </Text>
          <View style={topStyles.sep} />
          <Text style={topStyles.pillStatus}>{statusLabel}</Text>
        </View>
      </View>

      {/* Local camera preview (video only) */}
      <LocalPreview kind={kind} />

      {/* Controls */}
      <Controls kind={kind} sessionId={sessionId} bearer={bearer} />
    </View>
  );
}

// ---- Screen root ----

export default function CallScreen() {
  const { id, url, token, kind: kindParam } = useLocalSearchParams<{
    id: string;
    url?: string;
    token?: string;
    kind?: string;
  }>();
  const router = useRouter();
  const getToken = useApiToken();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const kind: 'voice' | 'video' = kindParam === 'video' ? 'video' : 'voice';

  // Bearer for endCall and re-auth.
  const [bearer, setBearer] = useState<string>('');
  useEffect(() => {
    getToken().then(setBearer).catch(() => {});
  }, [getToken]);

  // If the server didn't return LiveKit credentials, show a friendly fallback.
  const hasCredentials = !!url && !!token;

  if (!hasCredentials) {
    return (
      <SafeAreaView style={[sharedStyles.fallback, { backgroundColor: theme.bg }]}>
        <View style={[sharedStyles.center, { flex: 1, paddingHorizontal: spacing[8] }]}>
          <View style={[sharedStyles.fallbackGlyph, { backgroundColor: theme.grapeSoft }]}>
            <CallGlyph size={36} color={theme.grape} />
          </View>
          <Text style={[sharedStyles.fallbackTitle, { color: theme.ink }]}>
            Calls not available yet
          </Text>
          <Text style={[sharedStyles.fallbackBody, { color: theme.fg3 }]}>
            Voice and video calls are coming soon. Please check back later.
          </Text>
          <TouchableOpacity
            style={[sharedStyles.backBtn, { backgroundColor: theme.grape }]}
            onPress={() => router.back()}
            activeOpacity={0.85}
          >
            <Text style={sharedStyles.backBtnText}>Back to chat</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: STAGE }}>
      {/* Status bar safe area (dark stage). */}
      <View style={{ height: insets.top, backgroundColor: STAGE }} />

      <View style={{ flex: 1 }}>
        <LiveKitRoom
          serverUrl={url}
          token={token}
          audio={true}
          video={kind === 'video'}
          connect={true}
        >
          <CallRoom kind={kind} sessionId={id} bearer={bearer} />
        </LiveKitRoom>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Helpers + icons (local to this screen; do not edit src/components/icons.tsx)
// ---------------------------------------------------------------------------

function formatDuration(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  const mm = m.toString().padStart(2, '0');
  const ss = s.toString().padStart(2, '0');
  return `${mm}:${ss}`;
}

// Small filled phone glyph for avatars / fallback.
function CallGlyph({ size = 28, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.58a1 1 0 01-.24 1.01l-2.21 2.2z"
        fill={color}
      />
    </Svg>
  );
}

function MutedDot() {
  return (
    <Svg width={12} height={12} viewBox="0 0 24 24" fill="none" style={{ marginRight: 4 }}>
      <Path d="M12 2a3 3 0 013 3v6a3 3 0 01-6 0V5a3 3 0 013-3z" fill="#fff" opacity={0.55} />
      <Line x1={3} y1={3} x2={21} y2={21} stroke="#fff" strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function MicIcon({ muted, theme }: { muted: boolean; theme: ReturnType<typeof useTheme> }) {
  const tint = muted ? '#fff' : theme.ink;
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      {muted ? (
        <>
          <Path d="M12 1a4 4 0 014 4v4a4 4 0 01-4 4 4 4 0 01-4-4V5a4 4 0 014-4z" fill="#fff" opacity={0.85} />
          <Path d="M19 10a7 7 0 01-14 0" stroke="#fff" strokeWidth={2} strokeLinecap="round" fill="none" opacity={0.85} />
          <Path d="M12 17v4M9 21h6" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
          <Line x1={3} y1={3} x2={21} y2={21} stroke={theme.coral} strokeWidth={2.4} strokeLinecap="round" />
        </>
      ) : (
        <>
          <Path d="M12 1a4 4 0 014 4v4a4 4 0 01-4 4 4 4 0 01-4-4V5a4 4 0 014-4z" fill={tint} />
          <Path d="M19 10a7 7 0 01-14 0" stroke={tint} strokeWidth={2} strokeLinecap="round" fill="none" />
          <Path d="M12 17v4M9 21h6" stroke={tint} strokeWidth={2} strokeLinecap="round" />
        </>
      )}
    </Svg>
  );
}

function CamIcon({ off, theme }: { off: boolean; theme: ReturnType<typeof useTheme> }) {
  const tint = off ? '#fff' : theme.ink;
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path
        d="M15 10.5V7a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1v-3.5l4 3.5V7l-4 3.5z"
        fill={tint}
        opacity={off ? 0.85 : 1}
      />
      {off ? <Line x1={2} y1={2} x2={22} y2={22} stroke={theme.coral} strokeWidth={2.4} strokeLinecap="round" /> : null}
    </Svg>
  );
}

function FlipIcon({ color }: { color: string }) {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path
        d="M20 7h-3.5L15 5H9L7.5 7H4a2 2 0 00-2 2v10a2 2 0 002 2h16a2 2 0 002-2V9a2 2 0 00-2-2z"
        stroke={color}
        strokeWidth={1.8}
        fill="none"
      />
      <Path d="M9 13l3-3 3 3M12 10v6" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
  );
}

function SpeakerIcon({ on, theme }: { on: boolean; theme: ReturnType<typeof useTheme> }) {
  const tint = on ? theme.ink : '#fff';
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path d="M4 9v6h3l5 4V5L7 9H4z" fill={tint} />
      {on ? (
        <Path d="M16 8.5a4.5 4.5 0 010 7M18.5 6a8 8 0 010 12" stroke={tint} strokeWidth={2} strokeLinecap="round" fill="none" />
      ) : (
        <Line x1={16} y1={9} x2={21} y2={15} stroke={tint} strokeWidth={2} strokeLinecap="round" />
      )}
    </Svg>
  );
}

function ScreenIcon({ on, theme }: { on: boolean; theme: ReturnType<typeof useTheme> }) {
  const tint = on ? theme.ink : '#fff';
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4} width={18} height={12} rx={2} stroke={tint} strokeWidth={1.9} fill="none" />
      <Path d="M12 8v5M9.5 10.5L12 8l2.5 2.5" stroke={tint} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      <Line x1={8} y1={20} x2={16} y2={20} stroke={tint} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

function BlurIcon({ on, theme }: { on: boolean; theme: ReturnType<typeof useTheme> }) {
  const tint = on ? theme.ink : '#fff';
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3c3.5 4 6 7 6 10a6 6 0 01-12 0c0-3 2.5-6 6-10z" stroke={tint} strokeWidth={1.9} fill="none" strokeLinejoin="round" />
      <Circle cx={9.5} cy={13} r={1} fill={tint} />
      <Circle cx={13} cy={11} r={1} fill={tint} />
      <Circle cx={13.5} cy={15} r={1} fill={tint} />
    </Svg>
  );
}

function EndIcon() {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.58a1 1 0 01-.24 1.01l-2.21 2.2z"
        fill="#fff"
      />
      <Line x1={5} y1={5} x2={19} y2={19} stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

// ---- Styles ----

const sharedStyles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },

  // Connecting state
  connectGlyph: {
    width: 76,
    height: 76,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[5],
  },
  connectText: { color: '#fff', fontSize: 18, fontFamily: fonts.displaySemiBold },
  connectSub: { color: 'rgba(255,255,255,0.55)', fontSize: 13, fontFamily: fonts.body, marginTop: 4 },

  // Fallback (no credentials)
  fallback: { flex: 1 },
  fallbackGlyph: {
    width: 84,
    height: 84,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[5],
  },
  fallbackTitle: {
    fontSize: 20,
    fontFamily: fonts.displaySemiBold,
    marginBottom: spacing[2],
    textAlign: 'center',
  },
  fallbackBody: {
    fontSize: 14,
    fontFamily: fonts.body,
    textAlign: 'center',
    lineHeight: 21,
    paddingHorizontal: spacing[2],
  },
  backBtn: {
    marginTop: spacing[8],
    paddingHorizontal: spacing[8],
    paddingVertical: spacing[3],
    borderRadius: radii.pill,
    ...shadows.sm,
  },
  backBtnText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 15 },
});

const topStyles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: GLASS,
    borderRadius: radii.pill,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    borderWidth: 1,
    borderColor: TILE_BORDER,
  },
  dot: { width: 7, height: 7, borderRadius: 4, marginRight: spacing[2] },
  pillText: { color: '#fff', fontSize: 13, fontFamily: fonts.bodyBold },
  sep: {
    width: 1,
    height: 12,
    backgroundColor: 'rgba(255,255,255,0.22)',
    marginHorizontal: spacing[2],
  },
  pillStatus: { color: 'rgba(255,255,255,0.82)', fontSize: 13, fontFamily: fonts.bodyMedium },
});

const voiceStyles = StyleSheet.create({
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bigAvatar: {
    width: 104,
    height: 104,
    borderRadius: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[5],
  },
  waitingText: { color: '#fff', fontSize: 18, fontFamily: fonts.displaySemiBold },
  waitingSub: { color: 'rgba(255,255,255,0.55)', fontSize: 13, fontFamily: fonts.body, marginTop: 4 },
  avatarRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[8],
    paddingHorizontal: spacing[6],
    paddingTop: spacing[12],
  },
  avatarCell: { alignItems: 'center', width: 130 },
  avatarRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 30, fontFamily: fonts.displaySemiBold },
  avatarName: {
    color: '#fff',
    marginTop: spacing[3],
    fontSize: 14,
    fontFamily: fonts.bodySemiBold,
    textAlign: 'center',
    width: 130,
  },
});

const videoStyles = StyleSheet.create({
  grid: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'center',
  },
  tileOuter: { padding: 4 },
  tileInner: {
    flex: 1,
    borderRadius: radii.lg,
    overflow: 'hidden',
    backgroundColor: TILE,
    borderWidth: 1,
    borderColor: TILE_BORDER,
  },
  // A single full-bleed tile reads better with no rounding at the screen edges.
  tileInnerSingle: { borderRadius: radii.md },
  video: { width: '100%', height: '100%' },
  tileChip: {
    position: 'absolute',
    bottom: spacing[2],
    left: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '90%',
    backgroundColor: GLASS,
    borderRadius: radii.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: 5,
  },
  tileChipText: { color: '#fff', fontSize: 12, fontFamily: fonts.bodySemiBold },
  localPreviewWrap: {
    position: 'absolute',
    bottom: 150,
    right: spacing[4],
    ...shadows.md,
  },
  localPreviewInner: {
    width: 96,
    height: 138,
    borderRadius: radii.md,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: TILE,
  },
  localPreview: { width: '100%', height: '100%' },
  localBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    backgroundColor: GLASS,
    borderRadius: radii.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  localBadgeText: { color: '#fff', fontSize: 10, fontFamily: fonts.bodySemiBold },
});

const ctrlStyles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: spacing[4],
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: spacing[4],
    backgroundColor: GLASS,
    borderRadius: radii.xl2,
    borderWidth: 1,
    borderColor: TILE_BORDER,
    paddingVertical: spacing[4],
    paddingHorizontal: spacing[5],
    ...shadows.lg,
  },
  cell: { alignItems: 'center', width: 60 },
  btn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 11,
    fontFamily: fonts.bodyMedium,
    marginTop: spacing[2],
  },
});
