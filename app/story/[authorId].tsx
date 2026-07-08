/**
 * Story viewer: full-screen tap-through viewer for one author's stories.
 *
 * Route params:
 *   authorId     -- the author whose stories to show
 *   groups       -- JSON-serialised AuthorGroup[] (all authors visible in the rail)
 *   startIndex   -- index in `groups` to start at
 *   profiles     -- JSON-serialised Array<[id, ChatProfileDto]> (map entries)
 *
 * UX mirrors WhatsApp/Instagram story viewer:
 *   - Animated progress bars (one per story) that fill over STORY_MS.
 *   - Press-hold pauses the timer; release resumes.
 *   - Tap right half -> next, tap left half -> previous.
 *   - Close button and Android back both work.
 *   - viewStory called once per story (idempotent server-side).
 *   - Caller's own stories get a delete button.
 *
 * Visual parity with the web StoryViewer (apps/narratalk-web/src/components/
 * Stories.tsx): thin cream progress bars over an ink-tinted frame, a circular
 * author row (avatar, name, time, delete trash icon for your own, close X), the
 * full photo over a blurred fill of itself, centered body text, and a bottom
 * reply bar (translucent rounded input + grape circle send) under a soft black
 * gradient. Visual only. Every timer, handler, and API call is preserved.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Pressable,
  StatusBar,
  Image,
  TextInput,
  Platform,
  Modal,
  ScrollView,
  Alert,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as Haptics from 'expo-haptics';
// Aliased: in this file `t` is the THEME (const t = useTheme() below).
import { t as tr } from '../../src/lib/i18n';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  interpolate,
  Extrapolation,
  runOnJS,
  Easing,
  cancelAnimation,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, {
  Defs,
  LinearGradient as SvgLinearGradient,
  Stop,
  Rect,
  Path,
} from 'react-native-svg';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApiToken } from '../../src/lib/auth';
import { api, mediaUrl as abs, type ChatProfileDto, type StoryReplyRef, type StoryViewDto } from '../../src/lib/api';
import type { AuthorGroup } from '../../src/components/StoriesRail';
import { useTheme, fonts } from '../../src/theme';
import type { StoryOverlay } from '../components/StoryOverlays';

const STORY_MS = 5000;

// Read-only paint of a story's authored text/sticker overlays (item 10b). The composer persists
// them in mediaRef.overlays with normalized 0..1 CENTER positions; here each layer self-measures
// (onLayout) and offsets by half its own size so its center lands on the saved point. boxW/boxH are
// the measured media area. pointerEvents none so the layer never blocks the tap zones underneath.
function StoryOverlayItem({ ov, boxW, boxH }: { ov: StoryOverlay; boxW: number; boxH: number }) {
  const [m, setM] = useState({ w: 0, h: 0 });
  const fontSize = Math.max(12, (ov.size ?? 26) * (ov.scale ?? 1));
  return (
    <View
      pointerEvents="none"
      onLayout={(e) => setM({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      style={{ position: 'absolute', left: ov.x * boxW - m.w / 2, top: ov.y * boxH - m.h / 2 }}
    >
      <Text
        style={{
          fontSize,
          fontWeight: '800',
          color: ov.type === 'text' ? (ov.color ?? '#ffffff') : '#ffffff',
          textShadowColor: 'rgba(0,0,0,0.45)',
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 5,
        }}
      >
        {ov.type === 'emoji' ? (ov.emoji ?? '') : (ov.text ?? '')}
      </Text>
    </View>
  );
}

function StoryOverlayLayer({ overlays, boxW, boxH }: { overlays: StoryOverlay[]; boxW: number; boxH: number }) {
  if (overlays.length === 0 || boxW === 0) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {overlays.map((ov) => <StoryOverlayItem key={ov.id} ov={ov} boxW={boxW} boxH={boxH} />)}
    </View>
  );
}

// Cream (the blush theme reads the web's cream-50 as the bg / cream tint).
const CREAM = '#FFF7F5';

// Quick-reaction emoji shown above the reply bar on other people's stories.
// Tapping one fires an immediate story reply (the emoji is the message body),
// the same path the typed reply takes. Instagram's reaction tray, six wide.
const REACTIONS = ['❤️', '🔥', '😂', '😮', '😢', '👏'] as const;

// Swipe-to-dismiss: a downward drag past this many points (or a fast enough
// flick) closes the viewer. Below it, the card springs back to rest.
const DISMISS_THRESHOLD = 120;
const DISMISS_VELOCITY = 900;
// Horizontal author jump: a clear sideways drag past this many points (or a
// fast flick) jumps to the previous (right) / next (left) author.
const AUTHOR_SWIPE_THRESHOLD = 70;
const AUTHOR_SWIPE_VELOCITY = 600;

// ---------------------------------------------------------------------------
// Local icons (do NOT edit src/components/icons.tsx -- keep these local).
// ---------------------------------------------------------------------------

// Close "x", matching lucide X (web header close).
function CloseGlyph({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M18 6 6 18M6 6l12 12" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

// Plus, matching lucide Plus. Used for "add another story" on your own story, mirroring the rail's "+".
function PlusGlyph({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 5v14M5 12h14" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

// Trash, matching lucide Trash2 (web header delete for your own story).
function TrashGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14ZM10 11v6M14 11v6"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

// Eye, matching lucide Eye (the "Seen by" affordance on your own story).
function EyeGlyph({ size = 15, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// Paper-plane send, matching lucide Send (web reply send button).
function SendGlyph({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function HeartGlyph({ size = 26, color, filled = false }: { size?: number; color: string; filled?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : 'none'}>
      <Path
        d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 1 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}


// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function relativePosted(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  return `${Math.floor(diff / 3_600_000)}h`;
}

function parseGroups(raw: string | undefined): AuthorGroup[] | null {
  if (!raw) return null;
  try { return JSON.parse(decodeURIComponent(raw)) as AuthorGroup[]; }
  catch { return null; }
}

function parseProfiles(raw: string | undefined): Map<string, ChatProfileDto> {
  const map = new Map<string, ChatProfileDto>();
  if (!raw) return map;
  try {
    const entries = JSON.parse(decodeURIComponent(raw)) as [string, ChatProfileDto][];
    for (const [k, v] of entries) map.set(k, v);
  } catch { /* ignore */ }
  return map;
}

