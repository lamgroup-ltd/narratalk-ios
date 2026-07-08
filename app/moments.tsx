/**
 * Moments feed screen -- the "Flutter Trail" board.
 *
 * Visual: faithful native adaptation of design_handoff_moments_board. Posts
 * "alight" along a meandering butterfly flight-path, alternating left / right
 * down a dashed center ribbon, each with a butterfly node in the gap, media on
 * one side and a caption speech-bubble on the other. Multi-media renders as a
 * stylized collage; shorts render as tall 9:16 portals. Fredoka headings +
 * Manrope body, grape / blush accents, soft candy-tinted shadows.
 *
 * Entry: pushed from the Chats header "Moments" item.
 * Detail: tapping a card pushes app/moment/[id].tsx as a full-screen modal.
 *
 * Translation: captions auto-translate via translateInbound (seamless, no confirm
 * step per Principle 5). "See original" toggle on tap.
 *
 * Compose: a floating "+" button opens app/moment/compose.tsx.
 *
 * Behavior is unchanged from before; this is a visual reskin only. The data, the
 * like toggle (optimistic + revert), profile resolution, refresh, and navigation
 * are all the same as the prior implementation.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  DeviceEventEmitter,
  ActivityIndicator,
  Platform,
  type ViewToken,
} from 'react-native';
// expo-image: decodes at rendered size + memory-disk cache (same pattern as Avatar).
import { Image } from 'expo-image';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { VideoView, useVideoPlayer } from 'expo-video';

import { useApiToken } from '../src/lib/auth';
import {
  api,
  mediaUrl,
  type MomentDto,
  type ChatProfileDto,
  type MomentReactionType,
} from '../src/lib/api';
import { useTheme, fonts, radii, shadows } from '../src/theme';
import { t, getLocale } from '../src/lib/i18n';
import { translateInbound, languageLabel } from '../src/lib/translation';
import {
  loadMomentSeen,
  snapshotSeen,
  markMomentSeen,
  importServerSeen,
  flushViewsNow,
  setViewUploader,
} from '../src/lib/moment-seen';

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

const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

// Organic per-post rhythm (mirrors the web STAGGER map): each post varies its
// media basis width and side. Side alternates; widths drift for an elegant,
// "random but intentional" trail.
const MEDIA_BASIS = [0.52, 0.46, 0.5, 0.44, 0.48, 0.5];
const TILT = [-1.6, 1.6];

// ---------------------------------------------------------------------------
// Butterfly trail node (FlitNode)
// ---------------------------------------------------------------------------

function FlitNode({ size = 16, grape, coral, ink }: { size?: number; grape: string; coral: string; ink: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M11 12C7.5 6.5 1.5 7.5 2.4 12c.6 4.6 6.6 3.8 8.6 0Z" fill={grape} />
      <Path d="M13 12c3.5-5.5 9.5-4.5 8.6 0-.6 4.6-6.6 3.8-8.6 0Z" fill={coral} />
      <Path
        d="M10.7 7.6 A1.3 1.3 0 0 1 12 6.3 A1.3 1.3 0 0 1 13.3 7.6 L13.3 16.6 A1.3 1.3 0 0 1 12 17.9 A1.3 1.3 0 0 1 10.7 16.6 Z"
        fill={ink}
      />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

function Av({ profile, id, size = 32 }: { profile?: ChatProfileDto; id: string; size?: number }) {
  const color = AV_COLORS[hashIndex(id, AV_COLORS.length)] ?? '#C9A0DE';
  if (profile?.avatarUrl) {
    return (
      <Image
        source={{ uri: mediaUrl(profile.avatarUrl) }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  const initial = ((profile?.displayName || '?')[0] ?? '?').toUpperCase();
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: color, alignItems: 'center', justifyContent: 'center',
      }}
    >
      <Text style={{ color: '#fff', fontFamily: fonts.bodyBold, fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Caption with auto-translation (seamless, Principle 5)
// ---------------------------------------------------------------------------

function Caption({
  text,
  senderId,
  bearer,
  targetLang,
  autoTranslate,
  bodyStyle,
}: {
  text: string;
  senderId: string;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  bodyStyle?: object;
}) {
  const th = useTheme();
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
      <Text style={bodyStyle}>{shown}</Text>
      {translated && (
        <TouchableOpacity onPress={() => setShowOrig((v) => !v)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
          <View style={[styles.xlPill, { backgroundColor: th.mintSoft }]}>
            <FlitNode size={11} grape={th.mint} coral={th.mint} ink={th.mint} />
            <Text style={[styles.xlPillText, { color: th.mint }]}>
              {showOrig ? t('Show translation') : `${t('Translated')} · ${languageLabel(sourceLang ?? '')}`}
            </Text>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Reaction emoji map
// ---------------------------------------------------------------------------

const REACTION_EMOJI: Record<MomentReactionType, string> = {
  like: '👍', heart: '❤️', congrats: '🎉',
  haha: '😂', surprised: '😮', sad: '😢', angry: '😠',
};

// ---------------------------------------------------------------------------
// Collage -- stylized grid of a moment's media (mirrors the web .fl-collage)
//   1 -> single, 2 -> two columns, 3 -> big left + two stacked,
//   4 -> 2x2, 5+ -> 2x2 with +N overlay on the 4th tile.
// ---------------------------------------------------------------------------

function Tile({ m, th }: { m: { url: string; isVideo?: boolean; poster?: string }; th: ReturnType<typeof useTheme> }) {
  const img = m.isVideo ? m.poster : m.url;
  return (
    <View style={{ flex: 1, backgroundColor: th.blush }}>
      {img ? (
        <Image source={{ uri: mediaUrl(img) }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
      ) : (
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <FlitNode size={22} grape={th.grape} coral={th.coral} ink={th.ink} />
        </View>
      )}
      {m.isVideo && (
        <View style={collageS.tplay}>
          <PlayIcon color={th.ink} size={14} />
        </View>
      )}
    </View>
  );
}

function Collage({ media, th }: { media: { url: string; isVideo?: boolean; poster?: string }[]; th: ReturnType<typeof useTheme> }) {
  const n = media.length;
  const GAP = 2.5;

  if (n <= 1) {
    return (
      <View style={StyleSheet.absoluteFill}>
        <Tile m={media[0] ?? { url: '' }} th={th} />
      </View>
    );
  }

  if (n === 2) {
    return (
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', gap: GAP }]}>
        <Tile m={media[0]!} th={th} />
        <Tile m={media[1]!} th={th} />
      </View>
    );
  }

  if (n === 3) {
    return (
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', gap: GAP }]}>
        <View style={{ flex: 1.5 }}><Tile m={media[0]!} th={th} /></View>
        <View style={{ flex: 1, gap: GAP }}>
          <View style={{ flex: 1 }}><Tile m={media[1]!} th={th} /></View>
          <View style={{ flex: 1 }}><Tile m={media[2]!} th={th} /></View>
        </View>
      </View>
    );
  }

  // 4 and 5+: 2x2 grid, with +N on the 4th tile when there are more.
  const extra = n - 4;
  return (
    <View style={[StyleSheet.absoluteFill, { gap: GAP }]}>
      <View style={{ flex: 1, flexDirection: 'row', gap: GAP }}>
        <Tile m={media[0]!} th={th} />
        <Tile m={media[1]!} th={th} />
      </View>
      <View style={{ flex: 1, flexDirection: 'row', gap: GAP }}>
        <Tile m={media[2]!} th={th} />
        <View style={{ flex: 1 }}>
          <Tile m={media[3]!} th={th} />
          {extra > 0 && (
            <View style={collageS.more}>
              <Text style={collageS.moreText}>+{extra}</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const collageS = StyleSheet.create({
  tplay: {
    position: 'absolute', left: '50%', top: '50%',
    marginLeft: -15, marginTop: -15,
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },
  more: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(74,58,85,0.5)',
    alignItems: 'center', justifyContent: 'center',
  },
  moreText: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 16 },
});

// ---------------------------------------------------------------------------
// FeedPreviewVideo -- the single most-visible single-video post plays a SILENT,
// looping teaser of just its first 2.5s (Instagram-style), exactly like the web
// feed (PREVIEW_SECONDS = 2.5 in MomentsBoard.tsx). One decoder at a time: it is
// mounted only for the active card and pauses/releases on unmount.
// ---------------------------------------------------------------------------

const PREVIEW_SECONDS = 2.5;

function FeedPreviewVideo({ url }: { url: string }) {
  const player = useVideoPlayer(mediaUrl(url) ?? null, (p) => {
    p.loop = true;
    p.muted = true;
  });
  useEffect(() => {
    try {
      player.timeUpdateEventInterval = 0.25;
      player.play();
    } catch {
      /* player mid-init; ignore */
    }
    const sub = player.addListener('timeUpdate', ({ currentTime }) => {
      // A teaser only ever loops its opening seconds; it never plays the whole clip.
      if (currentTime >= PREVIEW_SECONDS) {
        try { player.currentTime = 0; } catch { /* released */ }
      }
    });
    return () => {
      try { sub.remove(); } catch { /* already removed */ }
      try { player.pause(); } catch { /* already released */ }
    };
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

