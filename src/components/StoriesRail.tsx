/**
 * StoriesRail -- Facebook-style stories tray at the top of the chats list.
 *
 * A horizontal row of rounded PREVIEW CARDS (not the old circular bubbles). The first card is
 * "Your story" (a Create card when you have none, or your latest story when you do). Every other card
 * shows an author's latest story as the card background -- image, video, or a text card -- with a ringed
 * avatar top-left and the name at the bottom. As you scroll, only the single most-visible VIDEO card
 * autoplays (muted, looping) at a time; the rest stay static. That mirrors Facebook and avoids running a
 * wall of video decoders at once (battery).
 *
 * Data + contract are unchanged from the circular-bubble version: stories are grouped by author
 * (groupByAuthor), profiles resolved, and tapping a card calls onViewStories(groups, index, profiles),
 * or onCompose() for an empty "Your story". AuthorGroup is still exported.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  type ViewToken,
} from 'react-native';
// expo-image: decodes at rendered size + memory-disk cache (same pattern as Avatar).
import { Image } from 'expo-image';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useFocusEffect } from 'expo-router';
import { useTheme, fonts } from '../theme';
import { api, mediaUrl, type StoryDto, type ChatProfileDto } from '../lib/api';

// Focus-refresh bookkeeping (module scope, survives remounts). The rail refetches on focus only
// when a new story was just posted (dirty) or the data is stale; see the useFocusEffect below.
let storiesRailDirty = false;
let lastRailLoadAt = 0;

/** Called by the story composer after a successful post so the rail refreshes on the very next
 *  focus (the original guarantee: your new story appears the moment you land back on Chats). */
export function markStoriesRailDirty(): void {
  storiesRailDirty = true;
}
import { AddIcon } from './icons';
import { t as tr } from '../lib/i18n';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AuthorGroup {
  authorId: string;
  stories: StoryDto[];
  /** True when EVERY one of this author's stories has been viewed by me (StoryDto.viewedByMe).
   * The backend now provides viewedByMe (listVisibleStories); it is undefined on older servers,
   * which we treat as not-yet-viewed, so those servers behave exactly as before (ring stays "unseen"). */
  allViewed: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function groupByAuthor(stories: StoryDto[], meId: string): AuthorGroup[] {
  const map = new Map<string, StoryDto[]>();
  for (const s of stories) {
    const arr = map.get(s.authorIdentityId) ?? [];
    arr.push(s);
    map.set(s.authorIdentityId, arr);
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => a.postedAt.localeCompare(b.postedAt));
  }
  const groups: AuthorGroup[] = Array.from(map.entries()).map(([authorId, list]) => ({
    authorId,
    stories: list,
    // Seen only when every story is explicitly viewedByMe === true. undefined (older server) -> unseen.
    allViewed: list.every((s) => s.viewedByMe === true),
  }));
  groups.sort((a, b) => {
    // "Your story" always leads.
    if (a.authorId === meId) return -1;
    if (b.authorId === meId) return 1;
    // Then unseen authors before fully-seen ones (Instagram/Facebook ordering).
    if (a.allViewed !== b.allViewed) return a.allViewed ? 1 : -1;
    // Within each bucket, most recent story first.
    const aLast = a.stories[a.stories.length - 1]!.postedAt;
    const bLast = b.stories[b.stories.length - 1]!.postedAt;
    return bLast.localeCompare(aLast);
  });
  return groups;
}

/** The author's most recent story -- the one shown as the card preview. */
function latestOf(g: AuthorGroup): StoryDto | undefined {
  return g.stories[g.stories.length - 1];
}
function storyUrl(s?: StoryDto): string | undefined {
  const u = s?.mediaRef?.['url'];
  return typeof u === 'string' ? u : undefined;
}

const CARD_W = 106;
const CARD_H = 152;
const AV = 34;

// ---------------------------------------------------------------------------
// The one active video. Mounted only for the most-visible video card, so a
// single decoder runs at a time (released on unmount when the active card changes).
// ---------------------------------------------------------------------------

