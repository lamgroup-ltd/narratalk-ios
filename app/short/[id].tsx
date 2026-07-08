/**
 * Immersive full-screen vertical short player (the Reels/Shorts engine).
 *
 * A full-bleed VERTICAL pager (FlatList, pagingEnabled, each page = one screen height) of shorts,
 * one per screen. The route param `id` is the moment to open at; we fetch the feed, keep only
 * video/short moments, and scroll to that index on open.
 *
 * Per page:
 *   - The active page's video plays automatically WITH SOUND, loops, single-tap toggles play/pause,
 *     the server poster covers cold start (mirrors the moment-lightbox LightboxVideo handling).
 *   - Only the active page (plus the immediately-next page, mounted muted+paused for instant swipe)
 *     holds a live player. Every other page renders just its poster, so the decoder/battery cost stays
 *     bounded no matter how long the feed is.
 *   - A right-side engagement RAIL: author avatar, Like (tap toggles; long-press reveals the 7-emoji
 *     reaction picker), Comment (opens the comments bottom sheet over the playing video), Share
 *     (Send to chat / Add to your story / OS share), Save. Counts shown.
 *   - Caption + author handle bottom-left (expandable on tap).
 *   - A mute/unmute speaker toggle (defaults to sound ON; the choice persists for the session).
 *   - A thin progress scrubber at the bottom (draggable to seek), driven by the player's timeUpdate.
 *   - View count: recordMomentView fires once per moment per session when it becomes active; the
 *     count renders when the server provides it.
 *
 * Player lifecycle is deliberately conservative: there is a known NativeSharedObjectNotFound class of
 * crashes when many expo-video players churn, so every play/pause/seek is wrapped in try/catch and we
 * never keep more than two players alive (active + next).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  Pressable,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  Dimensions,
  Animated,
  PanResponder,
  Share,
  Alert,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';
import Svg, { Path, Defs, LinearGradient as SvgLinearGradient, Stop, Rect } from 'react-native-svg';
import { VideoView, useVideoPlayer, type VideoPlayer } from 'expo-video';
import { useEvent } from 'expo';

import { useApiToken } from '../../src/lib/auth';
import {
  api,
  mediaUrl,
  type MomentDto,
  type ChatProfileDto,
  type MomentReactionType,
  type SharedMomentRef,
} from '../../src/lib/api';
import { useTheme, fonts, radii, type Theme } from '../../src/theme';
import { t, getLocale } from '../../src/lib/i18n';
import { MomentCommentsSheet } from '../../src/components/MomentCommentsSheet';
import ForwardModal from '../components/ForwardModal';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

// Session-scoped mute preference: the speaker toggle persists across page mounts (and across opening
// the player again) for the life of the JS session. Defaults to sound ON (the immersive player is the
// one surface that plays audio by default).
const sessionMuted = { current: false };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

function Av({ profile, id, size = 44 }: { profile?: ChatProfileDto; id: string; size?: number }) {
  const color = AV_COLORS[hashIndex(id, AV_COLORS.length)] ?? '#C9A0DE';
  if (profile?.avatarUrl) {
    return <Image source={{ uri: mediaUrl(profile.avatarUrl) }} style={{ width: size, height: size, borderRadius: size / 2 }} />;
  }
  const initial = ((profile?.displayName || '?')[0] ?? '?').toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontFamily: fonts.bodyBold, fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

/** A moment is a "short" for this player if it is typed short, or its first (only) media is a video. */
function isShortMoment(m: MomentDto): boolean {
  if (m.type === 'short') return true;
  const first = m.media?.[0];
  return !!first?.isVideo;
}