// ---------------------------------------------------------------------------
// AnimatedBar: a single story progress segment.
// Web: a 2px (h-0.5) track tinted cream-50/30 with a cream-50 fill that runs
// over STORY_MS once the media is loaded.
// ---------------------------------------------------------------------------

interface AnimatedBarProps {
  state: 'past' | 'active' | 'future';
  paused: boolean;
  durationMs: number;
  onComplete: () => void;
}

function AnimatedBar({ state, paused, durationMs, onComplete }: AnimatedBarProps) {
  const progress = useSharedValue(state === 'past' ? 1 : 0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (state === 'past') {
      progress.value = 1;
      return;
    }
    if (state === 'future') {
      progress.value = 0;
      return;
    }
    // Active: animate from current progress to 1.
    if (!paused) {
      const remaining = (1 - progress.value) * durationMs;
      progress.value = withTiming(1, { duration: remaining, easing: Easing.linear });
    } else {
      cancelAnimation(progress);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, paused, durationMs]);

  // When active and not paused, also run a JS-side timer that calls onComplete.
  useEffect(() => {
    if (state !== 'active' || paused) return;
    const remaining = (1 - progress.value) * durationMs;
    const id = setTimeout(() => {
      onCompleteRef.current();
    }, remaining);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, paused, durationMs]);

  // Reset to 0 when transitioning from past/future to active.
  useEffect(() => {
    if (state === 'active') {
      progress.value = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%` as unknown as number,
  }));

  return (
    <View style={barStyles.track}>
      <Animated.View style={[barStyles.fill, fillStyle]} />
    </View>
  );
}

const barStyles = StyleSheet.create({
  track: {
    flex: 1, height: 2, borderRadius: 1,
    backgroundColor: 'rgba(255,247,245,0.30)', // cream-50/30
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 1,
    backgroundColor: CREAM, // cream-50
  },
});

// ---------------------------------------------------------------------------
// Scrim: a soft vertical black gradient drawn with SVG (no extra native dep).
// `edge` = which side is opaque. Sits non-interactively over the media.
// Web uses `bg-gradient-to-t from-black/60 to-transparent` behind the reply bar.
// ---------------------------------------------------------------------------

function Scrim({ edge, height, maxOpacity = 0.6 }: { edge: 'top' | 'bottom'; height: number; maxOpacity?: number }) {
  const id = `scrim-${edge}`;
  // Top: opaque at y=0 -> clear at y=1. Bottom: clear -> opaque.
  const y1 = edge === 'top' ? '0' : '1';
  const y2 = edge === 'top' ? '1' : '0';
  return (
    <Svg
      width="100%"
      height={height}
      style={edge === 'top' ? styles.scrimTop : styles.scrimBottom}
      pointerEvents="none"
    >
      <Defs>
        <SvgLinearGradient id={id} x1="0" y1={y1} x2="0" y2={y2}>
          <Stop offset="0" stopColor="#000000" stopOpacity={maxOpacity} />
          <Stop offset="1" stopColor="#000000" stopOpacity={0} />
        </SvgLinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

function StoryViewerScreenInner() {
  const params = useLocalSearchParams<{
    authorId: string;
    groups?: string;
    startIndex?: string;
    profiles?: string;
  }>();
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const t = useTheme();

  const [groups, setGroups] = useState<AuthorGroup[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [myId, setMyId] = useState<string | null>(null);
  const [authorIdx, setAuthorIdx] = useState(0);
  const [storyIdx, setStoryIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  // Measured size of the media card, so authored overlays land at their normalized positions (10b).
  const [ovBox, setOvBox] = useState({ w: 0, h: 0 });
  const [paused, setPaused] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Increment this to reset the AnimatedBar when navigating stories.
  const [barKey, setBarKey] = useState(0);
  // Reply bar (local to the viewer; pauses playback while focused, mirrors web).
  const [reply, setReply] = useState('');
  const [replyFocused, setReplyFocused] = useState(false);
  const [replySending, setReplySending] = useState(false);
  const [replySent, setReplySent] = useState(false);
  // IG-style bottom bar: the heart toggles a quick-reaction tray above the "Send message" pill.
  const [showReactions, setShowReactions] = useState(false);
  const replyInputRef = useRef<TextInput>(null);
  // Quick-reaction floating confirmation: the tapped emoji that animates up.
  // Null when no toast is showing. Driven by a reanimated progress value.
  const [reactionToast, setReactionToast] = useState<string | null>(null);

  // Seen-by sheet (your own story only): who has viewed the current story. Opening it pauses
  // playback (it sits over the media); closing resumes. Views are fetched lazily on open.
  const [viewsOpen, setViewsOpen] = useState(false);
  const [views, setViews] = useState<StoryViewDto[]>([]);
  const [viewsLoading, setViewsLoading] = useState(false);

  const viewedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  // Pan offsets for the swipe gestures. translateY follows a downward drag (swipe
  // to dismiss); translateX follows a sideways drag (swipe to change author). Both
  // live on the UI thread so the card tracks the finger without a bridge hop.
  const dragY = useSharedValue(0);
  const dragX = useSharedValue(0);
  // Reaction toast progress: 0 (hidden) -> 1 (floated up + faded). Drives the
  // floating emoji confirmation when a quick reaction is tapped.
  const reactionAnim = useSharedValue(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Bootstrap
  useEffect(() => {
    const parsed = parseGroups(params.groups);
    const parsedProfiles = parseProfiles(params.profiles);
    const startIdx = params.startIndex ? parseInt(params.startIndex, 10) : 0;

    if (parsed && parsed.length > 0) {
      setGroups(parsed);
      setProfiles(parsedProfiles);
      setAuthorIdx(isNaN(startIdx) ? 0 : startIdx);
    } else {
      getToken().then(async (bearer) => {
        try {
          const [me, storyList] = await Promise.all([
            api.whoami(bearer),
            api.listStoriesByAuthor(bearer, params.authorId, 50),
          ]);
          if (!mountedRef.current) return;
          setMyId(me.identityId);
          if (storyList.length > 0) {
            const group: AuthorGroup = { authorId: params.authorId, stories: storyList, allViewed: false };
            setGroups([group]);
            try {
              const resolved = await api.resolveChatProfiles(bearer, [params.authorId]);
              const map = new Map<string, ChatProfileDto>();
              for (const p of resolved) map.set(p.identityId, p);
              if (mountedRef.current) setProfiles(map);
            } catch { /* ignore */ }
          }
        } catch { /* ignore */ }
      }).catch(() => {});
    }

    getToken()
      .then((bearer) => api.whoami(bearer))
      .then((me) => { if (mountedRef.current) setMyId(me.identityId); })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const group = groups[authorIdx];
  const story = group?.stories[storyIdx];
  const author = group ? profiles.get(group.authorId) : undefined;
  const mine = group?.authorId === myId;

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/chats' as never);
  }, [router]);

  const advance = useCallback(() => {
    setStoryIdx((si) => {
      const g = groups[authorIdx];
      if (g && si + 1 < g.stories.length) {
        setLoaded(false);
        setBarKey((k) => k + 1);
        return si + 1;
      }
      setAuthorIdx((ai) => {
        if (ai + 1 < groups.length) {
          setLoaded(false);
          setBarKey((k) => k + 1);
          return ai + 1;
        }
        queueMicrotask(close);
        return ai;
      });
      return 0;
    });
  }, [authorIdx, groups, close]);

  const back = useCallback(() => {
    setStoryIdx((si) => {
      if (si > 0) {
        setLoaded(false);
        setBarKey((k) => k + 1);
        return si - 1;
      }
      setAuthorIdx((ai) => {
        if (ai > 0) {
          setLoaded(false);
          setBarKey((k) => k + 1);
          return ai - 1;
        }
        return ai;
      });
      return 0;
    });
  }, []);

  // Jump straight to the next (dir=1) or previous (dir=-1) AUTHOR, restarting at
  // their first story. This is the horizontal-swipe target: unlike advance/back it
  // skips the rest of the current author's reel. Swiping past the last author closes
  // the viewer; swiping before the first author stays put (matches advance/back ends).
  const jumpAuthor = useCallback((dir: 1 | -1) => {
    setAuthorIdx((ai) => {
      const next = ai + dir;
      if (next < 0) return ai;
      if (next >= groups.length) {
        if (dir === 1) queueMicrotask(close);
        return ai;
      }
      setStoryIdx(0);
      setLoaded(false);
      setBarKey((k) => k + 1);
      return next;
    });
  }, [groups, close]);

  // Record view once per story
  useEffect(() => {
    if (!story) return;
    if (viewedRef.current.has(story.id)) return;
    viewedRef.current.add(story.id);
    getToken().then((bearer) => api.viewStory(bearer, story.id)).catch(() => {});
  }, [story, getToken]);

  // Clear the per-story reply state on story change.
  useEffect(() => {
    setReply('');
    setReplyFocused(false);
    setReplySent(false);
  }, [story?.id]);

  const isVideoStory = story?.kind === 'video';
  const storyOverlays = (story?.mediaRef?.['overlays'] as StoryOverlay[] | undefined) ?? [];
  const videoUrl = isVideoStory && typeof story?.mediaRef?.['url'] === 'string'
    ? (story.mediaRef['url'] as string)
    : null;
  // Server poster frame for video stories (added by the transcode pipeline). Shown until the first
  // real frame paints so there is no black flash and playback feels instant.
  const posterUrl = isVideoStory && typeof story?.mediaRef?.['poster'] === 'string'
    ? (story.mediaRef['poster'] as string)
    : null;

  // expo-video player. The source is memoised so the player is created ONCE per video URL and is
  // not torn down on every re-render. A churned player leaves a stale JS handle whose native
  // object is gone, and any call on it throws NativeSharedObjectNotFoundException (a fatal crash).
  const videoSource = useMemo(
    () => (isVideoStory && videoUrl ? { uri: abs(videoUrl) as string } : null),
    [isVideoStory, videoUrl],
  );
  const videoPlayer = useVideoPlayer(videoSource, (player) => {
    try {
      player.loop = false;
      if (videoSource) player.play();
    } catch {
      /* a transient player error must never crash the viewer */
    }
  });

  // Guarded play/pause. expo-video can release the native player out from under the JS handle
  // (on source change, fast story advance, or unmount). Calling play()/pause() then throws
  // NativeSharedObjectNotFoundException; swallowing it degrades gracefully instead of crashing.
  const safePlay = useCallback(() => {
    try { videoPlayer.play(); } catch { /* native player already released */ }
  }, [videoPlayer]);
  const safePause = useCallback(() => {
    try { videoPlayer.pause(); } catch { /* native player already released */ }
  }, [videoPlayer]);

  // Determine loaded state. Any media (image or video) starts loaded=false and flips true on its
  // REAL readiness signal: images via <Image onLoad>, video via VideoView onFirstFrameRender. Text
  // (no media) is ready immediately. This keeps the progress bar + auto-advance timer from running
  // ahead of the picture (the "video already half way while the frame is still black" symptom).
  useEffect(() => {
    if (!story) { setLoaded(false); return; }
    const url = typeof story.mediaRef?.['url'] === 'string' ? (story.mediaRef['url'] as string) : null;
    setLoaded(!url);
  }, [story, barKey]);

  // First-frame watchdog: if the readiness signal never arrives (slow network, missing callback),
  // start the story anyway after a short delay so the viewer can never wedge on a black screen.
  useEffect(() => {
    if (loaded) return;
    const id = setTimeout(() => setLoaded(true), 2500);
    return () => clearTimeout(id);
  }, [loaded, story?.id, barKey]);

  const handleDelete = () => {
    if (!story) return;
    // Confirm first (every other destructive action in the app does; the bare trash tap
    // deleted on an accidental touch), and on failure STAY OPEN and say so, the story is
    // still live to the audience, so silently closing lied about it being gone.
    Alert.alert(
      tr('Delete story?'),
      tr('This removes it for everyone. This cannot be undone.'),
      [
        { text: tr('Cancel'), style: 'cancel' },
        {
          text: tr('Delete'),
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              const bearer = await getToken();
              await api.deleteStory(bearer, story.id);
            } catch {
              setDeleting(false);
              Alert.alert(tr('Could not delete'), tr('The story is still visible. Check your connection and try again.'));
              return;
            }
            setDeleting(false);
            close();
          },
        },
      ],
    );
  };

  // Post a message to the current story's author as a direct message, carrying the
  // story's context so the recipient's thread renders a "replied to story" card with
  // the emoji or text as the body. Shared by the typed reply and the quick reactions
  // so both ride the exact same path (createConversation + api.sendStoryReply). The
  // thumbnail is the image url (image stories) or the poster (video); text stories
  // have neither and fall back to a placeholder tile in the renderer. Failure is
  // swallowed so a bad send never breaks the viewer. Returns true on success.
  const postStoryMessage = useCallback(async (text: string): Promise<boolean> => {
    if (!text || !group || !story) return false;
    try {
      const bearer = await getToken();
      const conv = await api.createConversation(bearer, {
        type: 'direct',
        memberIdentityIds: [group.authorId],
        skipRequestGate: true,
      });
      const thumbnailUrl =
        story.kind === 'image' && typeof story.mediaRef?.['url'] === 'string'
          ? (story.mediaRef['url'] as string)
          : story.kind === 'video' && typeof story.mediaRef?.['poster'] === 'string'
            ? (story.mediaRef['poster'] as string)
            : undefined;
      const ref: StoryReplyRef = {
        kind: 'story_reply',
        storyId: story.id,
        authorIdentityId: group.authorId,
        authorName: author?.displayName || undefined,
        storyKind: story.kind,
        thumbnailUrl,
        snippet: story.body ? story.body.slice(0, 80) : undefined,
      };
      await api.sendStoryReply(bearer, conv.id, text, ref);
      return true;
    } catch {
      /* swallow; a failed send should not break the viewer */
      return false;
    }
  }, [group, story, author, getToken]);

  // Reply to a story. Sends the typed text to the author exactly like the web
  // sendReply. On success the bar shows "Sent ✓" briefly (web parity).
  const sendReply = async () => {
    const text = reply.trim();
    if (!text || replySending) return;
    setReplySending(true);
    const ok = await postStoryMessage(text);
    if (!mountedRef.current) return;
    if (ok) {
      setReply('');
      setReplySent(true);
      setTimeout(() => { if (mountedRef.current) setReplySent(false); }, 1800);
    } else {
      // The text stays in the bar for retry; without this the spinner just stopped mutely.
      Alert.alert(tr('Could not send reply'), tr('Check your connection and try again.'));
    }
    setReplySending(false);
  };

  // Quick story reaction: send the tapped emoji as an immediate story reply (the
  // emoji IS the body), without opening the keyboard. Fires a light haptic and a
  // brief floating-emoji confirmation. Playback keeps running (a reaction is a
  // glance, not a stop), so no pause is taken here.
  const sendQuickReaction = useCallback((emoji: string) => {
    if (replySending) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    // Send FIRST, confirm after: the floating emoji used to fire unconditionally before the
    // send, telling the user "delivered" even when it failed (offline). The haptic above stays
    // instant; the toast waits one round-trip.
    void postStoryMessage(emoji).then((ok) => {
      if (!mountedRef.current) return;
      if (!ok) {
        Alert.alert(tr('Could not send'), tr('Check your connection and try again.'));
        return;
      }
      // Float the confirmation up over one ramp; the style curve fades it in, holds,
      // then fades it out across the same 0 -> 1 progress (see reactionToastStyle).
      setReactionToast(emoji);
      reactionAnim.value = 0;
      reactionAnim.value = withTiming(1, { duration: 1000, easing: Easing.out(Easing.cubic) });
      setTimeout(() => { if (mountedRef.current) setReactionToast(null); }, 1050);
    });
  }, [replySending, reactionAnim, postStoryMessage]);

  // Open the "Seen by" sheet for the current (own) story: pause playback, then fetch the viewer
  // list and resolve each viewer's profile. RLS only returns rows to the author, so this is the
  // owner's seen-by list. Newest view first (the endpoint already returns it that way).
  const openViews = useCallback(() => {
    if (!story) return;
    setViewsOpen(true);
    setViewsLoading(true);
    setPaused(true);
    if (isVideoStory) safePause();
    void (async () => {
      try {
        const bearer = await getToken();
        const rows = await api.listStoryViews(bearer, story.id);
        if (!mountedRef.current) return;
        setViews(rows);
        const ids = rows.map((r) => r.viewerIdentityId).filter((id) => !profiles.has(id));
        if (ids.length > 0) {
          try {
            const resolved = await api.resolveChatProfiles(bearer, ids);
            if (!mountedRef.current) return;
            setProfiles((prev) => {
              const next = new Map(prev);
              for (const p of resolved) next.set(p.identityId, p);
              return next;
            });
          } catch { /* names fall back to the identity initial */ }
        }
      } catch {
        /* a failed views fetch should never break the viewer; show an empty list */
      } finally {
        if (mountedRef.current) setViewsLoading(false);
      }
    })();
  }, [story, isVideoStory, safePause, getToken, profiles]);

  const closeViews = useCallback(() => {
    setViewsOpen(false);
    setPaused(false);
    if (isVideoStory) safePlay();
  }, [isVideoStory, safePlay]);

  // Axis lock for the pan: 0 = undecided, 1 = horizontal (author change), 2 =
  // vertical (dismiss). Decided once per drag from the dominant translation so the
  // two directions never fight, and a tap (no drag, gesture never activates) still
  // falls through to the Pressable tap zones underneath.
  const dragAxis = useSharedValue(0);

  // While dragging, pause the active story (a fresh frame should not advance under
  // the finger) and pause video; on release, resume. These run on the JS thread via
  // runOnJS from the worklet callbacks.
  const onDragStart = useCallback(() => {
    setPaused(true);
    if (isVideoStory) safePause();
  }, [isVideoStory, safePause]);
  const onDragSettle = useCallback(() => {
    setPaused(false);
    if (isVideoStory) safePlay();
  }, [isVideoStory, safePlay]);

  // One Pan handles both swipe-to-dismiss (vertical) and swipe-to-change-author
  // (horizontal). activeOffsetX/Y means it only claims the touch after a clear
  // drag, so taps and press-hold keep working on the Pressables below. The first
  // few px of movement decide the axis; after that only that axis tracks the finger.
  const panGesture = Gesture.Pan()
    .activeOffsetX([-16, 16])
    .activeOffsetY([-16, 16])
    .onStart(() => {
      dragAxis.value = 0;
      runOnJS(onDragStart)();
    })
    .onUpdate((e) => {
      if (dragAxis.value === 0) {
        // Lock to whichever axis is clearly dominant once past a small deadzone.
        if (Math.abs(e.translationX) > Math.abs(e.translationY) + 6) dragAxis.value = 1;
        else if (Math.abs(e.translationY) > Math.abs(e.translationX) + 6) dragAxis.value = 2;
      }
      if (dragAxis.value === 1) {
        dragX.value = e.translationX;
        dragY.value = 0;
      } else if (dragAxis.value === 2) {
        // Only downward drags dismiss; upward is clamped to rest (the reply / keyboard
        // own that direction). The card tracks the finger 1:1 on the way down.
        dragY.value = Math.max(0, e.translationY);
        dragX.value = 0;
      }
    })
    .onEnd((e) => {
      const axis = dragAxis.value;
      dragAxis.value = 0;
      if (axis === 2) {
        // Vertical: dismiss if pulled past the threshold or flicked down fast.
        if (e.translationY > DISMISS_THRESHOLD || e.velocityY > DISMISS_VELOCITY) {
          dragY.value = withTiming(900, { duration: 200, easing: Easing.in(Easing.cubic) });
          runOnJS(close)();
          return;
        }
        dragY.value = withSpring(0, { damping: 22, stiffness: 240, mass: 0.8 });
        runOnJS(onDragSettle)();
        return;
      }
      if (axis === 1) {
        // Horizontal: jump author. Left (negative) = next, right (positive) = prev.
        const goNext = e.translationX < -AUTHOR_SWIPE_THRESHOLD || e.velocityX < -AUTHOR_SWIPE_VELOCITY;
        const goPrev = e.translationX > AUTHOR_SWIPE_THRESHOLD || e.velocityX > AUTHOR_SWIPE_VELOCITY;
        dragX.value = withSpring(0, { damping: 22, stiffness: 240, mass: 0.8 });
        if (goNext) runOnJS(jumpAuthor)(1);
        else if (goPrev) runOnJS(jumpAuthor)(-1);
        runOnJS(onDragSettle)();
        return;
      }
      // No axis locked (tiny drag): just settle back.
      dragX.value = withSpring(0);
      dragY.value = withSpring(0);
      runOnJS(onDragSettle)();
    });

  // The card follows the finger: translate on the locked axis, plus a subtle scale
  // down as the downward dismiss drag grows (the Instagram feel). The black screen
  // background shows through the shrinking card; rounding its corners past a few px
  // of pull reads as a detached card lifting away.
  const cardStyle = useAnimatedStyle(() => {
    const dismissScale = interpolate(dragY.value, [0, 400], [1, 0.86], Extrapolation.CLAMP);
    return {
      transform: [
        { translateX: dragX.value },
        { translateY: dragY.value },
        { scale: dismissScale },
      ],
      borderRadius: dragY.value > 2 ? 22 : 0,
    };
  });

  // Floating quick-reaction confirmation: the tapped emoji rises and fades.
  const reactionToastStyle = useAnimatedStyle(() => ({
    opacity: interpolate(reactionAnim.value, [0, 0.12, 0.7, 1], [0, 1, 1, 0], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(reactionAnim.value, [0, 1], [0, -100], Extrapolation.CLAMP) },
      { scale: interpolate(reactionAnim.value, [0, 0.35, 1], [0.6, 1.25, 1], Extrapolation.CLAMP) },
    ],
  }));

  if (!group || !story) {
    return (
      <View style={[styles.fill, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }

  const mediaUrl =
    story.kind !== 'text' && typeof story.mediaRef?.['url'] === 'string'
      ? (story.mediaRef['url'] as string)
      : null;

  const topOffset = insets.top + 8;
  // Pause while the reply field is focused, or the seen-by sheet is open (both sit over the media,
  // mirroring the press-hold pause).
  const timerPaused = paused || !loaded || replyFocused || viewsOpen;

  return (
    <View style={styles.fill}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {/* One Pan drives swipe-to-dismiss (vertical) and swipe-to-change-author
          (horizontal). It only activates past an offset, so the tap zones and
          press-hold underneath keep working; a clear drag locks one axis. The
          card (everything but the seen-by sheet) follows the finger and scales as
          it is pulled down, revealing the black screen behind for the IG dismiss. */}
      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={[styles.fill, cardStyle]}
          onLayout={(e) => setOvBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        >

      {/* Background: video, image, or a text story over the ink -> ink-soft gradient. */}
      {isVideoStory && videoUrl ? (
        <>
          <VideoView
            player={videoPlayer}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            nativeControls={false}
            onFirstFrameRender={() => setLoaded(true)}
          />
          {/* Poster covers the black cold-start until the first frame paints. */}
          {!loaded && posterUrl ? (
            <Image
              source={{ uri: abs(posterUrl) }}
              style={StyleSheet.absoluteFill}
              resizeMode="contain"
            />
          ) : null}
        </>
      ) : mediaUrl ? (
        <>
          <Image source={{ uri: abs(mediaUrl) }} style={StyleSheet.absoluteFill} blurRadius={34} resizeMode="cover" />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.25)' }]} />
          <Image
            source={{ uri: abs(mediaUrl) }}
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
          />
        </>
      ) : (
        // Text story: ink -> ink-soft diagonal gradient (web var(--ink) -> var(--ink-soft)).
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <SvgLinearGradient id="textbg" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={t.ink} />
              <Stop offset="1" stopColor={t.inkSoft} />
            </SvgLinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#textbg)" />
        </Svg>
      )}

      {/* Authored text/sticker overlays (item 10b), painted over the media at their saved
          normalized positions. The composer stores these in mediaRef.overlays. */}
      <StoryOverlayLayer overlays={storyOverlays} boxW={ovBox.w} boxH={ovBox.h} />

      {/* Centered body text, for any story that carries one (web renders the body
          centered in the content area with a drop shadow). */}
      {story.body ? (
        <View style={styles.bodyWrap} pointerEvents="none">
          <Text style={styles.storyText}>{story.body}</Text>
        </View>
      ) : null}

      {/* Top scrim: keeps progress bars + author row legible over any media. */}
      <Scrim edge="top" height={topOffset + 96} maxOpacity={0.5} />
      {/* Bottom scrim: anchors the reaction row + reply bar (web from-black/60 to-transparent). */}
      {!mine ? <Scrim edge="bottom" height={insets.bottom + 180} maxOpacity={0.6} /> : null}

      {/* Animated progress bars */}
      <View style={[styles.progressRow, { top: topOffset }]}>
        {group.stories.map((s, i) => {
          const state = i < storyIdx ? 'past' : i === storyIdx ? 'active' : 'future';
          return (
            <AnimatedBar
              key={`${s.id}-${barKey}`}
              state={state}
              paused={timerPaused}
              durationMs={STORY_MS}
              onComplete={state === 'active' ? advance : () => {}}
            />
          );
        })}
      </View>

      {/* Header: circular avatar, name, time, delete (own), close. Mirrors the
          web header row (avatar sm, name font-medium, time cream-50/70). */}
      <View style={[styles.header, { top: topOffset + 14 }]}>
        {author?.avatarUrl ? (
          <Image source={{ uri: abs(author.avatarUrl) }} style={styles.authorAv} resizeMode="cover" />
        ) : (
          <View style={[styles.authorAv, styles.authorAvFallback, { backgroundColor: t.grape }]}>
            <Text style={styles.authorAvText}>
              {author?.displayName?.slice(0, 1).toUpperCase() ?? '?'}
            </Text>
          </View>
        )}
        <Text style={styles.authorName} numberOfLines={1}>
          {mine ? 'Your story' : (author?.displayName ?? '...')}
        </Text>
        <Text style={styles.postedAt}>{relativePosted(story.postedAt)}</Text>
        {mine ? (
          <TouchableOpacity
            onPress={openViews}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            activeOpacity={0.7}
            style={styles.seenPill}
            accessibilityRole="button"
            accessibilityLabel="Seen by"
          >
            <EyeGlyph size={15} color={CREAM} />
            {views.length > 0 ? <Text style={styles.seenCount}>{views.length}</Text> : null}
          </TouchableOpacity>
        ) : null}
        {mine ? (
          <TouchableOpacity
            onPress={() => {
              // Leave the viewer for the composer. Pause first, then REPLACE (not push) so the viewer
              // unmounts and its auto-advance cannot fire close() from under the compose modal. Compose's
              // own back-handling returns to chats, where the rail refetches and shows the new story.
              setPaused(true);
              router.replace('/story/compose' as never);
            }}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Add to story"
          >
            <PlusGlyph size={20} color={CREAM} />
          </TouchableOpacity>
        ) : null}
        {mine ? (
          <TouchableOpacity
            onPress={() => void handleDelete()}
            disabled={deleting}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            activeOpacity={0.7}
          >
            {deleting ? (
              <ActivityIndicator color={CREAM} size="small" />
            ) : (
              <TrashGlyph size={16} color="rgba(255,247,245,0.85)" />
            )}
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          onPress={close}
          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          activeOpacity={0.7}
          style={styles.closeBtn}
        >
          <CloseGlyph size={20} color={CREAM} />
        </TouchableOpacity>
      </View>

      {/* Tap zones (also pause on press-in, resume on press-out). Web uses a
          left-1/3 / right-1/3 split; the center is left free for press-hold. */}
      <View style={[styles.tapRow, { top: topOffset + 56, bottom: insets.bottom + 76 }]}>
        <Pressable
          style={styles.tapSide}
          onPress={back}
          onPressIn={() => { setPaused(true); if (isVideoStory) safePause(); }}
          onPressOut={() => { setPaused(false); if (isVideoStory) safePlay(); }}
          android_ripple={null}
        />
        <Pressable
          style={styles.tapCenter}
          onPressIn={() => { setPaused(true); if (isVideoStory) safePause(); }}
          onPressOut={() => { setPaused(false); if (isVideoStory) safePlay(); }}
          android_ripple={null}
        />
        <Pressable
          style={styles.tapSide}
          onPress={advance}
          onPressIn={() => { setPaused(true); if (isVideoStory) safePause(); }}
          onPressOut={() => { setPaused(false); if (isVideoStory) safePlay(); }}
          android_ripple={null}
        />
      </View>

      {/* Floating quick-reaction confirmation: the tapped emoji rises and fades just
          above the reaction row. Non-interactive, mounted only while a toast is live. */}
      {reactionToast ? (
        <Animated.View style={[styles.reactionToast, { bottom: insets.bottom + 120 }, reactionToastStyle]} pointerEvents="none">
          <Text style={styles.reactionToastEmoji}>{reactionToast}</Text>
        </Animated.View>
      ) : null}

      {/* Quick-reaction row + reply bar (someone else's story only). A row of one-tap
          emoji sits above the translucent rounded input and grape circle send button.
          Tapping an emoji fires it immediately as a story reply (no keyboard). */}
      {!mine ? (
        <View style={[styles.replyDock, { paddingBottom: insets.bottom + 12 }]}>
          {/* Quick-reaction tray (IG-style): the heart toggles it; it floats above the bar. */}
          {showReactions ? (
            <View style={styles.reactionTray}>
              {REACTIONS.map((emoji) => (
                <TouchableOpacity
                  key={emoji}
                  onPress={() => { sendQuickReaction(emoji); setShowReactions(false); }}
                  disabled={replySending}
                  style={styles.reactionBtn}
                  activeOpacity={0.6}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  accessibilityRole="button"
                  accessibilityLabel={`React ${emoji}`}
                >
                  <Text style={styles.reactionEmoji}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          {/* IG-style bar: a rounded "Send message" pill, then heart (reactions) and send (paper plane). */}
          <View style={styles.igBar}>
            <View style={styles.pill}>
              {replySent ? (
                <Text style={styles.sentText}>Sent ✓</Text>
              ) : (
                <TextInput
                  ref={replyInputRef}
                  value={reply}
                  onChangeText={setReply}
                  placeholder="Send message..."
                  placeholderTextColor="rgba(255,247,245,0.7)"
                  style={styles.pillInput}
                  onFocus={() => { setReplyFocused(true); setShowReactions(false); if (isVideoStory) safePause(); }}
                  onBlur={() => { setReplyFocused(false); if (isVideoStory) safePlay(); }}
                  returnKeyType="send"
                  onSubmitEditing={() => void sendReply()}
                />
              )}
            </View>
            <TouchableOpacity
              onPress={() => setShowReactions((s) => !s)}
              style={styles.igIconBtn}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel="React"
            >
              <HeartGlyph size={26} color="#fff" filled={showReactions} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void sendReply()}
              disabled={!reply.trim() || replySending}
              style={[styles.igIconBtn, (!reply.trim() || replySending) && { opacity: 0.4 }]}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel="Send"
            >
              <SendGlyph size={24} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

        </Animated.View>
      </GestureDetector>

      {/* Seen-by sheet (your own story only). A slide-up list of every viewer (avatar, name,
          relative view time), newest first, with the count. Tapping outside or Close dismisses it
          and resumes playback. The delete action stays available in the header behind it. */}
      <Modal
        visible={viewsOpen}
        transparent
        animationType="slide"
        onRequestClose={closeViews}
      >
        <Pressable style={styles.viewsScrim} onPress={closeViews}>
          <Pressable
            style={[styles.viewsSheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 16 }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.viewsHandleWrap}>
              <View style={[styles.viewsHandle, { backgroundColor: t.border }]} />
            </View>
            <Text style={[styles.viewsTitle, { color: t.ink, fontFamily: t.fontDisplay }]}>
              {views.length === 1 ? 'Seen by 1' : `Seen by ${views.length}`}
            </Text>
            {viewsLoading ? (
              <View style={styles.viewsLoading}>
                <ActivityIndicator color={t.primary} />
              </View>
            ) : views.length === 0 ? (
              <Text style={[styles.viewsEmpty, { color: t.fg3 }]}>No views yet.</Text>
            ) : (
              <ScrollView style={styles.viewsList} showsVerticalScrollIndicator={false}>
                {views.map((v) => {
                  const p = profiles.get(v.viewerIdentityId);
                  const initial = (p?.displayName?.slice(0, 1) ?? '?').toUpperCase();
                  return (
                    <View key={v.viewerIdentityId} style={styles.viewerRow}>
                      {p?.avatarUrl ? (
                        <Image source={{ uri: abs(p.avatarUrl) }} style={styles.viewerAv} resizeMode="cover" />
                      ) : (
                        <View style={[styles.viewerAv, styles.viewerAvFallback, { backgroundColor: t.grape }]}>
                          <Text style={styles.viewerAvText}>{initial}</Text>
                        </View>
                      )}
                      <Text style={[styles.viewerName, { color: t.ink }]} numberOfLines={1}>
                        {p?.displayName ?? 'Someone'}
                      </Text>
                      <Text style={[styles.viewerTime, { color: t.fg3 }]}>{relativePosted(v.viewedAt)}</Text>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

// Last-resort JS error boundary so a render error in the viewer shows an escape hatch instead of
// a blank screen. (Native crashes bypass this; the video-player hardening above targets those.)
class StoryErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? <StoryViewerFallback /> : this.props.children;
  }
}

function StoryViewerFallback() {
  const router = useRouter();
  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/chats' as never);
  };
  return (
    <View style={[styles.fill, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
      <Text style={{ color: '#fff', fontFamily: fonts.bodyMedium, fontSize: 15, marginBottom: 16, textAlign: 'center' }}>
        Could not open this story.
      </Text>
      <TouchableOpacity
        onPress={close}
        activeOpacity={0.85}
        style={{ paddingHorizontal: 22, paddingVertical: 10, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)' }}
      >
        <Text style={{ color: '#fff', fontFamily: fonts.bodyMedium, fontSize: 14 }}>Close</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function StoryViewerScreen() {
  return (
    <StoryErrorBoundary>
      <StoryViewerScreenInner />
    </StoryErrorBoundary>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },

  scrimTop: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 5 },
  scrimBottom: { position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 5 },

  progressRow: {
    position: 'absolute', left: 8, right: 8,
    flexDirection: 'row', gap: 4, zIndex: 20,
  },
  header: {
    position: 'absolute', left: 12, right: 12,
    flexDirection: 'row', alignItems: 'center', gap: 8, zIndex: 20,
  },
  // Circular avatar (web Avatar size="sm" is 36px, circular).
  authorAv: {
    width: 36, height: 36, borderRadius: 18,
    borderWidth: 2, borderColor: '#fff',
  },
  authorAvFallback: { alignItems: 'center', justifyContent: 'center' },
  authorAvText: { color: '#fff', fontFamily: fonts.displaySemiBold, fontSize: 14 },
  // Name: web uses Manrope medium; time: cream-50/70.
  authorName: {
    flex: 1, color: CREAM, fontFamily: fonts.bodyMedium, fontSize: 14,
  },
  postedAt: {
    color: 'rgba(255,247,245,0.70)', fontFamily: fonts.body, fontSize: 11,
  },
  closeBtn: { paddingHorizontal: 2 },

  bodyWrap: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36,
    zIndex: 10,
  },
  storyText: {
    color: CREAM, fontSize: 20, fontFamily: fonts.bodyMedium, textAlign: 'center',
    lineHeight: 27, maxWidth: '80%',
    textShadowColor: 'rgba(0,0,0,0.35)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },

  tapRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', zIndex: 10 },
  tapSide: { flex: 1, height: '100%' },
  tapCenter: { flex: 1, height: '100%' },

  // Bottom dock: quick-reaction row stacked above the reply bar (someone else's story).
  replyDock: {
    position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 30,
    paddingTop: 8,
  },
  // Quick-reaction row: six one-tap emoji, evenly spread above the input.
  reactionRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    paddingHorizontal: 14, paddingBottom: 10,
  },
  reactionBtn: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  reactionEmoji: { fontSize: 24, lineHeight: 28 },
  // Floating "Sent" confirmation emoji (rises + fades on tap).
  reactionToast: {
    position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 40,
  },
  reactionToastEmoji: { fontSize: 56, lineHeight: 64 },
  // Reply bar row (inside the dock).
  replyBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12,
  },
  replyInput: {
    flex: 1, color: CREAM, fontSize: 14, fontFamily: fonts.body,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.30)',
    paddingHorizontal: 16,
    paddingVertical: Platform.OS === 'ios' ? 10 : 6,
  },
  replySendBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  sentText: {
    flex: 1, textAlign: 'center', color: CREAM, fontSize: 14,
    fontFamily: fonts.bodyMedium, paddingVertical: 10,
  },

  // IG-style bottom bar: a rounded "Send message" pill on the left, then heart / send.
  igBar: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12,
  },
  pill: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.55)',
    paddingHorizontal: 18,
    minHeight: 44, justifyContent: 'center',
  },
  pillInput: {
    color: CREAM, fontSize: 15, fontFamily: fonts.body,
    paddingVertical: Platform.OS === 'ios' ? 0 : 2,
  },
  igIconBtn: {
    width: 40, height: 44, alignItems: 'center', justifyContent: 'center',
  },
  // Quick-reaction tray floated above the bar (toggled by the heart).
  reactionTray: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    marginHorizontal: 14, marginBottom: 12,
    paddingVertical: 8, paddingHorizontal: 6,
    borderRadius: 28,
    backgroundColor: 'rgba(30,20,30,0.55)',
  },

  // "Seen by N" pill in the header (your own story).
  seenPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 2 },
  seenCount: { color: CREAM, fontFamily: fonts.bodyBold, fontSize: 13 },

  // Seen-by bottom sheet.
  viewsScrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  viewsSheet: {
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 18, paddingTop: 8, maxHeight: '70%',
  },
  viewsHandleWrap: { alignItems: 'center', paddingVertical: 6 },
  viewsHandle: { width: 40, height: 4, borderRadius: 2 },
  viewsTitle: { fontSize: 18, marginTop: 4, marginBottom: 12 },
  viewsLoading: { paddingVertical: 36, alignItems: 'center' },
  viewsEmpty: { fontSize: 14, fontFamily: fonts.body, paddingVertical: 28, textAlign: 'center' },
  viewsList: {},
  viewerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  viewerAv: { width: 40, height: 40, borderRadius: 20 },
  viewerAvFallback: { alignItems: 'center', justifyContent: 'center' },
  viewerAvText: { color: '#fff', fontFamily: fonts.displaySemiBold, fontSize: 15 },
  viewerName: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 15 },
  viewerTime: { fontFamily: fonts.body, fontSize: 12.5 },
});