function CardVideo({ url }: { url: string }) {
  const player = useVideoPlayer(mediaUrl(url) ?? null, (p) => {
    p.loop = true;
    p.muted = true;
  });
  useEffect(() => {
    // Guarded like every other play/pause in the app: expo-video can release the native player
    // out from under the JS handle when the active card churns, and calling into a released
    // player is a FATAL NativeSharedObjectNotFoundException. This was the one bare call left.
    try { player.play(); } catch { /* already released */ }
    return () => {
      try { player.pause(); } catch { /* already released */ }
    };
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

// ---------------------------------------------------------------------------
// One preview card
// ---------------------------------------------------------------------------

interface CardData {
  /** 'me' for the leading card, else the authorId. */
  key: string;
  isMe: boolean;
  /** null only for the empty "Your story" Create card. */
  group: AuthorGroup | null;
  profile?: ChatProfileDto;
  name: string;
}

function StoryCard({ data, isActive, onPress, onAddStory }: { data: CardData; isActive: boolean; onPress: () => void; onAddStory: () => void }) {
  const t = useTheme();
  const g = data.group;
  const latest = g ? latestOf(g) : undefined;
  const url = storyUrl(latest);
  const isVideo = latest?.kind === 'video' && !!url;
  const isText = latest?.kind === 'text';
  const isImage = !!url && !isVideo && !isText;
  const isCreate = data.isMe && !g;
  const unseen = g ? !g.allViewed : false;
  const ringColor = unseen ? t.grape : t.borderStrong;
  const avatarUrl = data.profile?.avatarUrl ? mediaUrl(data.profile.avatarUrl) : undefined;
  const initial = (data.name || '?').slice(0, 1).toUpperCase();

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onPress}
      style={[cardStyles.card, { backgroundColor: t.grapeSoft, borderColor: t.border }]}
    >
      {/* Background media / placeholder */}
      {isCreate ? (
        avatarUrl ? (
          <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: t.grapeSoft }]} />
        )
      ) : isVideo ? (
        isActive ? (
          <CardVideo url={url as string} />
        ) : (
          <View style={StyleSheet.absoluteFill}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" blurRadius={6} />
            ) : (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: t.grapeSoft }]} />
            )}
          </View>
        )
      ) : isImage ? (
        <Image source={{ uri: mediaUrl(url) }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
      ) : isText ? (
        <View style={[StyleSheet.absoluteFill, cardStyles.textBg, { backgroundColor: t.grape }]}>
          <Text style={cardStyles.textBody} numberOfLines={4}>{latest?.body ?? ''}</Text>
        </View>
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: t.grapeSoft }]} />
      )}

      {/* Play badge over a video preview that is not the active (playing) one */}
      {isVideo && !isActive ? (
        <View style={cardStyles.playBadge} pointerEvents="none">
          <View style={cardStyles.playTri} />
        </View>
      ) : null}

      {/* Bottom scrim so the name stays legible over any media */}
      {!isCreate ? <View style={cardStyles.scrim} pointerEvents="none" /> : null}

      {/* Create-card footer: a + and "Create story" */}
      {isCreate ? (
        <View style={[cardStyles.createFooter, { backgroundColor: t.surface }]}>
          <View style={[cardStyles.createPlus, { backgroundColor: t.grape, borderColor: t.surface }]}>
            <AddIcon size={15} color="#fff" />
          </View>
          <Text style={[cardStyles.createLbl, { color: t.ink }]} numberOfLines={1}>{tr('Create story')}</Text>
        </View>
      ) : null}

      {/* Ringed avatar, top-left (the Create card uses its avatar as the background instead) */}
      {!isCreate ? (
        <View style={[cardStyles.avRing, { borderColor: ringColor, backgroundColor: t.surface }]}>
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={cardStyles.avImg} contentFit="cover" cachePolicy="memory-disk" />
          ) : (
            <View style={[cardStyles.avFill, { backgroundColor: t.primary }]}>
              <Text style={cardStyles.avInitial}>{initial}</Text>
            </View>
          )}
        </View>
      ) : null}

      {/* "+" badge on my OWN existing story: its own tap target that opens the composer to add
          ANOTHER story. The card body still opens the viewer; this badge captures its own taps
          (RN grants the touch to the innermost responder), so the two never conflict. Without this,
          there was no way to post a second story once you had one. */}
      {data.isMe && g ? (
        <TouchableOpacity
          onPress={onAddStory}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={tr('Add to story')}
          style={[cardStyles.addBadge, { backgroundColor: t.grape, borderColor: t.surface }]}
        >
          <AddIcon size={10} color="#fff" />
        </TouchableOpacity>
      ) : null}

      {/* Name */}
      {!isCreate ? (
        <Text style={cardStyles.name} numberOfLines={1}>{data.name}</Text>
      ) : null}
    </TouchableOpacity>
  );
}

