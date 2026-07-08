/**
 * Memory Lane · FLASHBACK -- cinematic full-screen viewer for a single moment.
 *
 * Faithful mobile adaptation of the web MemoryFlashback.tsx (.mf-* in memory-lane.css). This pass
 * re-aligns the VISUALS to the web: the deep-indigo stage (#0E0E28), the living Ken-Burns photo, the
 * warm light-leak + vignette + top/bottom gradients, the Fredoka "two years ago" eyebrow with its
 * uppercase date sub, the caption in the user's own voice with a glass "in your words" toggle, the
 * glass heart pill (coral when loved) + position + share, and the glass prev/next travel pills.
 *
 * What it does (behavior, preserved):
 * - Full-bleed background with a slow Ken-Burns pan + zoom (Reanimated withRepeat/withTiming).
 * - "Two years ago" / "Last month" eyebrow (same timeAgo algorithm as web).
 * - Caption auto-translated via translateInbound (seamless, no confirm step, Principle 5).
 * - Tap anywhere to advance to the next memory; swipe-down or X to close.
 * - Multi-photo auto-advance (4.6 s, same as web), with photo dots.
 *
 * Simplifications vs web (documented):
 * - No drifting "memory dust" or fluttering-butterfly particles (each would need a Reanimated loop;
 *   omitted, as in the prior pass).
 * - The light-leak / vignette are layered translucent Views (no CSS radial-gradient / mix-blend on
 *   native, and expo-linear-gradient is not a dependency).
 * - No comment echoes panel, no "who was there" row (too much screen on mobile; omitted).
 *
 * Data flow:
 * - Route param: `id` (moment id). Loads listMyMoments to build the sequence (same as Memory Lane),
 *   sorted oldest-first, so the user can travel through time. Works opened directly too.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../../src/lib/auth';
import { api, mediaUrl, type MomentDto, type MomentMedia } from '../../src/lib/api';
import { useTheme, fonts } from '../../src/theme';
import { t, getLocale } from '../../src/lib/i18n';
import { translateInbound, languageLabel } from '../../src/lib/translation';

// Web stage background (deep indigo), matches .mf-root in memory-lane.css.
const STAGE_BG = '#0E0E28';

// ---------------------------------------------------------------------------
// Eyebrow: "Two years ago", "Last month", etc. -- same algorithm as web timeAgo()
// ---------------------------------------------------------------------------
function timeAgo(iso: string): { big: string; sub: string } {
  const then = new Date(iso);
  const now  = new Date();
  const days = Math.floor((now.getTime() - then.getTime()) / 86400000);
  const weekday  = then.toLocaleDateString(undefined, { weekday: 'long' });
  const fullDate = `${weekday} · ${then.getDate()} ${then.toLocaleDateString(undefined, { month: 'long' })} ${then.getFullYear()}`;

  let months = (now.getFullYear() - then.getFullYear()) * 12 + (now.getMonth() - then.getMonth());
  if (now.getDate() < then.getDate()) months -= 1;
  const years     = Math.floor(months / 12);
  const remMonths = months % 12;
  const onThisDay = years >= 1 && now.getMonth() === then.getMonth() && now.getDate() === then.getDate();

  let big: string;
  let sub = fullDate;

  if (days <= 0)       big = t('Today');
  else if (days === 1) big = t('Yesterday');
  else if (days < 7)   big = `${days} ${t('days ago')}`;
  else if (onThisDay)  {
    big = t('On this day');
    sub = `${years} ${years === 1 ? t('year ago') : t('years ago')} · ${fullDate}`;
  } else if (months < 1) {
    const w = Math.max(1, Math.round(days / 7));
    big = `${w} ${w === 1 ? t('week ago') : t('weeks ago')}`;
  } else if (months < 12) {
    big = months === 1 ? t('A month ago') : `${months} ${t('months ago')}`;
  } else if (remMonths === 0) {
    big = years === 1 ? t('A year ago') : `${years} ${t('years ago')}`;
  } else {
    const yPart = years === 1 ? t('A year') : `${years} ${t('years')}`;
    big = `${yPart} ${t('and')} ${remMonths} ${remMonths === 1 ? t('month') : t('months')} ${t('ago')}`;
  }

  return { big, sub };
}

// ---------------------------------------------------------------------------
// Ken-Burns hook: slow animated pan + zoom on the background image (web mfKen)
// ---------------------------------------------------------------------------
function useKenBurns() {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const scale      = useSharedValue(1);

  useEffect(() => {
    const DUR = 14000;
    translateX.value = withRepeat(
      withSequence(withTiming(-18, { duration: DUR }), withTiming(18, { duration: DUR })),
      -1, true,
    );
    translateY.value = withRepeat(
      withSequence(withTiming(-12, { duration: DUR * 1.3 }), withTiming(12, { duration: DUR * 1.3 })),
      -1, true,
    );
    scale.value = withRepeat(
      withSequence(withTiming(1.16, { duration: DUR }), withTiming(1.02, { duration: DUR })),
      -1, true,
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));
}

// ---------------------------------------------------------------------------
// Caption with seamless translation (Principle 5) + glass "in your words" pill
// ---------------------------------------------------------------------------
function Caption({ text, senderId, bearer }: { text: string; senderId: string; bearer: string }) {
  const [translated, setTranslated] = useState<string | null>(null);
  const [sourceLang, setSourceLang] = useState<string | undefined>(undefined);
  const [showOrig, setShowOrig] = useState(false);

  useEffect(() => {
    setTranslated(null);
    setSourceLang(undefined);
    setShowOrig(false);
    if (!text.trim() || !bearer) return;
    let cancelled = false;
    const target = getLocale();
    void (async () => {
      const r = await translateInbound(bearer, text, target, senderId);
      if (cancelled || !r || r.sameLanguage) return;
      setTranslated(r.translatedText);
      setSourceLang(r.sourceLanguage);
    })();
    return () => { cancelled = true; };
  }, [bearer, text, senderId]);

  const shown = translated && !showOrig ? translated : text;

  return (
    <View style={capS.wrap}>
      <Text style={capS.body}>{shown}</Text>
      {translated ? (
        <TouchableOpacity style={capS.xl} onPress={() => setShowOrig((v) => !v)} activeOpacity={0.8}>
          <Svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" />
            <Path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18" />
          </Svg>
          <Text style={capS.xlText}>
            {showOrig
              ? t('Show translation')
              : `${t('In your words')}${sourceLang ? ` · ${languageLabel(sourceLang)}` : ''}`}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const capS = StyleSheet.create({
  wrap: { marginBottom: 4 },
  body: {
    fontSize: 25, fontFamily: fonts.displayMedium, color: '#fff', lineHeight: 30,
    textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 16,
  },
  xl: {
    marginTop: 7, alignSelf: 'flex-start',
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 11, paddingVertical: 4, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  xlText: { color: '#fff', fontSize: 11.5, fontFamily: fonts.bodyBold },
});

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function FlashbackScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const th     = useTheme();
  const getToken = useApiToken();

  const [bearer, setBearer]   = useState('');
  const [posts, setPosts]     = useState<MomentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [slideIdx, setSlideIdx] = useState(0); // current photo within the moment

  // Find the current moment by id
  const postIndex = posts.findIndex((p) => p.id === id);
  const post = postIndex >= 0 ? posts[postIndex]! : null;

  // Load all the user's moments to build the sequence
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        setBearer(tok);
        const rows = await api.listMyMoments(tok, { limit: 500 });
        const sorted = [...rows].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
        if (alive) setPosts(sorted);
      } catch { /* leave empty */ }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [getToken]);

  // Auto-advance slides within the moment
  const media = post?.media ?? [];
  useEffect(() => {
    if (media.length < 2) return;
    const id2 = setInterval(() => setSlideIdx((sx) => (sx + 1) % media.length), 4600);
    return () => clearInterval(id2);
  }, [media.length, id]);

  // Ken-Burns style on the background
  const kbStyle = useKenBurns();

  // Tap to advance to next moment
  const goNext = useCallback(() => {
    if (postIndex < 0 || postIndex >= posts.length - 1) return;
    const next = posts[postIndex + 1]!;
    router.replace({ pathname: '/flashback/[id]', params: { id: next.id } } as never);
  }, [postIndex, posts, router]);

  const goPrev = useCallback(() => {
    if (postIndex <= 0) return;
    const prev = posts[postIndex - 1]!;
    router.replace({ pathname: '/flashback/[id]', params: { id: prev.id } } as never);
  }, [postIndex, posts, router]);

  // Swipe-down to close.
  // .runOnJS(true): .onBegin/.onEnd read+write a plain React ref (swipeStartY), which
  // does not round-trip across the UI-thread worklet boundary under Reanimated 4 (the
  // close would silently never fire, and the ref write can throw). Running on the JS
  // thread makes the ref work; there is no per-frame animation here so it costs nothing.
  const swipeStartY = useRef(0);
  const swipeGesture = Gesture.Pan()
    .runOnJS(true)
    .onBegin((e) => { swipeStartY.current = e.y; })
    .onEnd((e) => {
      if (e.y - swipeStartY.current > 80) {
        router.back();
      }
    });

  if (loading) {
    return (
      <View style={[fb.root, fb.centerFill]}>
        <ActivityIndicator color="#fff" size="large" />
      </View>
    );
  }

  if (!post) {
    return (
      <View style={[fb.root, fb.centerFill]}>
        <Text style={{ color: '#fff', fontSize: 15, fontFamily: fonts.bodySemiBold }}>{t('Memory not found')}</Text>
        <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 20 }}>
          <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 13, fontFamily: fonts.bodyMedium }}>{t('Go back')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const cur = media[slideIdx] ?? media[0];
  const bgUrl = cur?.isVideo ? cur.poster : cur?.url;
  const when = timeAgo(post.createdAt);
  const hasPrev = postIndex > 0;
  const hasNext = postIndex < posts.length - 1;
  const liked = !!post.myReaction;

  return (
    <GestureDetector gesture={swipeGesture}>
      <View style={fb.root}>
        {/* Full-bleed background with Ken-Burns */}
        <Animated.View style={[StyleSheet.absoluteFill, kbStyle]}>
          {bgUrl ? (
            <Image source={{ uri: mediaUrl(bgUrl) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: th.grape }]} />
          )}
        </Animated.View>

        {/* Dim wash so foreground text always reads */}
        <View style={fb.wash} pointerEvents="none" />

        {/* Warm light-leak: two soft color washes (marigold top-right, grape bottom-left) */}
        <View style={[fb.leakTop, { backgroundColor: th.sun }]} pointerEvents="none" />
        <View style={[fb.leakBottom, { backgroundColor: th.grape }]} pointerEvents="none" />

        {/* Edge vignette + top/bottom legibility gradients */}
        <View style={fb.topGrad} pointerEvents="none" />
        <View style={fb.botGrad} pointerEvents="none" />

        {/* Photo dots (multi-photo indicator), top-center */}
        {media.length > 1 && (
          <View style={[fb.dots, { top: insets.top + 14 }]} pointerEvents="box-none">
            {media.map((_m: MomentMedia, i: number) => (
              <Pressable
                key={i}
                onPress={() => setSlideIdx(i)}
                hitSlop={6}
                style={[fb.dot, { backgroundColor: i === slideIdx ? '#fff' : 'rgba(255,255,255,0.45)' }]}
              />
            ))}
          </View>
        )}

        {/* Close button (glass circle) */}
        <TouchableOpacity
          style={[fb.closeBtn, { top: insets.top + 12 }]}
          onPress={() => router.back()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          activeOpacity={0.8}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M6 6l12 12M18 6 6 18" />
          </Svg>
        </TouchableOpacity>

        {/* Eyebrow -- time ago */}
        <Pressable style={[fb.whenWrap, { top: insets.top + 14 }]} onPress={goNext}>
          <Text style={fb.whenBig}>{when.big}</Text>
          <Text style={fb.whenSub}>{when.sub.toUpperCase()}</Text>
        </Pressable>

        {/* Tap zone (advances to next memory) */}
        <Pressable style={fb.tapZone} onPress={goNext} />

        {/* Travel-through-time pills, anchored at the vertical centre like the web */}
        {hasPrev && (
          <TouchableOpacity style={[fb.nav, fb.navPrev]} onPress={goPrev} activeOpacity={0.8}>
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
              <Path d="m15 18-6-6 6-6" />
            </Svg>
            <Text style={fb.navLabel}>{t('earlier')}</Text>
          </TouchableOpacity>
        )}
        {hasNext && (
          <TouchableOpacity style={[fb.nav, fb.navNext]} onPress={goNext} activeOpacity={0.8}>
            <Text style={fb.navLabel}>{t('later')}</Text>
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
              <Path d="m9 18 6-6-6-6" />
            </Svg>
          </TouchableOpacity>
        )}

        {/* Content overlay at the bottom */}
        <View style={[fb.content, { paddingBottom: insets.bottom + 22 }]}>
          {/* Caption (auto-translated, Principle 5) */}
          {post.caption ? (
            <Caption text={post.caption} senderId={post.authorIdentityId} bearer={bearer} />
          ) : null}

          {/* Actions row: heart pill, position, share (glass) */}
          <View style={fb.acts}>
            <View style={[fb.heart, liked ? { backgroundColor: th.coral } : null]}>
              <Svg width={18} height={18} viewBox="0 0 24 24" fill={liked ? '#fff' : 'none'} stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <Path d="M19 14c1.5-1.5 3-3.4 3-5.5A4.5 4.5 0 0 0 12 6 4.5 4.5 0 0 0 2 8.5c0 2.1 1.5 4 3 5.5l7 7 7-7Z" />
              </Svg>
              <Text style={fb.heartText}>
                {post.type === 'short' ? `${post.likeCount} ${t('views')}` : post.likeCount}
              </Text>
            </View>
            <Text style={fb.pos}>
              {postIndex + 1} {t('of')} {posts.length}
            </Text>
            <View style={fb.share}>
              <Svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <Path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                <Path d="M16 6l-4-4-4 4M12 2v13" />
              </Svg>
            </View>
          </View>
        </View>
      </View>
    </GestureDetector>
  );
}

