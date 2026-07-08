/**
 * Moment detail screen (the "Moment View").
 *
 * Visual: reskinned to the moments-board design language. The media renders as a
 * Facebook-style collage (1 to 5+ tiles, arranged by count, with a +N overlay on
 * the last tile when there are more), with an author pin and a caption translate
 * toggle, followed by a reaction row and a nested comment thread with speech-bubble
 * comments and indented replies, then a pinned "Add a flutter…" composer with a
 * round grape send button. Fredoka heading + Manrope body, grape / blush / mint
 * accents.
 *
 * Behavior is unchanged:
 *   - Caption translates via translateInbound (seamless, "show original" on tap)
 *   - Comment bodies translate the same way
 *   - Nested comments: flat list from GET /v1/moments/:id/comments,
 *     client nests by parentCommentId (same as web nestComments)
 *   - Like / unlike via POST /DELETE /v1/moments/:id/like
 *   - Add a comment via POST /v1/moments/:id/comments
 *   - Multi-media: tap any collage tile to open a full-screen swipeable lightbox
 *     (horizontal pager) at that tile; videos play in the lightbox
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DeviceEventEmitter,
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Pressable,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Modal,
  FlatList,
  Dimensions,
  Animated,
  PanResponder,
  Share,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
// expo-image: decodes at rendered size + memory-disk cache (same pattern as Avatar).
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';
import Svg, { Path, Defs, LinearGradient as SvgLinearGradient, Stop, Rect } from 'react-native-svg';
import { VideoView, useVideoPlayer, type VideoPlayer } from 'expo-video';
import { useEvent } from 'expo';

import { useApiToken } from '../../src/lib/auth';
import { MomentCommentsSheet } from '../../src/components/MomentCommentsSheet';
import {
  api,
  mediaUrl,
  type MomentDto,
  type MomentCommentDto,
  type ChatProfileDto,
  type MomentReactionType,
  type SharedMomentRef,
} from '../../src/lib/api';
import { useTheme, fonts, radii, shadows } from '../../src/theme';
import { t, getLocale } from '../../src/lib/i18n';
import { translateInbound, languageLabel } from '../../src/lib/translation';
import ForwardModal from '../components/ForwardModal';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 604800)}w`;
}

function firstName(name: string): string {
  return (name || '').trim().split(/\s+/)[0] || name || 'Someone';
}

/**
 * Parse a moment's aspectRatio (a CSS-style "W / H" string, e.g. "5 / 4") into a
 * numeric width/height ratio for a single-tile collage. Falls back to 4:3.
 */
function aspectRatioValue(ratio?: string): number {
  if (ratio) {
    const parts = ratio.split('/').map((p) => parseFloat(p.trim()));
    if (parts.length === 2 && parts[0]! > 0 && parts[1]! > 0) return parts[0]! / parts[1]!;
  }
  return 4 / 3;
}

const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