// ---------------------------------------------------------------------------
// TrailPost -- one moment/short alighting on the flight-path
// ---------------------------------------------------------------------------

interface CardProps {
  post: MomentDto;
  profile?: ChatProfileDto;
  index: number;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  /** True when this is the single most-visible single-video post: it plays a 2.5s silent teaser. */
  previewActive?: boolean;
  /** Already seen on a previous visit: rendered dimmed, below the "caught up" line. Still tappable. */
  seen?: boolean;
  onOpen: () => void;
  onLikeToggle: () => void;
}

function TrailPost({ post, profile, index, bearer, targetLang, autoTranslate, previewActive, seen, onOpen, onLikeToggle }: CardProps) {
  const th = useTheme();
  const left = index % 2 === 0;
  const isShort = post.type === 'short';
  // A single-video post (short, or a one-video moment) teasers in place when it is the active card.
  const previewable = post.media.length === 1 && !!post.media[0]?.isVideo;
  const showPreview = !!previewActive && previewable;
  const previewUrl = post.media[0]?.url;
  const basis = isShort ? 0.4 : (MEDIA_BASIS[index % MEDIA_BASIS.length] ?? 0.48);
  const tilt = left ? TILT[0]! : TILT[1]!;
  const bubbleTilt = left ? 1 : -1;
  const multiCount = post.media.length;
  const name = firstName(profile?.displayName ?? 'Someone');

  // Media block (collage for moments, tall portal for shorts).
  const media = (
    <TouchableOpacity
      activeOpacity={0.92}
      onPress={onOpen}
      style={[
        styles.mediaWrap,
        {
          flexBasis: `${basis * 100}%`,
          aspectRatio: isShort ? 9 / 16 : 5 / 4,
          borderRadius: isShort ? radii.xl : radii.lg,
          transform: [{ rotate: `${tilt}deg` }],
        },
        isShort
          ? { borderWidth: 4, borderColor: 'rgba(201,139,176,0.22)' }
          : null,
        shadows.md,
      ]}
    >
      <View style={styles.mediaClip}>
        <Collage media={post.media} th={th} />
        {/* Silent 2.5s teaser over the poster when this is the active card. */}
        {showPreview && previewUrl ? <FeedPreviewVideo url={previewUrl} /> : null}
        {/* short portal gradient + chrome */}
        {isShort && (
          <>
            <View style={styles.portalScrim} pointerEvents="none" />
            <View style={[styles.shortPill, { backgroundColor: th.blush }]}>
              <Text style={styles.shortPillText}>{t('Short')}</Text>
            </View>
            {!showPreview ? (
              <View style={styles.portalPlay}>
                <PlayIcon color={th.ink} size={18} />
              </View>
            ) : null}
            {post.media[0]?.duration ? (
              <View style={styles.durChip}>
                <Text style={styles.durChipText}>{post.media[0]!.duration}</Text>
              </View>
            ) : null}
          </>
        )}
        {/* author pin (top-left), does not block taps */}
        <View style={styles.pin} pointerEvents="none">
          <Av profile={profile} id={post.authorIdentityId} size={20} />
          <Text style={[styles.pinName, { color: th.ink }]} numberOfLines={1}>{name}</Text>
          <Text style={[styles.pinTime, { color: th.fg3 }]}>{ago(post.createdAt)}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );

  // Butterfly node that rides the ribbon, in the gap.
  const node = (
    <View style={[styles.node, { backgroundColor: th.surface }, shadows.sm]}>
      <FlitNode size={17} grape={th.grape} coral={th.coral} ink={th.ink} />
    </View>
  );

  // Caption speech-bubble beside the media, tail pointing at it.
  const bubble = (
    <View style={[styles.bubbleCol, { transform: [{ rotate: `${bubbleTilt}deg` }] }]}>
      <View style={[styles.bubble, { backgroundColor: th.surface }, shadows.sm]}>
        {/* tail */}
        <View
          style={[
            styles.tail,
            { backgroundColor: th.surface },
            left ? { left: -5 } : { right: -5 },
          ]}
          pointerEvents="none"
        />
        {post.caption ? (
          <Caption
            text={post.caption}
            senderId={post.authorIdentityId}
            bearer={bearer}
            targetLang={targetLang}
            autoTranslate={autoTranslate}
            bodyStyle={[styles.bubbleText, { color: th.ink }]}
          />
        ) : (
          <Text style={[styles.bubbleText, { color: th.fg3, fontStyle: 'italic' }]}>{t('Shared a moment')}</Text>
        )}

        {/* meta row: like / comment / media count */}
        <View style={styles.meta}>
          <TouchableOpacity
            onPress={onLikeToggle}
            style={styles.stat}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            activeOpacity={0.7}
          >
            {post.myReaction ? (
              <Text style={{ fontSize: 13 }}>{REACTION_EMOJI[post.myReaction]}</Text>
            ) : (
              <HeartIcon filled={post.liked} color={post.liked ? th.coral : th.fg3} size={13} />
            )}
            <Text style={[styles.statText, { color: post.liked ? th.coral : th.fg3 }]}>{post.likeCount}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onOpen} style={styles.stat} hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }} activeOpacity={0.7}>
            <CommentIcon color={th.fg3} size={13} />
            <Text style={[styles.statText, { color: th.fg3 }]}>{post.commentCount}</Text>
          </TouchableOpacity>

          {multiCount > 1 && (
            <View style={styles.stat}>
              <LayersIcon color={th.fg3} size={13} />
              <Text style={[styles.statText, { color: th.fg3 }]}>{multiCount}</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.trailRow, seen ? styles.trailRowSeen : null]}>
      {left ? (
        <>
          {media}
          {node}
          {bubble}
        </>
      ) : (
        <>
          {bubble}
          {node}
          {media}
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// CaughtUpDivider -- the "You're all caught up" line between fresh posts above
// and already-seen posts below. A centered brand pill flanked by hairlines.
// ---------------------------------------------------------------------------

function CaughtUpDivider() {
  const th = useTheme();
  return (
    <View style={styles.divider}>
      <View style={[styles.dividerLine, { backgroundColor: th.border }]} />
      <View style={styles.dividerPill}>
        <FlitNode size={14} grape={th.grape} coral={th.coral} ink={th.ink} />
        <View>
          <Text style={[styles.dividerText, { color: th.ink }]}>{t('You’re all caught up')}</Text>
          <Text style={[styles.dividerSub, { color: th.fg3 }]}>{t('Older moments below')}</Text>
        </View>
      </View>
      <View style={[styles.dividerLine, { backgroundColor: th.border }]} />
    </View>
  );
}

// A row in the board list: either a post (carrying its trail index and seen flag) or the caught-up divider.
type ListRow =
  | { kind: 'post'; post: MomentDto; postIndex: number; seen: boolean }
  | { kind: 'divider' };

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export default function MomentsScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [bearer, setBearer] = useState('');
  const [posts, setPosts] = useState<MomentDto[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Infinite scroll: keep paging the feed with the `before` cursor until a short page comes back.
  // NOTE: this is one chronological feed. The "Following" vs "For You" tabs are deferred until the
  // backend exposes a feed filter; for now it is just load-more on the existing feed.
  const PAGE_SIZE = 20;
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // Guards onEndReached against double-fire (FlatList can call it repeatedly during one drag).
  const loadingMoreRef = useRef(false);
  const [targetLang, setTargetLang] = useState('en');
  const [autoTranslate, setAutoTranslate] = useState(true);
  // The single most-visible single-video post plays a silent 2.5s teaser (web/Android parity).
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  // The snapshot of "seen" ids the board partitions against for THIS visit. Frozen per load/focus so the
  // order never reshuffles under the user mid-scroll; marks made while scrolling apply on the NEXT snapshot.
  const [seenSnapshot, setSeenSnapshot] = useState<Set<string>>(() => new Set());
  const firstFocusRef = useRef(true);
  const lastLoadAtRef = useRef(0);
  // Two viewability passes over the SAME list: one drives the silent video teaser (quick, generous), the
  // other marks a post "seen" only after it genuinely dwells on screen (~1s), Instagram-style. Must be a
  // stable ref: React Native forbids changing viewabilityConfigCallbackPairs between renders.
  const viewabilityPairsRef = useRef([
    {
      viewabilityConfig: { itemVisiblePercentThreshold: 60, minimumViewTime: 150 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken[] }) => {
        // Topmost sufficiently-visible single-video post wins (only one decoder runs at a time).
        const vid = viewableItems.find((vi) => {
          const row = vi.item as ListRow;
          return vi.isViewable && row.kind === 'post' && row.post.media.length === 1 && !!row.post.media[0]?.isVideo;
        });
        setActivePreviewId(vid ? (vid.item as Extract<ListRow, { kind: 'post' }>).post.id : null);
      },
    },
    {
      viewabilityConfig: { itemVisiblePercentThreshold: 50, minimumViewTime: 900 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken[] }) => {
        // Dwelled long enough to count as read; record it (settles below the line on the next visit).
        for (const vi of viewableItems) {
          const row = vi.item as ListRow;
          if (vi.isViewable && row.kind === 'post') markMomentSeen(row.post.id);
        }
      },
    },
  ]);

  // Resolve profiles for a list of identity ids.
  const resolveProfiles = useCallback(async (tok: string, ids: string[]) => {
    const missing = ids.filter((id) => !profiles.has(id));
    if (missing.length === 0) return;
    try {
      const rows = await api.resolveChatProfiles(tok, missing);
      setProfiles((prev) => {
        const next = new Map(prev);
        for (const p of rows) next.set(p.identityId, p);
        return next;
      });
    } catch {
      // non-fatal
    }
  }, [profiles]);

  const load = useCallback(async (isRefresh = false) => {
    try {
      if (!isRefresh) setLoading(true);
      const tok = await getToken();
      setBearer(tok);
      // Make sure this device's "seen" memory is loaded before we snapshot the partition below.
      await loadMomentSeen();

      // Load prefs for translation settings
      const prefs = await api.getPreferences(tok).catch(() => null);
      if (prefs) {
        if (prefs.preferredLanguage) setTargetLang(prefs.preferredLanguage);
        setAutoTranslate(prefs.autoTranslate ?? true);
      } else {
        setTargetLang(getLocale());
      }

      const FIRST_PAGE = 40;
      const feed = await api.listMomentsFeed(tok, { limit: FIRST_PAGE });
      setPosts(feed);
      // Fold the server's cross-device "seen" truth into the local store, THEN snapshot. A moment seen on
      // another device (viewed === true) settles below the line here too; older servers omit the flag and we
      // fall back to the purely local seen store.
      for (const p of feed) if (p.viewed) importServerSeen(p.id);
      // Freeze the seen-set for this visit: posts already seen before now drop below the "caught up" line;
      // everything else is fresh and rises to the top. Re-taken on pull-refresh and on focus return.
      setSeenSnapshot(snapshotSeen());
      lastLoadAtRef.current = Date.now();
      // A full first page means there may be more; a short one means we already have everything.
      setHasMore(feed.length >= FIRST_PAGE);
      setError(null);

      const ids = Array.from(new Set(feed.map((p) => p.authorIdentityId)));
      await resolveProfiles(tok, ids);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load moments.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getToken, resolveProfiles]);

  // Load the next page when the user nears the end. Uses the oldest loaded moment's createdAt as the
  // `before` cursor (the feed is newest-first, so the oldest is the last item). Appends deduped by id,
  // and stops paging once a page returns fewer than PAGE_SIZE. The ref guard prevents the double-fire.
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    setPosts((current) => {
      const oldest = current[current.length - 1];
      if (!oldest) return current; // nothing loaded yet; initial load handles the first page
      loadingMoreRef.current = true;
      setLoadingMore(true);
      void (async () => {
        try {
          const tok = bearer || (await getToken());
          const page = await api.listMomentsFeed(tok, { before: oldest.createdAt, limit: PAGE_SIZE });
          if (page.length < PAGE_SIZE) setHasMore(false);
          setPosts((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const fresh = page.filter((p) => !seen.has(p.id));
            return fresh.length ? [...prev, ...fresh] : prev;
          });
          const ids = Array.from(new Set(page.map((p) => p.authorIdentityId)));
          await resolveProfiles(tok, ids);
        } catch {
          // Non-fatal: leave the list as-is; the user can pull-to-refresh to retry.
        } finally {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      })();
      return current;
    });
  }, [hasMore, bearer, getToken, resolveProfiles]);

  useEffect(() => { void load(); }, []);

  // Drop a moment from the board the instant it's deleted from the viewer (emitted on a successful
  // delete), so returning here never shows a stale, now-404 tile.
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('moment:deleted', (deletedId: string) => {
      setPosts((prev) => prev.filter((p) => p.id !== deletedId));
    });
    return () => sub.remove();
  }, []);

  // Register the cross-device view uploader once we have a bearer (cleared on unmount / token change), so
  // queued "seen" ids flush to POST /v1/moments/views.
  useEffect(() => {
    if (!bearer) return;
    setViewUploader((ids) => api.recordMomentViews(bearer, ids));
    return () => setViewUploader(null);
  }, [bearer]);

  // Returning to the board (not the first mount): settle posts seen last visit below the line right away
  // (instant re-snapshot), and quietly pull anything new if it has been a little while. No spinner, and
  // because this only runs on focus (never mid-scroll) the reorder lands exactly when the screen appears.
  // On blur, flush any views queued this visit so a navigate-away never loses them.
  useFocusEffect(
    useCallback(() => {
      if (firstFocusRef.current) {
        firstFocusRef.current = false;
      } else {
        setSeenSnapshot(snapshotSeen());
        if (Date.now() - lastLoadAtRef.current > 30_000) void load(true);
      }
      return () => flushViewsNow();
    }, [load]),
  );

  // Partition the feed against the frozen snapshot: fresh (unseen) posts first, then a "You're all caught
  // up" divider, then already-seen posts (dimmed). When everything is one bucket (a first-ever open, or
  // nothing new since last time) it is a plain trail with no divider; the end-of-list footer still says
  // caught up. postIndex runs continuously so the left/right trail rhythm flows down the whole board.
  const listRows = useMemo<ListRow[]>(() => {
    if (posts.length === 0) return [];
    const unseen: MomentDto[] = [];
    const seen: MomentDto[] = [];
    for (const p of posts) (seenSnapshot.has(p.id) ? seen : unseen).push(p);
    if (unseen.length === 0 || seen.length === 0) {
      return posts.map((p, i): ListRow => ({ kind: 'post', post: p, postIndex: i, seen: false }));
    }
    const rows: ListRow[] = [];
    let i = 0;
    for (const p of unseen) rows.push({ kind: 'post', post: p, postIndex: i++, seen: false });
    rows.push({ kind: 'divider' });
    for (const p of seen) rows.push({ kind: 'post', post: p, postIndex: i++, seen: true });
    return rows;
  }, [posts, seenSnapshot]);

  const unseenCount = useMemo(
    () => posts.reduce((n, p) => n + (seenSnapshot.has(p.id) ? 0 : 1), 0),
    [posts, seenSnapshot],
  );

  const onRefresh = () => {
    setRefreshing(true);
    void load(true);
  };

  const toggleLike = useCallback((post: MomentDto) => {
    // Optimistic update
    setPosts((prev) =>
      prev.map((p) =>
        p.id !== post.id ? p : {
          ...p,
          liked: !p.liked,
          likeCount: p.liked ? p.likeCount - 1 : p.likeCount + 1,
          myReaction: p.liked ? undefined : (p.myReaction ?? 'like'),
        },
      ),
    );
    void (async () => {
      try {
        const tok = bearer || await getToken();
        if (post.liked) {
          await api.unlikeMoment(tok, post.id);
        } else {
          await api.likeMoment(tok, post.id);
        }
      } catch {
        // Revert on failure
        setPosts((prev) =>
          prev.map((p) => p.id !== post.id ? p : post),
        );
      }
    })();
  }, [bearer, getToken]);

  const renderItem = ({ item }: { item: ListRow }) => {
    if (item.kind === 'divider') return <CaughtUpDivider />;
    const post = item.post;
    // Shorts (typed short, or a single-video moment) open the immersive full-screen vertical player;
    // photo moments keep opening the existing detail lightbox.
    const isShort = post.type === 'short' || (post.media.length === 1 && !!post.media[0]?.isVideo);
    return (
      <TrailPost
        post={post}
        profile={profiles.get(post.authorIdentityId)}
        index={item.postIndex}
        seen={item.seen}
        bearer={bearer}
        targetLang={targetLang}
        autoTranslate={autoTranslate}
        previewActive={post.id === activePreviewId}
        onOpen={() =>
          isShort
            ? router.push(`/short/${post.id}` as never)
            : router.push({ pathname: '/moment/[id]', params: { id: post.id } } as never)
        }
        onLikeToggle={() => toggleLike(post)}
      />
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: th.chatBg }]}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: th.border, backgroundColor: th.surface, paddingTop: insets.top + 12 }]}>
        <TouchableOpacity
          onPress={() => { if (router.canGoBack()) router.back(); }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={[styles.backBtn, { backgroundColor: th.grapeSoft }]}
          activeOpacity={0.7}
        >
          <BackIcon color={th.ink} size={20} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('Moments board')}</Text>
          <Text style={[styles.headerSub, { color: th.fg3 }]}>{t('Share your moments!')}</Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/saved' as never)}
          style={[styles.liveDot, { backgroundColor: th.grapeSoft }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t('Saved')}
        >
          <BookmarkIcon color={th.grapeDeep} size={18} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => router.push('/moment/compose' as never)}
          style={[styles.liveDot, { backgroundColor: th.sunSoft }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t('Post a moment')}
        >
          <BoltIcon color={th.sunDeep} size={18} />
        </TouchableOpacity>
      </View>

      {loading && !refreshing ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={[styles.errorText, { color: th.fg3 }]}>{error}</Text>
          <TouchableOpacity onPress={() => void load()} style={[styles.retryBtn, { backgroundColor: th.grape }]}>
            <Text style={styles.retryText}>{t('Retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={listRows}
          keyExtractor={(it) => (it.kind === 'divider' ? 'caughtup' : it.post.id)}
          renderItem={renderItem}
          extraData={activePreviewId}
          viewabilityConfigCallbackPairs={viewabilityPairsRef.current}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.6}
          ListHeaderComponent={
            posts.length > 0 ? (
              <Text style={[styles.intro, { color: th.fg3 }]}>
                {t('Today’s flutter')} {'·'}{' '}
                {unseenCount > 0
                  ? `${unseenCount} ${unseenCount === 1 ? t('new moment drifting in from your circle') : t('new moments drifting in from your circle')}`
                  : t('You’re all caught up')}
              </Text>
            ) : null
          }
          ItemSeparatorComponent={({ leadingItem, trailingItem }) =>
            (leadingItem as ListRow)?.kind === 'divider' || (trailingItem as ListRow)?.kind === 'divider'
              ? null
              : <TrailRibbon />
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={th.primary} />
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerSpinner}>
                <ActivityIndicator color={th.primary} size="small" />
              </View>
            ) : posts.length > 0 && !hasMore ? (
              <View style={styles.trailEnd}>
                <FlitNode size={22} grape={th.grape} coral={th.coral} ink={th.ink} />
                <Text style={[styles.trailEndText, { color: th.fg3 }]}>{t('You’re all caught up')}</Text>
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <FlitNode size={48} grape={th.grape} coral={th.coral} ink={th.ink} />
              <Text style={[styles.emptyTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('No moments yet')}</Text>
              <Text style={[styles.emptyBody, { color: th.fg3 }]}>
                {t('Share your first moment and let your circle see it.')}
              </Text>
            </View>
          }
        />
      )}

      {/* Floating compose button */}
      <TouchableOpacity
        onPress={() => router.push('/moment/compose' as never)}
        style={[styles.fab, { backgroundColor: th.grape, bottom: insets.bottom + 24 }]}
        activeOpacity={0.85}
      >
        <PlusIcon color="#fff" size={26} />
      </TouchableOpacity>
    </View>
  );
}