// ---------------------------------------------------------------------------
// StoriesRail
// ---------------------------------------------------------------------------

interface Props {
  bearer: string;
  myId: string;
  /** Called when the caller wants to create a new story. */
  onCompose: () => void;
  /** Called when the caller taps a story card. Passes the group index. */
  onViewStories: (groups: AuthorGroup[], startIndex: number, profiles: Map<string, ChatProfileDto>) => void;
  /** Reload trigger: pass a counter that increments to force a refetch. */
  reloadKey?: number;
}

export function StoriesRail({ bearer, myId, onCompose, onViewStories, reloadKey }: Props) {
  const t = useTheme();
  const [stories, setStories] = useState<StoryDto[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(true);
  // Which card's video is currently playing (its key). Only one plays at a time.
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api.listStories(bearer, 50);
      lastRailLoadAt = Date.now();
      // Clear the dirty flag only on a SUCCESSFUL load: clearing it up front lost the
      // just-posted story when the load failed (offline blip), until the staleness window.
      storiesRailDirty = false;
      // Identity-preserving: skip the setState when nothing changed, so a focus refresh with
      // unchanged data does not re-render the rail (and every card) mid pop-animation.
      setStories((prev) => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
      const authorIds = Array.from(new Set(list.map((s) => s.authorIdentityId)));
      if (authorIds.length > 0) {
        try {
          const resolved = await api.resolveChatProfiles(bearer, authorIds);
          const map = new Map<string, ChatProfileDto>();
          for (const p of resolved) map.set(p.identityId, p);
          setProfiles((prev) =>
            JSON.stringify(Array.from(prev.entries())) === JSON.stringify(Array.from(map.entries())) ? prev : map,
          );
        } catch {
          // Non-fatal -- names will fall back to "..."
        }
      }
    } catch {
      // Non-fatal -- a story load failure should never block the chat list.
    } finally {
      setLoading(false);
    }
  }, [bearer]);

  // Reload when the Chats screen regains focus, but only when there is a REASON: the story
  // composer just posted (dirty flag), or the data is 30s+ stale. Refetching on every single
  // focus fired a 2-request burst + full rail re-render during every back-swipe pop animation.
  // The dirty flag keeps the original guarantee (a story you just posted appears immediately).
  useFocusEffect(
    useCallback(() => {
      if (storiesRailDirty || Date.now() - lastRailLoadAt > 30000) {
        void load(); // load() clears the dirty flag on success
      }
    }, [load]),
  );
  // Still honor an explicit external reload trigger if one is ever wired.
  useEffect(() => { if (reloadKey) void load(); }, [reloadKey, load]);

  const groups = useMemo(
    () => groupByAuthor(stories, myId),
    [stories, myId],
  );

  const handleBubbleTap = useCallback((authorId: string) => {
    const idx = groups.findIndex((g) => g.authorId === authorId);
    if (idx >= 0) onViewStories(groups, idx, profiles);
  }, [groups, profiles, onViewStories]);

  // Build the card list: leading "Your story" card, then every other author (most-recent first).
  const cards = useMemo<CardData[]>(() => {
    const myGroup = groups.find((g) => g.authorId === myId) ?? null;
    const me: CardData = { key: 'me', isMe: true, group: myGroup, profile: profiles.get(myId), name: tr('Your story') };
    const others = groups
      .filter((g) => g.authorId !== myId)
      .map<CardData>((g) => {
        const p = profiles.get(g.authorId);
        return { key: g.authorId, isMe: false, group: g, profile: p, name: p?.displayName?.split(' ')[0] ?? '…' };
      });
    return [me, ...others];
  }, [groups, profiles, myId]);

  // Autoplay only the most-visible card's video. Stable refs (RN forbids changing these on the fly).
  const onViewRef = useRef((info: { viewableItems: ViewToken[]; changed: ViewToken[] }) => {
    const first = info.viewableItems.find((v) => v.isViewable && v.key !== 'me');
    if (first && first.key != null) setActiveKey(String(first.key));
  });
  const viewCfgRef = useRef({ itemVisiblePercentThreshold: 55 });

  if (loading) {
    return (
      <View style={styles.rail}>
        <View style={styles.railContent}>
          <ActivityIndicator color={t.primary} size="small" />
        </View>
      </View>
    );
  }

  return (
    <FlatList
      data={cards}
      keyExtractor={(c) => c.key}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.rail}
      contentContainerStyle={styles.railContent}
      extraData={activeKey}
      onViewableItemsChanged={onViewRef.current}
      viewabilityConfig={viewCfgRef.current}
      renderItem={({ item }) => (
        <StoryCard
          data={item}
          isActive={item.key === activeKey}
          onAddStory={onCompose}
          onPress={() => {
            if (item.isMe && !item.group) { onCompose(); return; }
            handleBubbleTap(item.isMe ? myId : item.key);
          }}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  rail: {},
  railContent: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'flex-start',
  },
});