const fb = StyleSheet.create({
  root: { flex: 1, backgroundColor: STAGE_BG },
  centerFill: { justifyContent: 'center', alignItems: 'center' },

  // dim wash over the photo
  wash: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(14,14,40,0.30)' },

  // warm light-leak washes (soft, low opacity)
  leakTop: {
    position: 'absolute', top: -120, right: -120,
    width: 360, height: 360, borderRadius: 360,
    opacity: 0.22,
  },
  leakBottom: {
    position: 'absolute', bottom: -140, left: -120,
    width: 360, height: 360, borderRadius: 360,
    opacity: 0.20,
  },

  // legibility gradients (flat dark bands; indigo-tinted at the bottom like the web)
  topGrad: {
    position: 'absolute', top: 0, left: 0, right: 0, height: 170,
    backgroundColor: 'rgba(0,0,0,0.42)',
  },
  botGrad: {
    position: 'absolute', bottom: 0, left: 0, right: 0, height: 300,
    backgroundColor: 'rgba(8,6,20,0.62)',
  },

  dots: {
    position: 'absolute', left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'center', gap: 6,
    zIndex: 6,
  },
  dot: { width: 7, height: 7, borderRadius: 3.5 },

  closeBtn: {
    position: 'absolute', right: 16,
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
    zIndex: 8,
  },

  whenWrap: { position: 'absolute', left: 20, right: 64, zIndex: 7 },
  whenBig: {
    fontSize: 30, fontFamily: fonts.displaySemiBold, color: '#fff', lineHeight: 33,
    textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 18,
  },
  whenSub: {
    fontSize: 11, fontFamily: fonts.bodyBold, color: 'rgba(255,255,255,0.82)',
    letterSpacing: 0.9, marginTop: 4,
    textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },

  // invisible tap zone covering most of the screen (advances to next)
  tapZone: { ...StyleSheet.absoluteFill, zIndex: 2 },

  // travel pills at vertical centre
  nav: {
    position: 'absolute', top: '50%', marginTop: -19,
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
    zIndex: 8,
  },
  navPrev: { left: 12 },
  navNext: { right: 12 },
  navLabel: { color: '#fff', fontSize: 11, fontFamily: fonts.bodyBold },

  content: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    paddingHorizontal: 20,
    zIndex: 7,
  },
  acts: {
    flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 13,
  },
  heart: {
    flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingHorizontal: 15, paddingVertical: 8, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  heartText: { color: '#fff', fontSize: 13.5, fontFamily: fonts.bodyExtraBold },
  pos: { color: 'rgba(255,255,255,0.6)', fontSize: 11.5, fontFamily: fonts.bodyBold },
  share: {
    marginLeft: 'auto',
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
  },
});