// The dashed flight-path ribbon segment between posts (rides the center).
function TrailRibbon() {
  const th = useTheme();
  return (
    <View style={styles.ribbonWrap} pointerEvents="none">
      <Svg width={2} height={28} viewBox="0 0 2 28">
        <Path d="M1 0 V28" stroke={th.grape} strokeWidth={2} strokeDasharray="2,5" strokeLinecap="round" opacity={0.45} />
      </Svg>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Inline SVG icons (no native dep)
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

function LayersIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 2 2 7l10 5 10-5-10-5z" />
      <Path d="M2 17l10 5 10-5M2 12l10 5 10-5" />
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

function PlusIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round">
      <Path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

function BackIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M15 18l-6-6 6-6" />
    </Svg>
  );
}

function BoltIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
      <Path d="M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5z" />
    </Svg>
  );
}

function BookmarkIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingBottom: 14,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 24, letterSpacing: -0.2 },
  headerSub: { fontSize: 13, fontFamily: fonts.body, marginTop: -1 },
  liveDot: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  errorText: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 32 },
  retryBtn: { borderRadius: radii.pill, paddingVertical: 9, paddingHorizontal: 22 },
  retryText: { color: '#fff', fontSize: 14, fontFamily: fonts.bodyBold },
  list: { paddingHorizontal: 16, paddingTop: 6 },
  intro: { fontSize: 13, fontFamily: fonts.bodyMedium, textAlign: 'center', lineHeight: 18, marginBottom: 10, paddingHorizontal: 18 },

  // Trail
  trailRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trailRowSeen: { opacity: 0.5 },
  ribbonWrap: { alignItems: 'center', justifyContent: 'center', height: 28 },

  // "You're all caught up" divider between fresh and already-seen posts
  divider: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 18 },
  dividerLine: { flex: 1, height: 1, borderRadius: 1, opacity: 0.7 },
  dividerPill: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dividerText: { fontSize: 13, fontFamily: fonts.bodyExtraBold, letterSpacing: 0.1 },
  dividerSub: { fontSize: 10.5, fontFamily: fonts.bodyMedium, marginTop: 1 },

  // Media
  mediaWrap: { flexGrow: 0, flexShrink: 0, overflow: 'hidden' },
  mediaClip: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  portalScrim: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'transparent',
    borderBottomWidth: 60,
    borderBottomColor: 'rgba(74,58,85,0.22)',
  },
  shortPill: {
    position: 'absolute', top: 8, right: 8,
    paddingHorizontal: 9, paddingVertical: 3, borderRadius: radii.pill,
  },
  shortPillText: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 10, letterSpacing: 0.4 },
  portalPlay: {
    position: 'absolute', left: '50%', top: '50%',
    marginLeft: -22, marginTop: -22,
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },
  durChip: {
    position: 'absolute', right: 8, bottom: 8,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill,
    backgroundColor: 'rgba(20,20,63,0.55)',
  },
  durChipText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 10.5 },
  pin: {
    position: 'absolute', top: 7, left: 7,
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingLeft: 3, paddingRight: 9, paddingVertical: 3,
    borderRadius: radii.pill, maxWidth: '88%',
  },
  pinName: { fontFamily: fonts.bodyExtraBold, fontSize: 11.5, flexShrink: 1 },
  pinTime: { fontFamily: fonts.bodyMedium, fontSize: 10 },

  // Butterfly node
  node: {
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
    zIndex: 3,
  },

  // Caption bubble
  bubbleCol: { flex: 1, minWidth: 0 },
  bubble: { borderRadius: 16, paddingHorizontal: 13, paddingVertical: 11 },
  tail: {
    position: 'absolute', top: 22,
    width: 14, height: 14, borderRadius: 3,
    transform: [{ rotate: '45deg' }],
  },
  bubbleText: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18 },
  xlPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    marginTop: 8, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill,
  },
  xlPillText: { fontFamily: fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.2 },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 9 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statText: { fontFamily: fonts.bodyBold, fontSize: 11 },

  // Load-more spinner + trail end + empty
  footerSpinner: { paddingVertical: 22, alignItems: 'center' },
  trailEnd: { alignItems: 'center', gap: 6, paddingTop: 16 },
  trailEndText: { fontSize: 12.5, fontFamily: fonts.bodyMedium },
  empty: { alignItems: 'center', justifyContent: 'center', paddingTop: 72, gap: 12 },
  emptyTitle: { fontSize: 20 },
  emptyBody: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 40, lineHeight: 19 },

  fab: {
    position: 'absolute', right: 20,
    width: 56, height: 56, borderRadius: 28,
    alignItems: 'center', justifyContent: 'center',
    ...Platform.select({
      ios: { shadowColor: '#C98BB0', shadowOpacity: 0.45, shadowOffset: { width: 0, height: 6 }, shadowRadius: 14 },
      android: { elevation: 8 },
    }),
  },
});