const cardStyles = StyleSheet.create({
  card: {
    width: CARD_W,
    height: CARD_H,
    borderRadius: 14,
    overflow: 'hidden',
    marginRight: 10,
    borderWidth: 1,
    position: 'relative',
    // soft warm lift, matching the app's card shadows
    shadowColor: '#4A3A55',
    shadowOpacity: 0.16,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
    elevation: 3,
  },
  scrim: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 58,
    backgroundColor: 'rgba(20,12,28,0.34)',
  },
  name: {
    position: 'absolute', left: 8, right: 8, bottom: 8,
    color: '#fff', fontSize: 12, fontFamily: fonts.bodyExtraBold,
    textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },
  avRing: {
    position: 'absolute', top: 8, left: 8,
    width: AV + 6, height: AV + 6, borderRadius: (AV + 6) / 2,
    borderWidth: 3, alignItems: 'center', justifyContent: 'center',
  },
  avImg: { width: AV, height: AV, borderRadius: AV / 2 },
  avFill: { width: AV, height: AV, borderRadius: AV / 2, alignItems: 'center', justifyContent: 'center' },
  avInitial: { color: '#fff', fontSize: 14, fontFamily: fonts.displaySemiBold },
  addBadge: {
    position: 'absolute', top: 8 + AV - 8, left: 8 + AV - 8,
    width: 18, height: 18, borderRadius: 9, borderWidth: 2,
    alignItems: 'center', justifyContent: 'center',
  },
  playBadge: {
    position: 'absolute', top: '42%', left: '50%',
    marginLeft: -18, marginTop: -18,
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.42)',
    alignItems: 'center', justifyContent: 'center',
  },
  playTri: {
    width: 0, height: 0,
    borderTopWidth: 7, borderBottomWidth: 7, borderLeftWidth: 12,
    borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: '#fff',
    marginLeft: 3,
  },
  textBg: { alignItems: 'center', justifyContent: 'center', padding: 10 },
  textBody: { color: '#fff', fontSize: 13, fontFamily: fonts.bodyBold, textAlign: 'center', lineHeight: 18 },
  createFooter: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 50,
    alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 6,
  },
  createPlus: {
    width: 26, height: 26, borderRadius: 13, borderWidth: 3,
    alignItems: 'center', justifyContent: 'center', marginTop: -16,
  },
  createLbl: { fontSize: 10.5, fontFamily: fonts.bodyBold, textAlign: 'center' },
});