/** Compact play-count label, e.g. 1.2K / 3.4M. */
function viewLabel(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}K`;
  return String(n);
}

const REACTION_EMOJI: Record<MomentReactionType, string> = {
  like: '👍', heart: '❤️', congrats: '🎉',
  haha: '😂', surprised: '😮', sad: '😢', angry: '😠',
};
const REACTION_ORDER: MomentReactionType[] = ['like', 'heart', 'congrats', 'haha', 'surprised', 'sad', 'angry'];

const DOUBLE_TAP_MS = 300;
/** Distinguishes a single tap (fired after a short delay) from a double tap. Mirrors moment/[id]. */
function useTapHandler(onSingle: () => void, onDouble: () => void) {
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return () => {
    const now = Date.now();
    if (now - last.current < DOUBLE_TAP_MS) {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      last.current = 0;
      onDouble();
    } else {
      last.current = now;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { onSingle(); timer.current = null; }, DOUBLE_TAP_MS);
    }
  };
}

// ---------------------------------------------------------------------------
// ShortVideo -- the per-page video. A live player is mounted only when `mounted`
// is true (the active page + the immediately-next page). The next page is mounted
// muted + paused so the first frame is decoded and the swipe is instant; the active
// page plays with the session mute setting. Single-tap toggles play/pause.
// ---------------------------------------------------------------------------

function ShortVideo({
  url,
  poster,
  active,
  mounted,
  muted,
  onProgress,
  onPlayerRef,
  onDoubleLike,
}: {
  url: string;
  poster?: string;
  active: boolean;
  mounted: boolean;
  muted: boolean;
  onProgress?: (current: number, duration: number) => void;
  /** Surfaces the live player up to the page (for scrubber seeking); null when the page unmounts. */
  onPlayerRef?: (p: VideoPlayer | null) => void;
  onDoubleLike: () => void;
}) {
  const posterUri = poster ? mediaUrl(poster) : undefined;
  const src = mediaUrl(url) ?? null;

  // Poster-only fallback for pages outside the mounted window: no decoder at all.
  if (!mounted) {
    return (
      <View style={styles.page}>
        {posterUri ? (
          <Image source={{ uri: posterUri }} style={styles.media} resizeMode="contain" />
        ) : (
          <View style={[styles.media, { backgroundColor: '#111' }]} />
        )}
      </View>
    );
  }
  return (
    <MountedShortVideo
      src={src}
      posterUri={posterUri}
      active={active}
      muted={muted}
      onProgress={onProgress}
      onPlayerRef={onPlayerRef}
      onDoubleLike={onDoubleLike}
    />
  );
}

function MountedShortVideo({
  src,
  posterUri,
  active,
  muted,
  onProgress,
  onPlayerRef,
  onDoubleLike,
}: {
  src: string | null;
  posterUri?: string;
  active: boolean;
  muted: boolean;
  onProgress?: (current: number, duration: number) => void;
  onPlayerRef?: (p: VideoPlayer | null) => void;
  onDoubleLike: () => void;
}) {
  const [paused, setPaused] = useState(false);
  const [firstFrame, setFirstFrame] = useState(false);
  const player = useVideoPlayer(src, (p) => {
    p.loop = true;
    p.muted = true; // starts muted; the active-page effect unmutes per the session setting
  });
  // Mirror the REAL native playing state so the big play button can never sit over a playing video.
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

  // Surface the live player to the page so the scrubber can seek it. Register while this is the active
  // page; null it otherwise (and on unmount) so the page never holds a stale handle.
  useEffect(() => {
    if (active) onPlayerRef?.(player);
    else onPlayerRef?.(null);
    return () => onPlayerRef?.(null);
  }, [active, player, onPlayerRef]);

  // Drive play/pause + mute off active state. The next (preload) page stays paused + muted.
  useEffect(() => {
    try {
      player.muted = active ? muted : true;
      if (active && !paused) player.play();
      else player.pause();
    } catch {
      /* native player may be mid-release; ignore */
    }
  }, [active, paused, muted, player]);

  // Reset to poster when the page leaves, and rewind so re-entry starts clean.
  useEffect(() => {
    if (!active) {
      setFirstFrame(false);
      setPaused(false);
      try { player.currentTime = 0; } catch { /* released */ }
    }
  }, [active, player]);

  // Progress: emit currentTime/duration only while active (the scrubber tracks the active page).
  useEffect(() => {
    if (!active || !onProgress) return;
    try { player.timeUpdateEventInterval = 0.25; } catch { /* released */ }
    const sub = player.addListener('timeUpdate', ({ currentTime }) => {
      let dur = 0;
      try { dur = player.duration; } catch { /* released */ }
      onProgress(currentTime, dur);
    });
    return () => { try { sub.remove(); } catch { /* already removed */ } };
  }, [active, player, onProgress]);

  const onTap = useTapHandler(() => setPaused((v) => !v), onDoubleLike);

  return (
    <Pressable style={styles.page} onPress={onTap}>
      <VideoView
        player={player}
        style={styles.media}
        contentFit="contain"
        nativeControls={false}
        onFirstFrameRender={() => setFirstFrame(true)}
      />
      {/* Server poster covers the black cold-start until the first frame paints. */}
      {!firstFrame && posterUri ? (
        <Image source={{ uri: posterUri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
      ) : null}
      {/* Big play button only once the picture is up AND the video is genuinely paused (active page). */}
      {active && firstFrame && !isPlaying ? (
        <View style={styles.playOverlay} pointerEvents="none">
          <View style={styles.playCircle}>
            <PlayIcon color="#fff" size={34} />
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

// Top + bottom darkening gradients so white controls stay legible over any media.
function Scrim() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <SvgLinearGradient id="shTop" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity="0.4" />
            <Stop offset="1" stopColor="#000" stopOpacity="0" />
          </SvgLinearGradient>
          <SvgLinearGradient id="shBot" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity="0" />
            <Stop offset="1" stopColor="#000" stopOpacity="0.66" />
          </SvgLinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height={150} fill="url(#shTop)" />
        <Rect x="0" y={SCREEN_H - 300} width="100%" height={300} fill="url(#shBot)" />
      </Svg>
    </View>
  );
}

// One item in the right-side rail: a white icon + optional count below.
function RailButton({ onPress, count, children }: { onPress: () => void; count?: number; children: React.ReactNode }) {
  return (
    <TouchableOpacity style={styles.railBtn} onPress={onPress} activeOpacity={0.7} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
      <View style={styles.railIconWrap}>{children}</View>
      {count != null && count > 0 ? <Text style={styles.railCount}>{viewLabel(count)}</Text> : null}
    </TouchableOpacity>
  );
}

// The floating 7-emoji reaction picker (long-press the Like rail button).
function ReactionPicker({ current, onPick, style }: {
  current?: MomentReactionType;
  onPick: (type: MomentReactionType) => void;
  style?: object;
}) {
  return (
    <View style={[styles.picker, style]}>
      {REACTION_ORDER.map((type) => {
        const selected = current === type;
        return (
          <TouchableOpacity
            key={type}
            onPress={() => onPick(type)}
            activeOpacity={0.7}
            style={[styles.pickerItem, selected && styles.pickerItemOn]}
            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
            accessibilityRole="button"
            accessibilityLabel={type}
          >
            <Text style={styles.pickerEmoji}>{REACTION_EMOJI[type]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// A slim, draggable-to-seek progress bar pinned just above the bottom safe area.
function Scrubber({ current, duration, insetBottom, onSeek }: {
  current: number;
  duration: number;
  insetBottom: number;
  onSeek: (sec: number) => void;
}) {
  const [trackW, setTrackW] = useState(SCREEN_W);
  const [dragFrac, setDragFrac] = useState<number | null>(null);
  const trackWRef = useRef(SCREEN_W);
  trackWRef.current = trackW;
  const durRef = useRef(duration);
  durRef.current = duration;

  const fracFromX = (x: number) => Math.max(0, Math.min(1, x / Math.max(1, trackWRef.current)));
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => setDragFrac(fracFromX(e.nativeEvent.locationX)),
      onPanResponderMove: (e) => setDragFrac(fracFromX(e.nativeEvent.locationX)),
      onPanResponderRelease: (e) => {
        const f = fracFromX(e.nativeEvent.locationX);
        setDragFrac(null);
        if (durRef.current > 0) onSeek(f * durRef.current);
      },
      onPanResponderTerminate: () => setDragFrac(null),
    }),
  ).current;

  const playFrac = duration > 0 ? Math.max(0, Math.min(1, current / duration)) : 0;
  const frac = dragFrac ?? playFrac;
  const dragging = dragFrac !== null;

  return (
    <View
      style={[styles.scrubWrap, { bottom: insetBottom + 2 }]}
      onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
      {...pan.panHandlers}
    >
      {/* Bigger invisible hit area; the visible bar is thin. */}
      <View style={[styles.scrubTrack, dragging && styles.scrubTrackActive]}>
        <View style={[styles.scrubFill, { width: `${frac * 100}%` }]} />
      </View>
      {dragging ? <View style={[styles.scrubKnob, { left: `${frac * 100}%` }]} pointerEvents="none" /> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// ShortPage -- one full-screen short with its video + overlay rail + meta.
// ---------------------------------------------------------------------------

function ShortPage({
  post,
  authorProfile,
  active,
  mounted,
  muted,
  insets,
  th,
  onToggleMute,
  onToggleLike,
  onReact,
  onToggleSave,
  onComment,
  onShare,
  onClose,
}: {
  post: MomentDto;
  authorProfile?: ChatProfileDto;
  active: boolean;
  mounted: boolean;
  muted: boolean;
  insets: EdgeInsets;
  th: Theme;
  onToggleMute: () => void;
  onToggleLike: () => void;
  onReact: (type: MomentReactionType) => void;
  onToggleSave: () => void;
  onComment: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const first = post.media?.[0];
  const [pickerOpen, setPickerOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [progress, setProgress] = useState({ current: 0, duration: 0 });
  const playerRef = useRef<VideoPlayer | null>(null);

  // Heart burst on double-tap-like.
  const burstScale = useRef(new Animated.Value(0)).current;
  const burstOpacity = useRef(new Animated.Value(0)).current;
  const playBurst = useCallback(() => {
    burstScale.setValue(0.4);
    burstOpacity.setValue(1);
    Animated.parallel([
      Animated.spring(burstScale, { toValue: 1, friction: 4, useNativeDriver: true }),
      Animated.sequence([
        Animated.delay(380),
        Animated.timing(burstOpacity, { toValue: 0, duration: 360, useNativeDriver: true }),
      ]),
    ]).start();
  }, [burstScale, burstOpacity]);
  const onDoubleLike = useCallback(() => {
    if (!post.liked) onToggleLike();
    playBurst();
  }, [post.liked, onToggleLike, playBurst]);

  // Collapse the picker whenever this page goes inactive.
  useEffect(() => { if (!active) setPickerOpen(false); }, [active]);

  const onProgress = useCallback((current: number, duration: number) => {
    setProgress({ current, duration });
  }, []);

  // ShortVideo owns the expo-video player; it surfaces the live player here (onPlayerRef) while this
  // page is active, so the scrubber can seek it. The handle is nulled when the page goes inactive.
  const registerPlayer = useCallback((p: VideoPlayer | null) => { playerRef.current = p; }, []);
  const onSeek = useCallback((sec: number) => {
    const p = playerRef.current;
    if (!p) return;
    try {
      p.currentTime = sec;
      // Reflect the seek immediately so the bar does not snap back before the next timeUpdate.
      setProgress((prev) => ({ ...prev, current: sec }));
    } catch { /* released */ }
  }, []);

  return (
    <View style={styles.pageRoot}>
      <ShortVideo
        url={first?.url ?? ''}
        poster={first?.poster}
        active={active}
        mounted={mounted}
        muted={muted}
        onProgress={onProgress}
        onPlayerRef={registerPlayer}
        onDoubleLike={onDoubleLike}
      />

      <Scrim />

      {/* Center heart burst (double-tap-to-like) */}
      <Animated.View
        style={[styles.burst, { opacity: burstOpacity, transform: [{ scale: burstScale }] }]}
        pointerEvents="none"
      >
        <HeartIcon filled color="#fff" size={108} />
      </Animated.View>

      {/* Close (top-left) */}
      <TouchableOpacity
        style={[styles.close, { top: insets.top + 8 }]}
        onPress={onClose}
        activeOpacity={0.85}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel={t('Close')}
      >
        <CloseIcon color="#fff" size={22} />
      </TouchableOpacity>

      {/* Mute / unmute (top-right) */}
      <TouchableOpacity
        style={[styles.mute, { top: insets.top + 8 }]}
        onPress={onToggleMute}
        activeOpacity={0.85}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel={muted ? t('Unmute') : t('Mute')}
      >
        {muted ? <MutedIcon color="#fff" size={20} /> : <SpeakerIcon color="#fff" size={20} />}
      </TouchableOpacity>

      {/* Floating reaction picker, anchored above the Like rail button. */}
      {pickerOpen ? (
        <ReactionPicker
          current={post.myReaction}
          onPick={(type) => { onReact(type); setPickerOpen(false); }}
          style={{ position: 'absolute', right: 6, bottom: insets.bottom + 150 + 44 }}
        />
      ) : null}

      {/* Right action rail */}
      <View style={[styles.rail, { bottom: insets.bottom + 70 }]}>
        {/* Author avatar opens nothing here (the moment author is shown bottom-left); it anchors the rail. */}
        <View style={styles.railAvatar}>
          <Av profile={authorProfile} id={post.authorIdentityId} size={46} />
        </View>
        <TouchableOpacity
          style={styles.railBtn}
          onPress={() => {
            if (pickerOpen) { setPickerOpen(false); return; }
            if (post.myReaction) onReact(post.myReaction);
            else onToggleLike();
          }}
          onLongPress={() => setPickerOpen(true)}
          delayLongPress={250}
          activeOpacity={0.7}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        >
          <View style={styles.railIconWrap}>
            {post.myReaction && !post.liked ? (
              <Text style={{ fontSize: 32 }}>{REACTION_EMOJI[post.myReaction]}</Text>
            ) : (
              <HeartIcon filled={post.liked} color={post.liked ? th.coral : '#fff'} size={32} />
            )}
          </View>
          {post.likeCount > 0 ? <Text style={styles.railCount}>{viewLabel(post.likeCount)}</Text> : null}
        </TouchableOpacity>
        <RailButton onPress={onComment} count={post.commentCount}>
          <CommentIcon color="#fff" size={31} />
        </RailButton>
        <RailButton onPress={onShare}>
          <ShareIcon color="#fff" size={30} />
        </RailButton>
        <RailButton onPress={onToggleSave}>
          <BookmarkIcon filled={post.saved} color={post.saved ? th.sun : '#fff'} size={30} />
        </RailButton>
      </View>

      {/* Author + caption + views, bottom-left (clear of the rail). Tap the caption to expand. */}
      <View style={[styles.meta, { bottom: insets.bottom + 64 }]}>
        <View style={styles.authorRow}>
          <Text style={styles.authorName} numberOfLines={1}>
            {authorProfile?.displayName ?? 'Someone'}
          </Text>
          {post.viewCount != null ? (
            <Text style={styles.views}>{`  ·  ${viewLabel(post.viewCount)} ${t('views')}`}</Text>
          ) : null}
        </View>
        {post.caption ? (
          <TouchableOpacity activeOpacity={0.85} onPress={() => setExpanded((v) => !v)}>
            <Text style={styles.caption} numberOfLines={expanded ? undefined : 2}>
              {post.caption}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Progress scrubber (draggable to seek) */}
      <Scrubber
        current={progress.current}
        duration={progress.duration}
        insetBottom={insets.bottom}
        onSeek={onSeek}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function ShortPlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [bearer, setBearer] = useState('');
  const [shorts, setShorts] = useState<MomentDto[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(sessionMuted.current);
  const [targetLang, setTargetLang] = useState(getLocale());
  const [autoTranslate, setAutoTranslate] = useState(true);
  // Comments sheet (floats over the playing short).
  const [commentsOpen, setCommentsOpen] = useState(false);
  // Share menu / "Send to chat" picker + "Add to your story" guard.
  const [sharePickerOpen, setSharePickerOpen] = useState(false);
  const [addingToStory, setAddingToStory] = useState(false);

  const listRef = useRef<FlatList<MomentDto>>(null);
  const didInitialScroll = useRef(false);
  // View dedup: each moment fires recordMomentView at most once per session.
  const viewedRef = useRef<Set<string>>(new Set());

  const resolveProfiles = useCallback(async (tok: string, ids: string[]) => {
    setProfiles((prev) => {
      const missing = ids.filter((i) => !prev.has(i));
      if (!missing.length) return prev;
      void (async () => {
        const rows = await api.resolveChatProfiles(tok, missing).catch(() => []);
        if (!rows.length) return;
        setProfiles((cur) => {
          const next = new Map(cur);
          for (const p of rows) next.set(p.identityId, p);
          return next;
        });
      })();
      return prev;
    });
  }, []);

  // Fetch the feed, keep only shorts, and remember where the start id lands.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        if (!alive) return;
        setBearer(tok);

        const prefs = await api.getPreferences(tok).catch(() => null);
        if (prefs) {
          if (prefs.preferredLanguage) setTargetLang(prefs.preferredLanguage);
          setAutoTranslate(prefs.autoTranslate ?? true);
        }

        const feed = await api.listMomentsFeed(tok, { limit: 60 });
        if (!alive) return;
        let list = feed.filter(isShortMoment);

        // Make sure the requested moment is present and first-reachable even if it is not in this
        // page of the feed (deep-linked from a tile). If missing, fetch it directly and prepend.
        if (id && !list.some((m) => m.id === id)) {
          const direct = await api.getMoment(tok, id).catch(() => null);
          if (direct && isShortMoment(direct)) list = [direct, ...list.filter((m) => m.id !== direct.id)];
        }

        setShorts(list);
        setLoading(false);

        const startIdx = id ? Math.max(0, list.findIndex((m) => m.id === id)) : 0;
        setActiveIndex(startIdx);

        const ids = Array.from(new Set(list.map((m) => m.authorIdentityId)));
        await resolveProfiles(tok, ids);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : 'Could not load shorts.');
        setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [id, getToken, resolveProfiles]);

  // Fire a (deduped, best-effort) view when a short becomes active, and reflect any returned count.
  const recordView = useCallback((moment: MomentDto) => {
    if (viewedRef.current.has(moment.id)) return;
    viewedRef.current.add(moment.id);
    void (async () => {
      try {
        const tok = bearer || (await getToken());
        const r = await api.recordMomentView(tok, moment.id);
        if (r?.viewCount != null) {
          setShorts((prev) => prev.map((m) => (m.id === moment.id ? { ...m, viewCount: r.viewCount } : m)));
        }
      } catch {
        /* best-effort: a missing endpoint (older server) must never disrupt playback */
      }
    })();
  }, [bearer, getToken]);

  // Record the view for whichever short is currently active.
  useEffect(() => {
    const cur = shorts[activeIndex];
    if (cur) recordView(cur);
  }, [activeIndex, shorts, recordView]);

  const onMomentumEnd = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.y / SCREEN_H);
    if (i !== activeIndex) setActiveIndex(i);
  }, [activeIndex]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      sessionMuted.current = next;
      return next;
    });
  }, []);

  // --- Optimistic engagement actions (mirror moment/[id]) ---

  const patch = useCallback((momentId: string, fn: (m: MomentDto) => MomentDto) => {
    setShorts((prev) => prev.map((m) => (m.id === momentId ? fn(m) : m)));
  }, []);

  const toggleLike = useCallback((post: MomentDto) => {
    const newLiked = !post.liked;
    patch(post.id, (m) => ({ ...m, liked: newLiked, likeCount: newLiked ? m.likeCount + 1 : m.likeCount - 1 }));
    void (async () => {
      try {
        const tok = bearer || (await getToken());
        if (newLiked) await api.likeMoment(tok, post.id);
        else await api.unlikeMoment(tok, post.id);
      } catch {
        patch(post.id, (m) => ({ ...m, liked: !newLiked, likeCount: newLiked ? m.likeCount - 1 : m.likeCount + 1 }));
      }
    })();
  }, [bearer, getToken, patch]);

  const react = useCallback((post: MomentDto, type: MomentReactionType) => {
    const clearing = post.myReaction === type;
    const hadContribution = post.liked || !!post.myReaction;
    const willContribute = !clearing;
    const delta = (willContribute ? 1 : 0) - (hadContribution ? 1 : 0);
    const prev = post;
    patch(post.id, (m) => ({
      ...m,
      myReaction: clearing ? undefined : type,
      liked: false,
      likeCount: Math.max(0, m.likeCount + delta),
    }));
    void (async () => {
      try {
        const tok = bearer || (await getToken());
        await api.reactMoment(tok, post.id, clearing ? null : type);
      } catch {
        patch(post.id, () => prev);
      }
    })();
  }, [bearer, getToken, patch]);

  const toggleSave = useCallback((post: MomentDto) => {
    const newSaved = !post.saved;
    patch(post.id, (m) => ({ ...m, saved: newSaved }));
    void (async () => {
      try {
        const tok = bearer || (await getToken());
        if (newSaved) await api.saveMoment(tok, post.id);
        else await api.unsaveMoment(tok, post.id);
      } catch {
        patch(post.id, (m) => ({ ...m, saved: !newSaved }));
      }
    })();
  }, [bearer, getToken, patch]);

  // --- Share (Send to chat / Add to your story / OS share), mirrors moment/[id] ---

  const activePost = shorts[activeIndex];

  const shareToConversations = useCallback(async (conversationIds: string[]): Promise<void> => {
    const post = activePost;
    if (!post) return;
    const tok = bearer || (await getToken());
    const ref: SharedMomentRef = {
      kind: 'shared_moment',
      momentId: post.id,
      authorIdentityId: post.authorIdentityId,
      authorName: undefined,
      momentType: post.type,
      posterUrl: post.media?.[0]?.poster ?? post.media?.[0]?.url,
      caption: post.caption ? post.caption.slice(0, 80) : undefined,
    };
    await Promise.all(conversationIds.map((cid) => api.sendSharedMoment(tok, cid, ref)));
  }, [activePost, bearer, getToken]);

  const addToStory = useCallback(async () => {
    const post = activePost;
    if (!post || addingToStory) return;
    const first = post.media?.[0];
    if (!first?.url) return;
    setAddingToStory(true);
    try {
      const tok = bearer || (await getToken());
      await api.createStory(tok, {
        kind: first.isVideo ? 'video' : 'image',
        mediaRef: { url: first.url },
        body: post.caption || undefined,
        audienceKind: 'everyone',
      });
    } catch {
      /* swallow; the alert below only confirms success paths */
    } finally {
      setAddingToStory(false);
    }
  }, [activePost, addingToStory, bearer, getToken]);

  const openShareMenu = useCallback(() => {
    const post = activePost;
    if (!post) return;
    // Reuse the OS Alert action sheet (same pattern as moment/[id] openShareMenu).
    Alert.alert(
      t('Share moment'),
      undefined,
      [
        { text: t('Send to chat'), onPress: () => setSharePickerOpen(true) },
        { text: t('Add to your story'), onPress: () => void addToStory() },
        {
          text: t('Share via…'),
          onPress: () => {
            void Share.share({
              message: post.caption ? `${post.caption}\n\nShared from NarraTalk` : 'Check out this short on NarraTalk',
            }).catch(() => undefined);
          },
        },
        { text: t('Cancel'), style: 'cancel' },
      ],
      { cancelable: true },
    );
  }, [activePost, addToStory]);

  const renderItem = useCallback(({ item, index }: { item: MomentDto; index: number }) => {
    const active = index === activeIndex;
    // Mount a live player only for the active page and the immediately-next page (preload).
    const mounted = index === activeIndex || index === activeIndex + 1;
    return (
      <ShortPage
        post={item}
        authorProfile={profiles.get(item.authorIdentityId)}
        active={active}
        mounted={mounted}
        muted={muted}
        insets={insets}
        th={th}
        onToggleMute={toggleMute}
        onToggleLike={() => toggleLike(item)}
        onReact={(type) => react(item, type)}
        onToggleSave={() => toggleSave(item)}
        onComment={() => setCommentsOpen(true)}
        onShare={openShareMenu}
        onClose={() => { if (router.canGoBack()) router.back(); }}
      />
    );
  }, [activeIndex, profiles, muted, insets, th, toggleMute, toggleLike, react, toggleSave, openShareMenu, router]);

  const getItemLayout = useMemo(
    () => (_: ArrayLike<MomentDto> | null | undefined, index: number) => ({ length: SCREEN_H, offset: SCREEN_H * index, index }),
    [],
  );

  if (loading) {
    return (
      <View style={styles.root}>
        <ActivityIndicator color="#fff" size="large" />
      </View>
    );
  }
  if (error || shorts.length === 0) {
    return (
      <View style={styles.root}>
        <Text style={styles.emptyText}>{error ?? t('No shorts to play yet.')}</Text>
        <TouchableOpacity onPress={() => { if (router.canGoBack()) router.back(); }} style={styles.emptyBtn} activeOpacity={0.85}>
          <Text style={styles.emptyBtnText}>{t('Close')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const startIdx = id ? Math.max(0, shorts.findIndex((m) => m.id === id)) : 0;

  return (
    <View style={styles.root}>
      <FlatList
        ref={listRef}
        data={shorts}
        keyExtractor={(m) => m.id}
        renderItem={renderItem}
        extraData={`${activeIndex}:${muted}`}
        pagingEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={SCREEN_H}
        snapToAlignment="start"
        decelerationRate="fast"
        disableIntervalMomentum
        initialScrollIndex={startIdx}
        getItemLayout={getItemLayout}
        onMomentumScrollEnd={onMomentumEnd}
        // Keep the window tight (>1 so the next page can preload) to protect the decoder.
        windowSize={3}
        maxToRenderPerBatch={2}
        initialNumToRender={2}
        removeClippedSubviews
        onScrollToIndexFailed={(info) => {
          // Defensive: if the start index is not laid out yet, retry after a tick.
          if (didInitialScroll.current) return;
          setTimeout(() => {
            try {
              listRef.current?.scrollToIndex({ index: info.index, animated: false });
              didInitialScroll.current = true;
            } catch { /* ignore */ }
          }, 80);
        }}
      />

      {/* Comments bottom sheet -- floats over the still-playing short. */}
      {activePost ? (
        <MomentCommentsSheet
          visible={commentsOpen}
          momentId={activePost.id}
          bearer={bearer}
          targetLang={targetLang}
          autoTranslate={autoTranslate}
          authorIdentityId={activePost.authorIdentityId}
          onClose={() => setCommentsOpen(false)}
          onPosted={() => patch(activePost.id, (m) => ({ ...m, commentCount: m.commentCount + 1 }))}
        />
      ) : null}

      {/* "Send to chat" conversation picker (a ForwardModal in share mode). */}
      <ForwardModal
        visible={sharePickerOpen}
        source={null}
        currentConversationId=""
        onClose={() => setSharePickerOpen(false)}
        onShare={shareToConversations}
        title={t('Send to chat')}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Icons (inline SVG, no native dep)
// ---------------------------------------------------------------------------

function HeartIcon({ filled, color, size }: { filled: boolean; color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : 'none'} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
    </Svg>
  );
}
function CommentIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </Svg>
  );
}
function PlayIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
      <Path d="M5 3l14 9-14 9V3z" />
    </Svg>
  );
}
function CloseIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}
function BookmarkIcon({ filled, color, size }: { filled: boolean; color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : 'none'} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </Svg>
  );
}
function ShareIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M22 2 11 13" />
      <Path d="M22 2 15 22l-4-9-9-4 20-7z" />
    </Svg>
  );
}
function SpeakerIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M11 5 6 9H2v6h4l5 4V5z" />
      <Path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14" />
    </Svg>
  );
}
function MutedIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M11 5 6 9H2v6h4l5 4V5z" />
      <Path d="M23 9l-6 6M17 9l6 6" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: 'rgba(255,255,255,0.85)', fontFamily: fonts.body, fontSize: 15, marginBottom: 18, paddingHorizontal: 32, textAlign: 'center' },
  emptyBtn: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: radii.pill, paddingHorizontal: 22, paddingVertical: 10 },
  emptyBtnText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 14 },

  pageRoot: { width: SCREEN_W, height: SCREEN_H, backgroundColor: '#000' },
  page: { width: SCREEN_W, height: SCREEN_H, alignItems: 'center', justifyContent: 'center' },
  media: { width: SCREEN_W, height: '100%' },

  playOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  playCircle: {
    width: 76, height: 76, borderRadius: 38,
    backgroundColor: 'rgba(0,0,0,0.42)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 4,
  },
  burst: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },

  close: {
    position: 'absolute', left: 14,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.32)',
    alignItems: 'center', justifyContent: 'center',
  },
  mute: {
    position: 'absolute', right: 14,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.32)',
    alignItems: 'center', justifyContent: 'center',
  },

  rail: { position: 'absolute', right: 8, alignItems: 'center', gap: 20 },
  railAvatar: { marginBottom: 2, borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', borderRadius: 25 },
  railBtn: { alignItems: 'center', gap: 4, paddingHorizontal: 6 },
  railIconWrap: { alignItems: 'center', justifyContent: 'center' },
  railCount: {
    color: '#fff', fontSize: 12.5, fontFamily: fonts.bodyExtraBold,
    textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },

  meta: { position: 'absolute', left: 14, right: 78 },
  authorRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  authorName: {
    color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 15, flexShrink: 1,
    textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },
  views: {
    color: 'rgba(255,255,255,0.85)', fontFamily: fonts.bodyBold, fontSize: 12.5,
    textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },
  caption: {
    color: 'rgba(255,255,255,0.96)', fontFamily: fonts.body, fontSize: 14, lineHeight: 19,
    textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },

  // Floating reaction picker
  picker: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 6, paddingVertical: 5, gap: 2, borderRadius: radii.pill,
    backgroundColor: 'rgba(30,24,38,0.92)',
  },
  pickerItem: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  pickerItemOn: { backgroundColor: 'rgba(255,255,255,0.18)' },
  pickerEmoji: { fontSize: 24 },

  // Progress scrubber (slim, draggable)
  scrubWrap: { position: 'absolute', left: 0, right: 0, height: 24, justifyContent: 'center', paddingHorizontal: 0 },
  scrubTrack: { height: 3, backgroundColor: 'rgba(255,255,255,0.28)', overflow: 'hidden' },
  scrubTrackActive: { height: 5 },
  scrubFill: { height: '100%', backgroundColor: '#fff' },
  scrubKnob: {
    position: 'absolute', width: 12, height: 12, borderRadius: 6, backgroundColor: '#fff',
    marginLeft: -6, top: 6,
    shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
  },
});