function Av({ profile, id, size = 32 }: { profile?: ChatProfileDto; id: string; size?: number }) {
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

// Butterfly glyph for the "Translated" tag and brand flourish.
function FlitNode({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M11 12C7.5 6.5 1.5 7.5 2.4 12c.6 4.6 6.6 3.8 8.6 0Z" fill={color} />
      <Path d="M13 12c3.5-5.5 9.5-4.5 8.6 0-.6 4.6-6.6 3.8-8.6 0Z" fill={color} />
    </Svg>
  );
}

// Nested comments: mirrors web nestComments()
interface CommentNode extends MomentCommentDto {
  replies: MomentCommentDto[];
}
function nestComments(flat: MomentCommentDto[]): CommentNode[] {
  const roots: CommentNode[] = [];
  const byId = new Map<string, CommentNode>();
  for (const c of flat) byId.set(c.id, { ...c, replies: [] });
  for (const c of flat) {
    const node = byId.get(c.id)!;
    if (c.parentCommentId && byId.has(c.parentCommentId)) {
      byId.get(c.parentCommentId)!.replies.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

const REACTION_EMOJI: Record<MomentReactionType, string> = {
  like: '👍', heart: '❤️', congrats: '🎉',
  haha: '😂', surprised: '😮', sad: '😢', angry: '😠',
};

const REACTION_ORDER: MomentReactionType[] = ['like', 'heart', 'congrats', 'haha', 'surprised', 'sad', 'angry'];

// ---------------------------------------------------------------------------
// ReactionPicker -- a floating row of the 7 emoji. Shown on long-press of a Like
// affordance. Tapping an emoji sets that reaction; tapping the already-selected
// one clears it (handled by the parent via react(type) / react(null)). Mirrors
// the chat reaction-row look (a rounded pill of emoji with the current one lit).
// ---------------------------------------------------------------------------

function ReactionPicker({
  current,
  onPick,
  style,
  bg,
  selectedBg,
}: {
  current?: MomentReactionType;
  onPick: (type: MomentReactionType) => void;
  style?: StyleProp<ViewStyle>;
  bg: string;
  selectedBg: string;
}) {
  return (
    <View style={[reactionStyles.row, { backgroundColor: bg }, style]}>
      {REACTION_ORDER.map((type) => {
        const selected = current === type;
        return (
          <TouchableOpacity
            key={type}
            onPress={() => onPick(type)}
            activeOpacity={0.7}
            style={[reactionStyles.item, selected && { backgroundColor: selectedBg }]}
            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
            accessibilityRole="button"
            accessibilityLabel={type}
          >
            <Text style={reactionStyles.emoji}>{REACTION_EMOJI[type]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// TranslatedText: auto-translate + "show original" tap
// ---------------------------------------------------------------------------

function TranslatedText({
  text,
  senderId,
  bearer,
  targetLang,
  autoTranslate,
  style,
  tagColor,
  tagBg,
}: {
  text: string;
  senderId: string;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  style?: object;
  tagColor: string;
  tagBg: string;
}) {
  const [translated, setTranslated] = useState<string | null>(null);
  const [sourceLang, setSourceLang] = useState<string | undefined>(undefined);
  const [showOrig, setShowOrig] = useState(false);

  useEffect(() => {
    setTranslated(null);
    setSourceLang(undefined);
    setShowOrig(false);
    if (!autoTranslate || !text.trim() || !targetLang || !bearer) return;
    let cancelled = false;
    void (async () => {
      const r = await translateInbound(bearer, text, targetLang, senderId);
      if (cancelled || !r || r.sameLanguage) return;
      setTranslated(r.translatedText);
      setSourceLang(r.sourceLanguage);
    })();
    return () => { cancelled = true; };
  }, [bearer, text, senderId, targetLang, autoTranslate]);

  const shown = translated && !showOrig ? translated : text;
  return (
    <View>
      <Text style={style}>{shown}</Text>
      {translated && (
        <TouchableOpacity onPress={() => setShowOrig((v) => !v)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
          <View style={[detailStyles.tag, { backgroundColor: tagBg }]}>
            <FlitNode size={11} color={tagColor} />
            <Text style={[detailStyles.tagText, { color: tagColor }]}>
              {showOrig ? t('Show translation') : `${t('Translated')} · ${languageLabel(sourceLang ?? '')}`}
            </Text>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// CommentRow -- speech bubble with rounded-square top-left corner
// ---------------------------------------------------------------------------

function CommentRow({
  comment,
  profile,
  bearer,
  targetLang,
  autoTranslate,
  onReply,
  isReply = false,
  th,
}: {
  comment: MomentCommentDto;
  profile?: ChatProfileDto;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  onReply: (c: MomentCommentDto) => void;
  isReply?: boolean;
  th: ReturnType<typeof useTheme>;
}) {
  return (
    <View style={[detailStyles.commentRow, isReply && detailStyles.commentRowReply]}>
      <Av profile={profile} id={comment.authorIdentityId} size={isReply ? 24 : 28} />
      <View style={detailStyles.commentBubbleWrap}>
        <View style={[detailStyles.commentBubble, { backgroundColor: th.surfaceSunken }]}>
          <Text style={[detailStyles.commentAuthor, { color: th.ink }]}>
            {firstName(profile?.displayName ?? 'Someone')}
            <Text style={{ color: th.fg3, fontFamily: fonts.body }}>  {ago(comment.createdAt)}</Text>
          </Text>
          <TranslatedText
            text={comment.body}
            senderId={comment.authorIdentityId}
            bearer={bearer}
            targetLang={targetLang}
            autoTranslate={autoTranslate}
            style={[detailStyles.commentBody, { color: th.fg1 }]}
            tagColor={th.mint}
            tagBg={th.mintSoft}
          />
        </View>
        {!isReply && (
          <TouchableOpacity onPress={() => onReply(comment)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
            <Text style={[detailStyles.replyBtn, { color: th.grape }]}>{t('Reply')}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Collage -- Facebook-style media grid (mirrors the web .fl-collage geometry)
//
// Arranged by count:
//   1  single tile (media ratio, or 4:3)
//   2  two equal tiles side by side
//   3  one large tile (left, full height) + two stacked on the right
//   4  2x2 grid
//   5+ 2x2 grid showing the first 4, with a "+N" overlay on the 4th tile
// Tapping any tile opens the lightbox at that tile's index. Video tiles show a
// small play badge. Every URL is absolutized through mediaUrl().
// ---------------------------------------------------------------------------

const COLLAGE_GAP = 3;

function MediaTile({
  m,
  ink,
  style,
  moreCount,
  onPress,
}: {
  m: { url: string; isVideo?: boolean; poster?: string };
  ink: string;
  style: StyleProp<ViewStyle>;
  moreCount?: number;
  onPress: () => void;
}) {
  const poster = m.poster ? mediaUrl(m.poster) : undefined;
  const src = mediaUrl(m.url);
  return (
    <TouchableOpacity style={style} activeOpacity={0.9} onPress={onPress}>
      {m.isVideo ? (
        // Video tile: show the server poster frame when present, else a soft
        // ink wash, with a small play badge over it. The clip itself plays in
        // the lightbox (tiles never load video).
        poster ? (
          <Image source={{ uri: poster }} style={collageStyles.fill} contentFit="cover" cachePolicy="memory-disk" />
        ) : (
          <View style={[collageStyles.fill, { backgroundColor: ink }]} />
        )
      ) : src ? (
        <Image source={{ uri: src }} style={collageStyles.fill} contentFit="cover" cachePolicy="memory-disk" />
      ) : (
        <View style={[collageStyles.fill, { backgroundColor: ink }]} />
      )}
      {m.isVideo && (
        <View style={collageStyles.playBadge} pointerEvents="none">
          <PlayIcon color="#4A3A55" size={16} />
        </View>
      )}
      {moreCount ? (
        <View style={collageStyles.moreOverlay} pointerEvents="none">
          <Text style={collageStyles.moreText}>+{moreCount}</Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

function Collage({
  media,
  ratio,
  th,
  onPick,
  pin,
}: {
  media: MomentDto['media'];
  ratio: number;
  th: ReturnType<typeof useTheme>;
  onPick: (index: number) => void;
  pin?: React.ReactNode;
}) {
  const n = media.length;
  if (n === 0) return null;
  const extra = n > 4 ? n - 4 : 0;

  const tile = (i: number, style: StyleProp<ViewStyle>, moreCount?: number) => (
    <MediaTile key={i} m={media[i]!} ink={th.ink} style={style} moreCount={moreCount} onPress={() => onPick(i)} />
  );

  // Per-photo aspect (W/H). Tall photos (ratio < ~0.92) count as portrait; square and wider
  // count as landscape. The collage geometry then follows the photos' orientations, Facebook
  // style, instead of cropping everything into a fixed grid.
  const ar = (i: number) => aspectRatioValue(media[i]?.ratio);
  const portrait = (i: number) => ar(i) < 0.92;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  let inner: React.ReactNode;
  if (n === 1) {
    // One photo keeps its own shape, clamped so extreme panoramas / tall shots stay sane.
    inner = (
      <View style={[collageStyles.row, { aspectRatio: clamp(ratio, 0.6, 1.91) }]}>
        {tile(0, collageStyles.flex1)}
      </View>
    );
  } else if (n === 2) {
    if (portrait(0) && portrait(1)) {
      // Two portraits: side by side in a taller frame so neither is cropped to a square.
      inner = (
        <View style={[collageStyles.row, { aspectRatio: 1.4 }]}>
          {tile(0, [collageStyles.flex1, collageStyles.gapR])}
          {tile(1, collageStyles.flex1)}
        </View>
      );
    } else if (!portrait(0) && !portrait(1)) {
      // Two landscapes: stacked, each full width and wide.
      inner = (
        <View style={[collageStyles.col, { aspectRatio: 0.86 }]}>
          {tile(0, [collageStyles.flex1, collageStyles.gapB])}
          {tile(1, collageStyles.flex1)}
        </View>
      );
    } else {
      // Mixed orientation: side by side.
      inner = (
        <View style={[collageStyles.row, { aspectRatio: 1.7 }]}>
          {tile(0, [collageStyles.flex1, collageStyles.gapR])}
          {tile(1, collageStyles.flex1)}
        </View>
      );
    }
  } else if (n === 3) {
    if (!portrait(0)) {
      // Landscape hero on top (full width) + two side by side below.
      inner = (
        <View style={[collageStyles.col, { aspectRatio: 1.2 }]}>
          {tile(0, [collageStyles.flexLarge, collageStyles.gapB])}
          <View style={[collageStyles.row, collageStyles.flex1]}>
            {tile(1, [collageStyles.flex1, collageStyles.gapR])}
            {tile(2, collageStyles.flex1)}
          </View>
        </View>
      );
    } else {
      // Portrait hero on the left (full height) + two stacked on the right.
      inner = (
        <View style={[collageStyles.row, { aspectRatio: 1.3 }]}>
          {tile(0, [collageStyles.flexLarge, collageStyles.gapR])}
          <View style={collageStyles.flex1}>
            {tile(1, [collageStyles.flex1, collageStyles.gapB])}
            {tile(2, collageStyles.flex1)}
          </View>
        </View>
      );
    }
  } else {
    // 4 and 5+ share the 2x2 grid; the 4th tile carries the +N overlay when 5+
    inner = (
      <View style={[collageStyles.col, { aspectRatio: 1 }]}>
        <View style={[collageStyles.row, collageStyles.flex1, collageStyles.gapB]}>
          {tile(0, [collageStyles.flex1, collageStyles.gapR])}
          {tile(1, collageStyles.flex1)}
        </View>
        <View style={[collageStyles.row, collageStyles.flex1]}>
          {tile(2, [collageStyles.flex1, collageStyles.gapR])}
          {tile(3, collageStyles.flex1, extra || undefined)}
        </View>
      </View>
    );
  }

  return (
    <View style={collageStyles.wrap}>
      <View style={[collageStyles.clip, shadows.md]}>
        {inner}
        {/* author pin overlays the collage, matching the old hero pin */}
        {pin}
      </View>
    </View>
  );
}

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

// ---------------------------------------------------------------------------
// Lightbox -- an Instagram-style full-screen player. A black, horizontally
// swipeable pager over all of a moment's media, with an Instagram Reels-style
// overlay on top: a right-side action rail (Like, Comment, Save, Share), the
// author + caption bottom-left, and a keyboard-aware "Add a comment…" bar at
// the bottom. Double-tap anywhere on the media to like (with a heart burst);
// single-tap a video to play/pause. Like and Save are optimistic and reflect
// the parent's post state. Top + bottom gradient scrims keep the overlay
// legible over any media (rendered with react-native-svg, the OTA-safe path).
// ---------------------------------------------------------------------------

const DOUBLE_TAP_MS = 300;

/** A tap handler that distinguishes a single tap (fired after a short delay) from a double tap. */
function useTapHandler(onSingle: () => void, onDouble: () => void) {
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return () => {
    const now = Date.now();
    if (now - last.current < DOUBLE_TAP_MS) {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      last.current = 0;
      onDouble();
    } else {
      last.current = now;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        onSingle();
        timer.current = null;
      }, DOUBLE_TAP_MS);
    }
  };
}

function LightboxVideo({
  url,
  poster,
  active,
  muted,
  onProgress,
  onPlayerRef,
  onDoubleLike,
}: {
  url: string;
  poster?: string;
  active: boolean;
  muted: boolean;
  /** currentTime / duration in seconds, emitted while active (drives the scrubber). */
  onProgress?: (current: number, duration: number) => void;
  /** Surfaces the live player up to the Lightbox (for scrubber seeking); null on unmount. */
  onPlayerRef?: (p: VideoPlayer | null) => void;
  onDoubleLike: () => void;
}) {
  const [paused, setPaused] = useState(false);
  const [firstFrame, setFirstFrame] = useState(false);
  const player = useVideoPlayer(mediaUrl(url) ?? null, (p) => {
    p.loop = true;
    p.muted = true; // starts muted; the active effect applies the toggle below
  });
  // Mirror the REAL native playing state. The big play button is driven off this, so it can never
  // sit on top of a video that is actually playing (the reported bug: the optimistic `paused` flag
  // drifted from the player). expo-video emits 'playingChange'.
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  useEffect(() => {
    try {
      player.muted = active ? muted : true;
      if (active && !paused) player.play();
      else player.pause();
    } catch {
      /* native player may be mid-release; ignore */
    }
  }, [active, paused, muted, player]);
  // Show the poster again next time this page is re-entered.
  useEffect(() => {
    if (!active) setFirstFrame(false);
  }, [active]);
  // Surface the player to the Lightbox while active so the scrubber can seek it.
  useEffect(() => {
    if (active) onPlayerRef?.(player);
    else onPlayerRef?.(null);
    return () => onPlayerRef?.(null);
  }, [active, player, onPlayerRef]);
  // Progress events while active.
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
  const posterUri = poster ? mediaUrl(poster) : undefined;
  return (
    <Pressable style={collageStyles.lbPage} onPress={onTap}>
      <VideoView
        player={player}
        style={collageStyles.lbMedia}
        contentFit="contain"
        nativeControls={false}
        onFirstFrameRender={() => setFirstFrame(true)}
      />
      {/* Server poster covers the black cold-start until the first frame actually paints. */}
      {!firstFrame && posterUri ? (
        <Image
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="contain" cachePolicy="memory-disk"
        />
      ) : null}
      {/* Big play button only once the picture is up AND the video is genuinely not playing. */}
      {firstFrame && !isPlaying ? (
        <View style={collageStyles.lbPlayOverlay} pointerEvents="none">
          <View style={collageStyles.lbPlayCircle}>
            <PlayIcon color="#fff" size={34} />
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

function LightboxPhoto({ url, onDoubleLike }: { url: string; onDoubleLike: () => void }) {
  const onTap = useTapHandler(() => {}, onDoubleLike);
  return (
    <Pressable style={collageStyles.lbPage} onPress={onTap}>
      <Image source={{ uri: mediaUrl(url) }} style={collageStyles.lbMedia} contentFit="contain" cachePolicy="memory-disk" />
    </Pressable>
  );
}

// Top + bottom darkening gradients so white controls stay legible over any media.
function LbScrim() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <SvgLinearGradient id="lbTopScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity="0.45" />
            <Stop offset="1" stopColor="#000" stopOpacity="0" />
          </SvgLinearGradient>
          <SvgLinearGradient id="lbBotScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity="0" />
            <Stop offset="1" stopColor="#000" stopOpacity="0.72" />
          </SvgLinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height={150} fill="url(#lbTopScrim)" />
        <Rect x="0" y={SCREEN_H - 320} width="100%" height={320} fill="url(#lbBotScrim)" />
      </Svg>
    </View>
  );
}

// One item in the right-side action rail: a white icon, an optional count below it.
function RailButton({
  onPress,
  count,
  children,
}: {
  onPress: () => void;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <TouchableOpacity style={collageStyles.railBtn} onPress={onPress} activeOpacity={0.7} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
      <View style={collageStyles.railIconWrap}>{children}</View>
      {count != null && count > 0 ? <Text style={collageStyles.railCount}>{count}</Text> : null}
    </TouchableOpacity>
  );
}

// Session-scoped mute for the lightbox video player. The speaker toggle persists across reopen for
// the life of the JS session. Defaults to sound ON.
const lbMuted = { current: false };

// A slim, draggable-to-seek progress bar pinned just above the bottom comment bar in the lightbox.
function LbScrubber({ current, duration, bottom, onSeek }: {
  current: number;
  duration: number;
  bottom: number;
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
      style={[collageStyles.lbScrubWrap, { bottom }]}
      onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
      {...pan.panHandlers}
    >
      <View style={[collageStyles.lbScrubTrack, dragging && collageStyles.lbScrubTrackActive]}>
        <View style={[collageStyles.lbScrubFill, { width: `${frac * 100}%` }]} />
      </View>
      {dragging ? <View style={[collageStyles.lbScrubKnob, { left: `${frac * 100}%` }]} pointerEvents="none" /> : null}
    </View>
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

function Lightbox({
  media,
  startIndex,
  insets,
  post,
  authorProfile,
  th,
  onClose,
  onToggleLike,
  onReact,
  onToggleSave,
  onComment,
  onShare,
  bearer,
  targetLang,
  autoTranslate,
  onCommentPosted,
}: {
  media: MomentDto['media'];
  startIndex: number;
  insets: EdgeInsets;
  post: MomentDto;
  authorProfile?: ChatProfileDto;
  th: ReturnType<typeof useTheme>;
  onClose: () => void;
  onToggleLike: () => void;
  /** Set or clear (when re-picking the current one) an emotion reaction. */
  onReact: (type: MomentReactionType) => void;
  onToggleSave: () => void;
  /** Posts a comment; resolves true on success so the input can clear. */
  onComment: (body: string) => Promise<boolean>;
  /** Opens the share menu (Send to chat / Add to your story / OS share). */
  onShare: () => void;
  /** Translation context for the comments sheet. */
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  /** Fired when the comments sheet posts a comment, so the host bumps its commentCount. */
  onCommentPosted: () => void;
}) {
  const [page, setPage] = useState(startIndex);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // Long-press the Like rail button to reveal the 7-emoji reaction picker.
  const [pickerOpen, setPickerOpen] = useState(false);
  // Mute toggle (session-persistent) + scrubber progress + a handle to the active video player.
  const [muted, setMuted] = useState(lbMuted.current);
  const [progress, setProgress] = useState({ current: 0, duration: 0 });
  const playerRef = useRef<VideoPlayer | null>(null);
  // Comments bottom sheet (slides up over the still-playing media).
  const [commentsOpen, setCommentsOpen] = useState(false);
  const listRef = useRef<FlatList<MomentDto['media'][number]>>(null);
  const inputRef = useRef<TextInput>(null);

  const currentIsVideo = !!media[page]?.isVideo;
  const toggleMute = useCallback(() => {
    setMuted((m) => { const next = !m; lbMuted.current = next; return next; });
  }, []);
  const registerPlayer = useCallback((p: VideoPlayer | null) => { playerRef.current = p; }, []);
  const onProgress = useCallback((current: number, duration: number) => {
    setProgress({ current, duration });
  }, []);
  const onSeek = useCallback((sec: number) => {
    const p = playerRef.current;
    if (!p) return;
    try { p.currentTime = sec; setProgress((prev) => ({ ...prev, current: sec })); } catch { /* released */ }
  }, []);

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

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / SCREEN_W);
    if (i !== page) setPage(i);
  };

  const submit = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    const ok = await onComment(body);
    if (ok) setDraft('');
    setSending(false);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={collageStyles.lbRoot}>
        <FlatList
          ref={listRef}
          data={media}
          keyExtractor={(_, i) => String(i)}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={startIndex}
          getItemLayout={(_, i) => ({ length: SCREEN_W, offset: SCREEN_W * i, index: i })}
          onMomentumScrollEnd={onScroll}
          renderItem={({ item, index }) =>
            item.isVideo ? (
              <LightboxVideo
                url={item.url}
                poster={item.poster}
                active={index === page}
                muted={muted}
                onProgress={index === page ? onProgress : undefined}
                onPlayerRef={index === page ? registerPlayer : undefined}
                onDoubleLike={onDoubleLike}
              />
            ) : (
              <LightboxPhoto url={item.url} onDoubleLike={onDoubleLike} />
            )
          }
        />

        {/* Darkening gradients for control legibility */}
        <LbScrim />

        {/* Center heart burst (double-tap-to-like) */}
        <Animated.View
          style={[collageStyles.lbBurst, { opacity: burstOpacity, transform: [{ scale: burstScale }] }]}
          pointerEvents="none"
        >
          <HeartIcon filled color="#fff" size={108} />
        </Animated.View>

        {/* Page dots for multi-media */}
        {media.length > 1 && (
          <View style={[collageStyles.lbDots, { top: insets.top + 18 }]} pointerEvents="none">
            {media.map((_, i) => (
              <View key={i} style={[collageStyles.lbDot, i === page && collageStyles.lbDotOn]} />
            ))}
          </View>
        )}

        {/* Close */}
        <TouchableOpacity
          style={[collageStyles.lbClose, { top: insets.top + 8 }]}
          onPress={onClose}
          activeOpacity={0.85}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={t('Close')}
        >
          <CloseIcon color="#fff" size={20} />
        </TouchableOpacity>

        {/* Mute / unmute -- only meaningful on a video page. */}
        {currentIsVideo ? (
          <TouchableOpacity
            style={[collageStyles.lbMute, { top: insets.top + 8 }]}
            onPress={toggleMute}
            activeOpacity={0.85}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel={muted ? t('Unmute') : t('Mute')}
          >
            {muted ? <MutedIcon color="#fff" size={18} /> : <SpeakerIcon color="#fff" size={18} />}
          </TouchableOpacity>
        ) : null}

        {/* Floating 7-emoji picker for the rail, anchored to the right above the Like button. */}
        {pickerOpen ? (
          <ReactionPicker
            current={post.myReaction}
            onPick={(type) => { onReact(type); setPickerOpen(false); }}
            style={[collageStyles.railPicker, { bottom: insets.bottom + 88 + 44 }]}
            bg="rgba(30,24,38,0.92)"
            selectedBg="rgba(255,255,255,0.18)"
          />
        ) : null}

        {/* Right action rail: Like / Comment / Save / Share */}
        <View style={[collageStyles.rail, { bottom: insets.bottom + 88 }]}>
          <TouchableOpacity
            style={collageStyles.railBtn}
            onPress={() => {
              if (pickerOpen) { setPickerOpen(false); return; }
              // A set reaction clears on a plain tap; otherwise toggle the binary like.
              if (post.myReaction) onReact(post.myReaction);
              else onToggleLike();
            }}
            onLongPress={() => setPickerOpen(true)}
            delayLongPress={250}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <View style={collageStyles.railIconWrap}>
              {post.myReaction && !post.liked ? (
                <Text style={{ fontSize: 30 }}>{REACTION_EMOJI[post.myReaction]}</Text>
              ) : (
                <HeartIcon filled={post.liked} color={post.liked ? th.coral : '#fff'} size={30} />
              )}
            </View>
            {post.likeCount > 0 ? <Text style={collageStyles.railCount}>{post.likeCount}</Text> : null}
          </TouchableOpacity>
          <RailButton onPress={() => setCommentsOpen(true)} count={post.commentCount}>
            <CommentIcon color="#fff" size={29} />
          </RailButton>
          <RailButton onPress={onToggleSave}>
            <BookmarkIcon filled={post.saved} color={post.saved ? th.sun : '#fff'} size={28} />
          </RailButton>
          <RailButton onPress={onShare}>
            <ShareIcon color="#fff" size={28} />
          </RailButton>
        </View>

        {/* Author + caption, bottom-left (clear of the rail) */}
        <View style={[collageStyles.lbMeta, { bottom: insets.bottom + 72 }]} pointerEvents="none">
          <View style={collageStyles.lbAuthorRow}>
            <Av profile={authorProfile} id={post.authorIdentityId} size={30} />
            <Text style={collageStyles.lbAuthorName} numberOfLines={1}>
              {authorProfile?.displayName ?? 'Someone'}
            </Text>
          </View>
          {post.caption ? (
            <Text style={collageStyles.lbCaption} numberOfLines={2}>
              {post.caption}
            </Text>
          ) : null}
        </View>

        {/* Thin progress scrubber, just above the comment bar, on video pages only. */}
        {currentIsVideo ? (
          <LbScrubber
            current={progress.current}
            duration={progress.duration}
            bottom={insets.bottom + 60}
            onSeek={onSeek}
          />
        ) : null}

        {/* Keyboard-aware comment bar pinned to the bottom */}
        <KeyboardAvoidingView
          style={collageStyles.lbCommentKav}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          pointerEvents="box-none"
        >
          <View style={[collageStyles.lbCommentBar, { paddingBottom: insets.bottom + 8 }]}>
            <TextInput
              ref={inputRef}
              style={collageStyles.lbCommentInput}
              placeholder={t('Add a comment…')}
              placeholderTextColor="rgba(255,255,255,0.6)"
              value={draft}
              onChangeText={setDraft}
              multiline
              maxLength={1000}
              returnKeyType="send"
              onSubmitEditing={() => void submit()}
            />
            <TouchableOpacity
              onPress={() => void submit()}
              disabled={!draft.trim() || sending}
              style={collageStyles.lbCommentSend}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              {sending ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <SendIcon color={draft.trim() ? '#fff' : 'rgba(255,255,255,0.45)'} size={20} />
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>

        {/* Comments bottom sheet -- slides up OVER the playing media (the video keeps playing behind
            it). Opened by the Comment rail button. Reuses the shared MomentCommentsSheet. */}
        <MomentCommentsSheet
          visible={commentsOpen}
          momentId={post.id}
          bearer={bearer}
          targetLang={targetLang}
          autoTranslate={autoTranslate}
          authorIdentityId={post.authorIdentityId}
          onClose={() => setCommentsOpen(false)}
          onPosted={onCommentPosted}
        />
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export default function MomentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [bearer, setBearer] = useState('');
  const [post, setPost] = useState<MomentDto | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [comments, setComments] = useState<MomentCommentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<MomentCommentDto | null>(null);
  const [targetLang, setTargetLang] = useState(getLocale());
  const [autoTranslate, setAutoTranslate] = useState(true);
  // Lightbox: null = closed, otherwise the index of the media to open at.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // In-page reaction picker (long-press the Like pill). The lightbox has its own local picker.
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  // Content-to-messaging bridge: the "Send to chat" conversation picker (a ForwardModal in
  // share mode) and the "Add to your story" in-flight guard.
  const [sharePickerOpen, setSharePickerOpen] = useState(false);
  const [addingToStory, setAddingToStory] = useState(false);
  const inputRef = useRef<TextInput>(null);

  const resolveProfiles = useCallback(async (tok: string, ids: string[]) => {
    const missing = ids.filter((i) => !profiles.has(i));
    if (!missing.length) return;
    const rows = await api.resolveChatProfiles(tok, missing).catch(() => []);
    setProfiles((prev) => {
      const next = new Map(prev);
      for (const p of rows) next.set(p.identityId, p);
      return next;
    });
  }, [profiles]);

  // Load the moment and comments
  useEffect(() => {
    if (!id) return;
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

        const [m, cmts, me] = await Promise.all([
          api.getMoment(tok, id),
          api.listMomentComments(tok, id),
          api.whoami(tok).catch(() => null),
        ]);
        if (!alive) return;
        setPost(m);
        setComments(cmts);
        if (me) setMyId(me.identityId);
        setLoading(false);
        setCommentsLoading(false);

        const ids = Array.from(new Set([
          m.authorIdentityId,
          ...cmts.map((c) => c.authorIdentityId),
        ]));
        await resolveProfiles(tok, ids);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : 'Could not load moment.');
        setLoading(false);
        setCommentsLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [id, getToken]);

  // Delete my own moment (author-only on the server). Confirm first, then soft-delete and leave the
  // viewer; the feed drops it on its next load.
  const handleDeleteMoment = useCallback(() => {
    if (!post) return;
    Alert.alert(t('Delete moment?'), t('This cannot be undone.'), [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Delete'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              const tok = bearer || (await getToken());
              await api.deleteMoment(tok, post.id);
              DeviceEventEmitter.emit('moment:deleted', post.id);
              router.back();
            } catch {
              Alert.alert(t('Delete moment'), t('Could not delete this moment. Try again.'));
            }
          })();
        },
      },
    ]);
  }, [post, bearer, getToken, router]);

  const toggleLike = () => {
    if (!post) return;
    const newLiked = !post.liked;
    setPost({
      ...post,
      liked: newLiked,
      likeCount: newLiked ? post.likeCount + 1 : post.likeCount - 1,
    });
    void (async () => {
      try {
        const tok = bearer || await getToken();
        if (newLiked) await api.likeMoment(tok, post.id);
        else await api.unlikeMoment(tok, post.id);
      } catch {
        // revert
        setPost((p) => p ? { ...p, liked: !newLiked, likeCount: newLiked ? p.likeCount - 1 : p.likeCount + 1 } : p);
      }
    })();
  };

  // Set or clear an emotion reaction (the 7-type picker). Optimistic with revert. The backend's
  // likeCount counts all reactions+likes; my contribution is 1 when I have a like OR a reaction.
  // Setting a reaction where I had none increments the count; switching reactions leaves it; tapping
  // the currently-selected reaction clears it (reactMoment(..., null)) and decrements. A reaction
  // supersedes the legacy binary like, so we clear `liked` when a reaction is set (the Like button
  // then shows the chosen emoji instead of the heart).
  const react = (type: MomentReactionType) => {
    if (!post) return;
    const prev = post;
    const clearing = post.myReaction === type;
    const hadContribution = post.liked || !!post.myReaction;
    const willContribute = !clearing; // after the change, do I count toward likeCount?
    const delta = (willContribute ? 1 : 0) - (hadContribution ? 1 : 0);
    const next: MomentDto = {
      ...post,
      myReaction: clearing ? undefined : type,
      liked: false,
      likeCount: Math.max(0, post.likeCount + delta),
    };
    setPost(next);
    void (async () => {
      try {
        const tok = bearer || (await getToken());
        await api.reactMoment(tok, post.id, clearing ? null : type);
      } catch {
        setPost((p) => (p && p.id === prev.id ? prev : p)); // revert
      }
    })();
  };

  // Save / unsave (the Instagram bookmark). Optimistic, reverts on failure. Per-account: persists to the
  // caller's private Saved collection on the backend (POST/DELETE /v1/moments/:id/save).
  const toggleSave = () => {
    if (!post) return;
    const newSaved = !post.saved;
    setPost({ ...post, saved: newSaved });
    void (async () => {
      try {
        const tok = bearer || await getToken();
        if (newSaved) await api.saveMoment(tok, post.id);
        else await api.unsaveMoment(tok, post.id);
      } catch {
        // revert
        setPost((p) => (p ? { ...p, saved: !newSaved } : p));
      }
    })();
  };

  // Post a comment (shared by the inline composer and the lightbox comment bar). Returns true on success
  // so the caller can clear its input. parentId threads a reply (the lightbox bar never replies).
  const postComment = useCallback(
    async (body: string, parentId?: string): Promise<boolean> => {
      const text = body.trim();
      if (!text || !post) return false;
      try {
        const tok = bearer || (await getToken());
        const created = await api.addMomentComment(tok, post.id, text, parentId);
        setComments((prev) => [...prev, created]);
        setPost((p) => (p ? { ...p, commentCount: p.commentCount + 1 } : p));
        await resolveProfiles(tok, [created.authorIdentityId]);
        return true;
      } catch {
        Alert.alert('Error', 'Could not post comment. Try again.');
        return false;
      }
    },
    [post, bearer, getToken, resolveProfiles],
  );

  const sendComment = async () => {
    if (sending) return;
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    const ok = await postComment(body, replyTo?.id);
    if (ok) {
      setDraft('');
      setReplyTo(null);
    }
    setSending(false);
  };

  // ITEM 3: send this moment into one or more chats WITH context. The picker (a ForwardModal in
  // share mode) hands back the chosen conversation ids; we build a self-describing SharedMomentRef
  // and post it to each via api.sendSharedMoment (a normal text message whose payload renders as a
  // moment card in the thread). No backend change.
  const shareMomentToConversations = useCallback(
    async (conversationIds: string[]): Promise<void> => {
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
    },
    [post, bearer, getToken],
  );

  // ITEM 5: add this moment to your own 24h story. The moment's first media becomes the story
  // media (kind follows whether that media is a video), the caption carries over, and the
  // audience defaults to everyone. A brief alert confirms.
  const addMomentToStory = useCallback(async () => {
    if (!post || addingToStory) return;
    const first = post.media?.[0];
    if (!first?.url) {
      Alert.alert(t('Add to your story'), t('This moment has no media to add.'));
      return;
    }
    setAddingToStory(true);
    try {
      const tok = bearer || (await getToken());
      await api.createStory(tok, {
        kind: first.isVideo ? 'video' : 'image',
        mediaRef: { url: first.url },
        body: post.caption || undefined,
        audienceKind: 'everyone',
      });
      Alert.alert(t('Added to your story'), t('Your moment is live for 24 hours.'));
    } catch {
      Alert.alert(t('Add to your story'), t('Could not add this to your story. Try again.'));
    } finally {
      setAddingToStory(false);
    }
  }, [post, addingToStory, bearer, getToken]);

  // The share menu: choose "Send to chat", "Add to your story", or the OS share sheet. Shown from
  // both the in-page reaction row and the lightbox share rail.
  const openShareMenu = useCallback(() => {
    if (!post) return;
    Alert.alert(
      t('Share moment'),
      undefined,
      [
        { text: t('Send to chat'), onPress: () => setSharePickerOpen(true) },
        { text: t('Add to your story'), onPress: () => void addMomentToStory() },
        {
          text: t('Share via…'),
          onPress: () => {
            void Share.share({
              message: post.caption
                ? `${post.caption}\n\nShared from NarraTalk`
                : 'Check out this moment on NarraTalk',
            }).catch(() => undefined);
          },
        },
        { text: t('Cancel'), style: 'cancel' },
      ],
      { cancelable: true },
    );
  }, [post, addMomentToStory]);

  const nested = nestComments(comments);

  // ---- Header (shared by loading / error / loaded) ----
  const Header = ({ title, right }: { title: string; right?: React.ReactNode }) => (
    <View style={[detailStyles.header, { borderBottomColor: th.border, backgroundColor: th.surface, paddingTop: insets.top + 12 }]}>
      <TouchableOpacity
        onPress={() => router.back()}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        style={[detailStyles.backBtn, { backgroundColor: th.grapeSoft }]}
        activeOpacity={0.7}
      >
        <BackIcon color={th.ink} size={20} />
      </TouchableOpacity>
      <Text style={[detailStyles.headerTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{title}</Text>
      {right ?? <View style={{ width: 40 }} />}
    </View>
  );

  if (loading) {
    return (
      <View style={[detailStyles.root, { backgroundColor: th.bg }]}>
        <Header title={t('Moment')} />
        <View style={detailStyles.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      </View>
    );
  }

  if (error || !post) {
    return (
      <View style={[detailStyles.root, { backgroundColor: th.bg }]}>
        <Header title={t('Moment')} />
        <View style={detailStyles.center}>
          <Text style={{ color: th.fg3, fontFamily: fonts.body }}>{error ?? t('Moment not found.')}</Text>
        </View>
      </View>
    );
  }

  const authorProfile = profiles.get(post.authorIdentityId);
  const isMine = !!myId && post.authorIdentityId === myId;
  const media = post.media;
  // Collage aspect ratio: a single tile uses the moment's own ratio (or 4:3);
  // multi-tile layouts set their own ratio inside Collage.
  const single = media.length === 1;
  const collageRatio = single ? aspectRatioValue(post.aspectRatio) : 4 / 3;

  return (
    <KeyboardAvoidingView
      style={[detailStyles.root, { backgroundColor: th.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={insets.bottom}
    >
      <Header
        title={t('Moment')}
        right={
          isMine ? (
            <TouchableOpacity
              onPress={handleDeleteMoment}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={[detailStyles.backBtn, { backgroundColor: th.surfaceSunken }]}
              accessibilityLabel={t('Delete moment')}
              activeOpacity={0.7}
            >
              <Text style={{ fontSize: 18 }}>🗑️</Text>
            </TouchableOpacity>
          ) : undefined
        }
      />

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 100 }} showsVerticalScrollIndicator={false}>
        {/* Media collage (Facebook-style, arranged by count) with author pin */}
        {media.length > 0 && (
          <Collage
            media={media}
            ratio={collageRatio}
            th={th}
            onPick={(i) => setLightboxIndex(i)}
            pin={
              <View style={detailStyles.pin} pointerEvents="none">
                <Av profile={authorProfile} id={post.authorIdentityId} size={22} />
                <View>
                  <Text style={[detailStyles.pinName, { color: th.ink }]} numberOfLines={1}>{authorProfile?.displayName ?? 'Someone'}</Text>
                  <Text style={[detailStyles.pinTime, { color: th.fg3 }]}>{ago(post.createdAt)}</Text>
                </View>
              </View>
            }
          />
        )}

        {/* Caption */}
        {post.caption ? (
          <View style={detailStyles.captionWrap}>
            <TranslatedText
              text={post.caption}
              senderId={post.authorIdentityId}
              bearer={bearer}
              targetLang={targetLang}
              autoTranslate={autoTranslate}
              style={[detailStyles.captionText, { color: th.ink, fontFamily: th.fontDisplay }]}
              tagColor={th.mint}
              tagBg={th.mintSoft}
            />
          </View>
        ) : null}

        {/* Reaction row */}
        <View style={detailStyles.reactRow}>
          <View>
            {/* Floating 7-emoji picker, anchored above the Like pill on long-press. */}
            {pagePickerOpen ? (
              <ReactionPicker
                current={post.myReaction}
                onPick={(type) => { react(type); setPagePickerOpen(false); }}
                style={detailStyles.pagePicker}
                bg={th.surface}
                selectedBg={th.grapeSoft}
              />
            ) : null}
            <TouchableOpacity
              onPress={() => {
                if (pagePickerOpen) { setPagePickerOpen(false); return; }
                // If a reaction is set, a plain tap clears it (re-picking the current one);
                // otherwise it is the legacy binary like.
                if (post.myReaction) react(post.myReaction);
                else toggleLike();
              }}
              onLongPress={() => setPagePickerOpen(true)}
              delayLongPress={250}
              activeOpacity={0.8}
              style={[
                detailStyles.reactPill,
                (post.liked || post.myReaction) ? { backgroundColor: th.coral } : { backgroundColor: th.surfaceSunken },
              ]}
            >
              {post.myReaction && !post.liked ? (
                <Text style={{ fontSize: 15 }}>{REACTION_EMOJI[post.myReaction]}</Text>
              ) : (
                <HeartIcon filled={post.liked} color={post.liked ? '#fff' : th.fg2} size={16} />
              )}
              <Text style={[detailStyles.reactCount, { color: (post.liked || post.myReaction) ? '#fff' : th.fg2 }]}>{post.likeCount}</Text>
            </TouchableOpacity>
          </View>
          <View style={[detailStyles.reactPill, { backgroundColor: th.surfaceSunken }]}>
            <CommentIcon color={th.fg2} size={16} />
            <Text style={[detailStyles.reactCount, { color: th.fg2 }]}>{post.commentCount}</Text>
          </View>
          {/* ITEM 3 + 5: share this moment. Tapping opens a small menu: Send to chat (with
              context), Add to your story, or the OS share sheet. Pushed to the right. */}
          <View style={{ flex: 1 }} />
          <TouchableOpacity
            onPress={openShareMenu}
            activeOpacity={0.8}
            disabled={addingToStory}
            style={[detailStyles.reactPill, { backgroundColor: th.surfaceSunken, opacity: addingToStory ? 0.6 : 1 }]}
            accessibilityLabel={t('Share moment')}
          >
            {addingToStory ? (
              <ActivityIndicator color={th.fg2} size="small" />
            ) : (
              <ShareIcon color={th.fg2} size={16} />
            )}
            <Text style={[detailStyles.reactCount, { color: th.fg2 }]}>{t('Share')}</Text>
          </TouchableOpacity>
        </View>

        {/* Comments */}
        <View style={detailStyles.commentsSection}>
          <Text style={[detailStyles.commentsLabel, { color: th.fg2 }]}>
            {comments.length} {comments.length === 1 ? t('comment') : t('comments')}
          </Text>
          {commentsLoading ? (
            <ActivityIndicator color={th.primary} style={{ marginTop: 12 }} />
          ) : comments.length === 0 ? (
            <Text style={[detailStyles.emptyComments, { color: th.fg3 }]}>{t('Be the first to comment.')}</Text>
          ) : (
            nested.map((node) => (
              <View key={node.id}>
                <CommentRow
                  comment={node}
                  profile={profiles.get(node.authorIdentityId)}
                  bearer={bearer}
                  targetLang={targetLang}
                  autoTranslate={autoTranslate}
                  onReply={(c) => {
                    setReplyTo(c);
                    inputRef.current?.focus();
                  }}
                  th={th}
                />
                {node.replies.map((r) => (
                  <CommentRow
                    key={r.id}
                    comment={r}
                    profile={profiles.get(r.authorIdentityId)}
                    bearer={bearer}
                    targetLang={targetLang}
                    autoTranslate={autoTranslate}
                    onReply={() => {
                      setReplyTo(node);
                      inputRef.current?.focus();
                    }}
                    isReply
                    th={th}
                  />
                ))}
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {/* Composer */}
      <View style={[detailStyles.inputBar, { borderTopColor: th.border, backgroundColor: th.surface, paddingBottom: insets.bottom + 10 }]}>
        {replyTo && (
          <View style={detailStyles.replyCtx}>
            <Text style={{ color: th.fg3, fontSize: 12, fontFamily: fonts.bodyMedium }}>
              {t('Replying to')} {firstName(profiles.get(replyTo.authorIdentityId)?.displayName ?? 'Someone')}
            </Text>
            <TouchableOpacity onPress={() => setReplyTo(null)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
              <Text style={{ color: th.grape, fontSize: 12, fontFamily: fonts.bodyBold }}>  {t('Cancel')}</Text>
            </TouchableOpacity>
          </View>
        )}
        <View style={detailStyles.inputRow}>
          <Av profile={undefined} id={bearer || 'me'} size={32} />
          <TextInput
            ref={inputRef}
            style={[detailStyles.input, { backgroundColor: th.surfaceSunken, color: th.ink }]}
            placeholder={t('Add a flutter…')}
            placeholderTextColor={th.fg3}
            value={draft}
            onChangeText={setDraft}
            multiline
            maxLength={1000}
            returnKeyType="send"
            onSubmitEditing={() => void sendComment()}
          />
          <TouchableOpacity
            onPress={() => void sendComment()}
            disabled={!draft.trim() || sending}
            style={[detailStyles.sendBtn, { backgroundColor: (!draft.trim() || sending) ? th.surfaceSunken : th.grape }]}
            activeOpacity={0.85}
          >
            {sending ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <SendIcon color={(!draft.trim()) ? th.fg3 : '#fff'} size={18} />
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Instagram-style full-screen player (swipeable pager + action rail + comment bar) */}
      {lightboxIndex !== null && media.length > 0 && (
        <Lightbox
          media={media}
          startIndex={lightboxIndex}
          insets={insets}
          post={post}
          authorProfile={authorProfile}
          th={th}
          onClose={() => setLightboxIndex(null)}
          onToggleLike={toggleLike}
          onReact={react}
          onToggleSave={toggleSave}
          onComment={postComment}
          onShare={openShareMenu}
          bearer={bearer}
          targetLang={targetLang}
          autoTranslate={autoTranslate}
          onCommentPosted={() => setPost((p) => (p ? { ...p, commentCount: p.commentCount + 1 } : p))}
        />
      )}

      {/* ITEM 3: the "Send to chat" conversation picker. A ForwardModal in share mode: it shows
          every conversation and hands the selected ids to shareMomentToConversations, which sends
          the moment as a shared-moment message. The existing forward usage stays untouched. */}
      <ForwardModal
        visible={sharePickerOpen}
        source={null}
        currentConversationId=""
        onClose={() => setSharePickerOpen(false)}
        onShare={shareMomentToConversations}
        title={t('Send to chat')}
      />
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function BackIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M15 18l-6-6 6-6" />
    </Svg>
  );
}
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
function SendIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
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
// Instagram's "share to Direct" paper plane (outline).
function ShareIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M22 2 11 13" />
      <Path d="M22 2 15 22l-4-9-9-4 20-7z" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const detailStyles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 14,
    borderBottomWidth: 1,
  },
  backBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  pin: {
    position: 'absolute', top: 10, left: 10,
    flexDirection: 'row', alignItems: 'center', gap: 7,
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingLeft: 4, paddingRight: 13, paddingVertical: 4,
    borderRadius: radii.pill, maxWidth: '80%',
  },
  pinName: { fontFamily: fonts.bodyExtraBold, fontSize: 12.5 },
  pinTime: { fontFamily: fonts.bodyMedium, fontSize: 10.5, marginTop: -1 },

  captionWrap: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 4 },
  captionText: { fontSize: 22, lineHeight: 27 },
  tag: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    marginTop: 10, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.pill,
  },
  tagText: { fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 0.2 },

  reactRow: { flexDirection: 'row', paddingHorizontal: 18, paddingVertical: 14, gap: 10 },
  reactPill: {
    flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: radii.pill,
  },
  reactCount: { fontSize: 14, fontFamily: fonts.bodyExtraBold },
  // The in-page picker floats just above the Like pill (anchored bottom-left of the relative wrap).
  pagePicker: { position: 'absolute', bottom: 44, left: 0, zIndex: 30, ...shadows.md },

  commentsSection: { paddingHorizontal: 16, paddingTop: 6 },
  commentsLabel: { fontSize: 12, fontFamily: fonts.bodyBold, letterSpacing: 0.4, marginBottom: 12, marginLeft: 2 },
  emptyComments: { fontSize: 14, fontFamily: fonts.body, paddingVertical: 16, textAlign: 'center' },
  commentRow: { flexDirection: 'row', gap: 9, marginBottom: 14 },
  commentRowReply: { marginLeft: 30, marginTop: -4, marginBottom: 10 },
  commentBubbleWrap: { flex: 1 },
  commentBubble: {
    borderRadius: 15, borderTopLeftRadius: 5,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  commentAuthor: { fontSize: 12, fontFamily: fonts.bodyExtraBold, marginBottom: 2 },
  commentBody: { fontSize: 13.5, fontFamily: fonts.body, lineHeight: 19 },
  replyBtn: { fontSize: 11, marginTop: 5, marginLeft: 4, fontFamily: fonts.bodyExtraBold },

  inputBar: { borderTopWidth: 1, paddingHorizontal: 12, paddingTop: 9 },
  replyCtx: { flexDirection: 'row', alignItems: 'center', marginBottom: 6, marginLeft: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1, borderRadius: radii.pill,
    paddingHorizontal: 15, paddingVertical: Platform.OS === 'ios' ? 10 : 7,
    fontSize: 14, fontFamily: fonts.body, maxHeight: 100,
  },
  sendBtn: {
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
  },
});

// The floating 7-emoji reaction picker (shared by the in-page pill and the lightbox rail).
const reactionStyles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 6, paddingVertical: 5, gap: 2,
    borderRadius: radii.pill,
  },
  item: {
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
  },
  emoji: { fontSize: 24 },
});

const collageStyles = StyleSheet.create({
  // Outer collage frame: margins match the old hero, rounded outer corners,
  // a soft warm shadow. overflow:hidden keeps tiles inside the rounded corners.
  wrap: { paddingTop: 14, paddingHorizontal: 16 },
  clip: {
    borderRadius: radii.xl, overflow: 'hidden',
    backgroundColor: '#E7DCE6', // shows through the ~3px tile gaps
  },
  // Layout primitives for the count-based grids.
  row: { flexDirection: 'row', width: '100%' },
  col: { flexDirection: 'column', width: '100%' },
  flex1: { flex: 1 },
  flexLarge: { flex: 1.5 },
  gapR: { marginRight: COLLAGE_GAP },
  gapB: { marginBottom: COLLAGE_GAP },

  // A single tile fills its slot; media covers it; the play badge + "+N"
  // overlay sit on top.
  fill: { width: '100%', height: '100%' },
  playBadge: {
    position: 'absolute', left: '50%', top: '50%',
    marginLeft: -17, marginTop: -17,
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },
  moreOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(40,30,50,0.5)',
    alignItems: 'center', justifyContent: 'center',
  },
  moreText: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 26 },

  // Lightbox (Instagram-style player)
  lbRoot: { flex: 1, backgroundColor: '#000' },
  lbPage: { width: SCREEN_W, height: SCREEN_H, alignItems: 'center', justifyContent: 'center' },
  lbMedia: { width: SCREEN_W, height: '100%' },
  // Center play affordance shown when a video is paused.
  lbPlayOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  lbPlayCircle: {
    width: 76, height: 76, borderRadius: 38,
    backgroundColor: 'rgba(0,0,0,0.42)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 4,
  },
  // Double-tap-to-like heart burst (centered).
  lbBurst: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },

  lbDots: {
    position: 'absolute', left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  lbDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)' },
  lbDotOn: { backgroundColor: '#fff', width: 18 },
  lbClose: {
    position: 'absolute', right: 16,
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.32)',
    alignItems: 'center', justifyContent: 'center',
  },
  // Mute toggle sits to the left of Close (top-right cluster).
  lbMute: {
    position: 'absolute', right: 62,
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.32)',
    alignItems: 'center', justifyContent: 'center',
  },

  // Progress scrubber (slim, draggable) above the comment bar.
  lbScrubWrap: { position: 'absolute', left: 0, right: 0, height: 24, justifyContent: 'center' },
  lbScrubTrack: { height: 3, backgroundColor: 'rgba(255,255,255,0.28)', overflow: 'hidden' },
  lbScrubTrackActive: { height: 5 },
  lbScrubFill: { height: '100%', backgroundColor: '#fff' },
  lbScrubKnob: {
    position: 'absolute', width: 12, height: 12, borderRadius: 6, backgroundColor: '#fff',
    marginLeft: -6, top: 6,
    shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
  },

  // Right action rail
  rail: { position: 'absolute', right: 6, alignItems: 'center', gap: 20 },
  // The rail's reaction picker floats above the Like button, right-aligned so it stays on-screen.
  railPicker: { position: 'absolute', right: 6 },
  railBtn: { alignItems: 'center', gap: 4, paddingHorizontal: 6 },
  railIconWrap: { alignItems: 'center', justifyContent: 'center' },
  railCount: {
    color: '#fff', fontSize: 12.5, fontFamily: fonts.bodyExtraBold,
    textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },

  // Author + caption (bottom-left, clear of the rail)
  lbMeta: { position: 'absolute', left: 14, right: 70 },
  lbAuthorRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 7 },
  lbAuthorName: {
    color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 14, flexShrink: 1,
    textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },
  lbCaption: {
    color: 'rgba(255,255,255,0.96)', fontFamily: fonts.body, fontSize: 13.5, lineHeight: 19,
    textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },

  // Bottom comment bar (keyboard-aware)
  lbCommentKav: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  lbCommentBar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 14, paddingTop: 8 },
  lbCommentInput: {
    flex: 1, minHeight: 42, maxHeight: 110, borderRadius: radii.pill,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)',
    paddingHorizontal: 16, paddingVertical: Platform.OS === 'ios' ? 11 : 7,
    color: '#fff', fontFamily: fonts.body, fontSize: 14,
  },
  lbCommentSend: { width: 38, height: 42, alignItems: 'center', justifyContent: 'center' },
});
