/**
 * Memory Lane -- zoomable timeline of the user's own moments.
 *
 * Faithful mobile adaptation of the web MemoryLane.tsx (apps/narratalk-web). The lane engine
 * (log-scale pixels-per-day, cursor-anchored zoom, the organic multi-harmonic meander, clustering,
 * viewport culling) mirrors the web math exactly. This pass re-aligns the VISUALS to the web:
 * the search-first header, the dotted meander with knob stations, the butterfly node in its white
 * disc, the day card with its overlapping day-badge + author pin, the rounded thumb + ring dot, the
 * fanned cluster stack, and the grouped zoom pill + hint -- all themed off the RN design tokens so it
 * matches Girly / Business / Elegant / Comic with no extra work.
 *
 * Architecture choices vs the web:
 * - Gesture: Reanimated + react-native-gesture-handler (Gesture.Pan + Gesture.Pinch) for the same
 *   pinch-to-zoom + pan as the web pointer handlers. The lane axis is VERTICAL (time flows downward).
 * - Wavy meander path: drawn once as a native SVG path (react-native-svg) inside the scrollable plane.
 * - Tapping a moment pushes app/flashback/[id] as a fullscreen modal.
 *
 * Simplifications vs web (behavior, not look):
 * - No "within-day feed explode" mode (the deepest zoom still shows cards, not the full fl-* board).
 * - No people-search / @friend filter and no date-jump search results (search bar is visual only here).
 * - Heatline density glow omitted.
 * - Cluster tap opens the first moment of the cluster directly rather than a grid sheet.
 */

import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  ActivityIndicator,
  DeviceEventEmitter,
  Dimensions,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
// expo-image: decodes at rendered size + memory-disk cache (same pattern as Avatar).
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Circle as SvgCircle, Rect } from 'react-native-svg';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';

import { useApiToken } from '../src/lib/auth';
import { api, mediaUrl, type MomentDto } from '../src/lib/api';
import {
  useTheme, fonts, radii, shadows,
} from '../src/theme';
import { t } from '../src/lib/i18n';

// ---------------------------------------------------------------------------
// Layout constants -- mirror web values exactly
// ---------------------------------------------------------------------------
const { width: SW, height: SH } = Dimensions.get('window');

const PPD_MIN = 0.5;
const PPD_MAX = 64;
const LR = Math.log(PPD_MAX / PPD_MIN);
const ppdOf = (z: number): number => PPD_MIN * Math.exp(LR * z);
const zOf  = (ppd: number): number => Math.log(ppd / PPD_MIN) / LR;

const ANCHORS = {
  Year:  zOf(0.7194),
  Month: zOf(3.3145),
  Day:   zOf(14.205),
};

const lodOf = (ppd: number): 'Year' | 'Month' | 'Day' =>
  ppd < 1.7 ? 'Year' : ppd < 7.5 ? 'Month' : 'Day';

// Form base sizes (same as web)
const FORM_BASE: Record<'Year' | 'Month' | 'Day', number> = { Year: 18, Month: 60, Day: 152 };

// Visual size at a given ppd -- log-interpolated control points
const VSIZE_PTS: [number, number][] = [
  [0.5, 13], [1.7, 36], [7.5, 96], [24, 200], [64, 280],
];
function vsizeOf(ppd: number): number {
  const lp = Math.log(Math.max(0.5, ppd));
  for (let i = 1; i < VSIZE_PTS.length; i++) {
    const [p0, s0] = VSIZE_PTS[i - 1]!;
    const [p1, s1] = VSIZE_PTS[i]!;
    if (ppd <= p1 || i === VSIZE_PTS.length - 1) {
      const t2 = Math.max(0, Math.min(1, (lp - Math.log(p0)) / (Math.log(p1) - Math.log(p0))));
      return s0 + (s1 - s0) * t2;
    }
  }
  return 280;
}

const MARGIN = 90;
const DAY_MS = 86400000;

// Organic wave (same harmonics as web)
const WAVE = [
  { a: 1.0, w: 392, p: 0.6 },
  { a: 0.58, w: 219, p: 2.4 },
  { a: 0.36, w: 131, p: 4.9 },
  { a: 0.21, w: 83,  p: 1.2 },
];
const WAVE_SUM = WAVE.reduce((s, h) => s + h.a, 0);
function waveNorm(c: number): number {
  return WAVE.reduce((s, h) => s + h.a * Math.sin((c / h.w) * 2 * Math.PI + h.p), 0) / WAVE_SUM;
}

// Stagger rhythm (same as web MAG array)
const MAG = [1, 0.62, 0.88, 0.72];

// Cluster collision threshold by lod
function clusterThresh(lod: 'Year' | 'Month' | 'Day'): number {
  return lod === 'Year' ? 24 : lod === 'Month' ? 66 : 80;
}

// Months short labels
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface Positioned extends MomentDto {
  _t: number;
  _day: number;
  _sNorm: number;
  time: string;
}

// ---------------------------------------------------------------------------
// Small SVG icon helper (Memory Lane chrome only -- icons.tsx is off-limits)
// ---------------------------------------------------------------------------
function Ic({
  children, size = 20, color, sw = 2, fill = 'none',
}: { children: React.ReactNode; size?: number; color: string; sw?: number; fill?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
      {children}
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Butterfly glyph (SVG) -- matches the web FlitNode wing fills + rounded body bar
// ---------------------------------------------------------------------------
function FlitNode({ size = 16, grape, coral, ink }: { size?: number; grape: string; coral: string; ink: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M11 12C7.5 6.5 1.5 7.5 2.4 12c.6 4.6 6.6 3.8 8.6 0Z" fill={grape} />
      <Path d="M13 12c3.5-5.5 9.5-4.5 8.6 0-.6 4.6-6.6 3.8-8.6 0Z" fill={coral} />
      <Rect x={10.7} y={7.6} width={2.6} height={9} rx={1.3} fill={ink} />
      <Path d="M11 7.6q-1-2-2.4-2.6M13 7.6q1-2 2.4-2.6" stroke={ink} strokeWidth={1.2} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Post visual body (dot / thumbnail / card) -- mirrors web PostBody
// ---------------------------------------------------------------------------
interface PostBodyProps {
  post: Positioned;
  form: 'Year' | 'Month' | 'Day';
  size: number;
  theme: ReturnType<typeof useTheme>;
}

function PostBody({ post, form, size, theme: th }: PostBodyProps) {
  const first = post.media[0];
  const imgUrl = first?.isVideo ? first.poster : first?.url;
  const isShort = post.type === 'short';
  const multiCount = post.media.length > 1 ? post.media.length : null;

  // ---- Dot form (Year LOD): a small disc with a surface ring + soft shadow ----
  if (form === 'Year') {
    return (
      <View
        style={[
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: th.grape,
            overflow: 'hidden',
            borderWidth: 3,
            borderColor: th.surface,
          },
          shadows.sm,
        ]}
      >
        {imgUrl ? (
          <Image source={{ uri: mediaUrl(imgUrl) }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" />
        ) : null}
        {multiCount ? (
          <View style={[dotStyles.multi, { backgroundColor: th.grape, borderColor: th.surface }]} />
        ) : null}
      </View>
    );
  }

  // ---- Thumb form (Month LOD): rounded media tile with a count badge ----
  if (form === 'Month') {
    return (
      <View
        style={[
          {
            width: size,
            height: size,
            borderRadius: radii.md,
            backgroundColor: th.surfaceSunken,
            overflow: 'hidden',
          },
          shadows.md,
        ]}
      >
        {imgUrl ? (
          <Image source={{ uri: mediaUrl(imgUrl) }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <FlitNode size={size * 0.42} grape={th.grape} coral={th.coral} ink={th.ink} />
          </View>
        )}
        {isShort ? (
          <View style={thumbStyles.play}>
            <Ic size={13} color={th.ink} fill={th.ink}>
              <Path d="M6 4l14 8-14 8V4Z" />
            </Ic>
          </View>
        ) : multiCount ? (
          <View style={thumbStyles.cnt}>
            <Ic size={9} color="#fff" sw={2.4}>
              <Path d="M12 2 2 7l10 5 10-5-10-5Z" />
              <Path d="m2 17 10 5 10-5M2 12l10 5 10-5" />
            </Ic>
            <Text style={thumbStyles.cntText}>{multiCount}</Text>
          </View>
        ) : null}
      </View>
    );
  }

  // ---- Card form (Day LOD): full card with day-badge, author pin, caption + meta ----
  const dateStr = post.time.replace(/ \d{4}$/, '');
  return (
    <View style={{ width: size, alignItems: 'center' }}>
      {/* day-badge: ink pill overlapping the top edge */}
      <View style={[cardStyles.dayBadge, { backgroundColor: th.ink }]}>
        <Text style={cardStyles.dayBadgeText} numberOfLines={1}>{dateStr}</Text>
      </View>
      <View style={[cardStyles.card, { width: size, backgroundColor: th.surface }, shadows.md]}>
        <View style={[cardStyles.media, { backgroundColor: th.surfaceSunken }]}>
          {imgUrl ? (
            <Image source={{ uri: mediaUrl(imgUrl) }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <FlitNode size={30} grape={th.grape} coral={th.coral} ink={th.ink} />
            </View>
          )}
          {/* author pin ("You") */}
          <View style={cardStyles.pin}>
            <View style={[cardStyles.pinAv, { backgroundColor: th.grape }]} />
            <Text style={[cardStyles.pinText, { color: th.ink }]}>{t('You')}</Text>
          </View>
          {isShort ? (
            <>
              <View style={[cardStyles.shortPill, { backgroundColor: th.grape }]}>
                <Text style={cardStyles.shortPillText}>{t('Short')}</Text>
              </View>
              <View style={cardStyles.cardPlay}>
                <Ic size={16} color={th.ink} fill={th.ink}>
                  <Path d="M6 4l14 8-14 8V4Z" />
                </Ic>
              </View>
            </>
          ) : multiCount ? (
            <View style={thumbStyles.cnt}>
              <Ic size={9} color="#fff" sw={2.4}>
                <Path d="M12 2 2 7l10 5 10-5-10-5Z" />
                <Path d="m2 17 10 5 10-5M2 12l10 5 10-5" />
              </Ic>
              <Text style={thumbStyles.cntText}>{multiCount}</Text>
            </View>
          ) : null}
        </View>
        <View style={cardStyles.cap}>
          {post.caption ? (
            <Text style={[cardStyles.capText, { color: th.fg1 }]} numberOfLines={2}>{post.caption}</Text>
          ) : null}
          <View style={cardStyles.meta}>
            <View style={cardStyles.stat}>
              <Ic size={10} color={th.coral} sw={2.2} fill={th.coral}>
                <Path d="M19 14c1.5-1.5 3-3.4 3-5.5A4.5 4.5 0 0 0 12 6 4.5 4.5 0 0 0 2 8.5c0 2.1 1.5 4 3 5.5l7 7 7-7Z" />
              </Ic>
              <Text style={[cardStyles.statText, { color: th.fg3 }]}>{post.likeCount}</Text>
            </View>
            <View style={cardStyles.stat}>
              <Ic size={10} color={th.fg3} sw={2.2}>
                <Path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5Z" />
              </Ic>
              <Text style={[cardStyles.statText, { color: th.fg3 }]}>{post.commentCount}</Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const dotStyles = StyleSheet.create({
  multi: {
    position: 'absolute', right: -3, top: -3,
    width: 8, height: 8, borderRadius: 4, borderWidth: 1.5,
  },
});

const thumbStyles = StyleSheet.create({
  cnt: {
    position: 'absolute', right: 4, bottom: 4,
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: 'rgba(20,20,63,0.5)',
    paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999,
  },
  cntText: { color: '#fff', fontSize: 9.5, fontFamily: fonts.bodyExtraBold },
  play: {
    position: 'absolute', top: '50%', left: '50%',
    marginTop: -11, marginLeft: -11,
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },
});

const cardStyles = StyleSheet.create({
  dayBadge: {
    zIndex: 3, marginBottom: -9,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999,
    ...shadows.xs,
  },
  dayBadgeText: { color: '#fff', fontSize: 9.5, fontFamily: fonts.bodyExtraBold },
  card: {
    borderRadius: radii.lg, overflow: 'hidden',
  },
  media: { width: '100%', aspectRatio: 5 / 4, position: 'relative' },
  pin: {
    position: 'absolute', top: 6, left: 6,
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingLeft: 3, paddingRight: 8, paddingVertical: 2, borderRadius: 999,
    ...shadows.xs,
  },
  pinAv: { width: 15, height: 15, borderRadius: 7.5 },
  pinText: { fontSize: 9.5, fontFamily: fonts.bodyBold },
  shortPill: {
    position: 'absolute', top: 6, right: 6,
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999,
  },
  shortPillText: { color: '#fff', fontSize: 9, fontFamily: fonts.bodyExtraBold, letterSpacing: 0.4 },
  cardPlay: {
    position: 'absolute', top: '50%', left: '50%',
    marginTop: -17, marginLeft: -17,
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
    ...shadows.xs,
  },
  cap: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10 },
  capText: { fontSize: 12, fontFamily: fonts.bodyMedium, lineHeight: 16 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 7 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  statText: { fontSize: 10, fontFamily: fonts.bodyBold },
});

// ---------------------------------------------------------------------------
// Meander SVG path (recomputed when ppd/layout changes)
// ---------------------------------------------------------------------------
function buildMeanderPath(planeLen: number, centerX: number, waveAmp: number): string {
  let d = '';
  for (let yy = 0; yy <= planeLen; yy += 16) {
    const xx = centerX + waveAmp * waveNorm(yy);
    d += `${yy === 0 ? 'M' : 'L'}${xx.toFixed(1)},${yy.toFixed(1)} `;
  }
  return d;
}

// ---------------------------------------------------------------------------
// Tick labels (month/year stations along the meander)
// ---------------------------------------------------------------------------
function buildTicks(t0: number, totalDays: number): { day: number; y: number; m: number; major: boolean }[] {
  if (!totalDays) return [];
  const start = new Date(t0);
  const out: { day: number; y: number; m: number; major: boolean }[] = [];
  let yr = start.getFullYear();
  let mo = start.getMonth();
  if (start.getDate() > 1) {
    mo++;
    if (mo > 11) { mo = 0; yr++; }
  }
  const end = t0 + totalDays * DAY_MS;
  for (;;) {
    const dt = new Date(yr, mo, 1, 12).getTime();
    if (dt > end) break;
    if (dt >= t0) out.push({ day: (dt - t0) / DAY_MS, y: yr, m: mo, major: mo === 0 });
    mo++;
    if (mo > 11) { mo = 0; yr++; }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function MemoryLaneScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const th = useTheme();
  const getToken = useApiToken();

  const [bearer, setBearer] = useState('');
  const [raw, setRaw] = useState<MomentDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [showHint, setShowHint] = useState(true);

  // JS-side z (zoom 0..1) and derived ppd, for layout
  const [z, setZ] = useState(ANCHORS.Month);
  const zRef = useRef(z);
  zRef.current = z;

  // Scroll offset (in plane-pixels) -- mirrored as a JS value so we can compute positions
  const [scrollPx, setScrollPx] = useState(0);
  const scrollRef = useRef(scrollPx);
  scrollRef.current = scrollPx;

  // Used only to satisfy the Reanimated gesture worklet shape (the lane is JS-driven layout)
  const _planeTy = useSharedValue(0);

  // Pan gesture anchor
  const panStart = useRef({ y: 0, scroll0: 0 });
  // Pinch gesture anchor
  const pinchStart = useRef({ anchorDay: 0, ppd0: 0, midY: 0 });

  const ppd = ppdOf(z);
  const lod = lodOf(ppd);
  const vsize = vsizeOf(ppd);
  const centerX = SW / 2;
  const waveAmp = Math.min(90, SW * 0.20);

  // "lane weight" so the meander dash + node disc grow with the zoom (matches web lw)
  const lw = Math.max(0.8, Math.min(2.1, 0.7 + z * 1.55));
  const ribbonStroke = 1.5 * lw;
  const nodeScale = 0.72 + lw * 0.34;
  const knobScale = 0.85 + lw * 0.25;

  // Build positioned posts
  const { posts, t0, totalDays } = useMemo(() => {
    const list: Positioned[] = raw
      .map((p) => ({
        ...p,
        _t: new Date(p.createdAt).getTime(),
        _day: 0,
        _sNorm: 0,
        time: '',
      }))
      .sort((a, b) => a._t - b._t);
    if (list.length === 0) return { posts: list, t0: 0, totalDays: 0 };
    const first = list[0]!._t;
    const last  = list[list.length - 1]!._t;
    list.forEach((p, i) => {
      p._day = (p._t - first) / DAY_MS;
      p._sNorm = (i % 2 ? 1 : -1) * MAG[i % MAG.length]!;
      const d = new Date(p._t);
      p.time = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    });
    return { posts: list, t0: first, totalDays: (last - first) / DAY_MS + 1 };
  }, [raw]);

  const planeLen = MARGIN * 2 + totalDays * ppd;
  const maxScroll = Math.max(0, planeLen - SH);
  const clampSc = (s: number): number => Math.max(0, Math.min(s, maxScroll));

  // Load moments
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        setBearer(tok);
        const rows = await api.listMyMoments(tok, { limit: 500 });
        if (alive) setRaw(rows);
      } catch { /* leave empty */ }
      finally { if (alive) setLoaded(true); }
    })();
    return () => { alive = false; };
  }, [getToken]);

  // A moment deleted from its viewer must drop off the lane too (this screen stays mounted in
  // the stack, so without this the deleted tile lingered and tapping it opened dead content).
  // Same event the Moments board listens to.
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('moment:deleted', (deletedId: string) => {
      setRaw((prev) => prev.filter((p) => p.id !== deletedId));
    });
    return () => sub.remove();
  }, []);

  // Auto-hide the gesture hint, like the web
  useEffect(() => {
    const id = setTimeout(() => setShowHint(false), 4200);
    return () => clearTimeout(id);
  }, []);

  // Land on most-recent moment once loaded
  const inited = useRef(false);
  useEffect(() => {
    if (inited.current || !loaded || posts.length === 0) return;
    inited.current = true;
    const pp = ppdOf(zRef.current);
    const lastDay = posts[posts.length - 1]!._day;
    setScrollPx(clampSc(MARGIN + lastDay * pp - SH / 2));
  }, [loaded, posts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Build clusters
  const clusters = useMemo(() => {
    const thresh = clusterThresh(lod);
    const out: { posts: Positioned[]; lead: Positioned }[] = [];
    let cur: Positioned[] = [];
    let lastT = -Infinity;
    for (const p of posts) {
      const tc = MARGIN + p._day * ppd;
      if (cur.length && tc - lastT < thresh) {
        cur.push(p);
      } else {
        if (cur.length) out.push({ posts: cur, lead: cur[Math.floor((cur.length - 1) / 2)]! });
        cur = [p];
      }
      lastT = tc;
    }
    if (cur.length) out.push({ posts: cur, lead: cur[Math.floor((cur.length - 1) / 2)]! });
    return out;
  }, [posts, ppd, lod]);

  // Tick labels
  const ticks = useMemo(() => buildTicks(t0, totalDays), [t0, totalDays]);
  const meanderPath = useMemo(
    () => (posts.length > 0 ? buildMeanderPath(planeLen, centerX, waveAmp) : ''),
    [planeLen, centerX, waveAmp, posts.length], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const monthLabelOpacity = Math.max(0, Math.min(1, (ppd - 1.3) / (3.3 - 1.3)));

  // ------- Gestures -------

  // Pan: single-finger scroll down the timeline.
  // .runOnJS(true): these callbacks call non-worklet closures (clampSc, ppdOf, zOf)
  // and mutate plain refs, so they must run on the JS thread. Without it, Reanimated 4
  // runs them as UI-thread worklets and crashes on the first pan (same fix as photowall).
  const panGesture = Gesture.Pan()
    .runOnJS(true)
    .minPointers(1)
    .maxPointers(1)
    .onBegin((e) => {
      panStart.current = { y: e.y, scroll0: scrollRef.current };
      runOnJS(setShowHint)(false);
    })
    .onUpdate((e) => {
      const next = clampSc(panStart.current.scroll0 - (e.y - panStart.current.y));
      scrollRef.current = next;
      runOnJS(setScrollPx)(next);
    });

  // Pinch: two-finger zoom, anchored on midpoint day. .runOnJS(true) for the same
  // reason as panGesture above (calls non-worklet closures + mutates plain refs).
  const pinchGesture = Gesture.Pinch()
    .runOnJS(true)
    .onBegin((e) => {
      const midY = e.focalY;
      const dayUnderMid = (scrollRef.current + midY - MARGIN) / ppdOf(zRef.current);
      pinchStart.current = { anchorDay: dayUnderMid, ppd0: ppdOf(zRef.current), midY };
      runOnJS(setShowHint)(false);
    })
    .onUpdate((e) => {
      const { anchorDay, ppd0, midY } = pinchStart.current;
      const newPpd = Math.max(PPD_MIN, Math.min(PPD_MAX, ppd0 * e.scale));
      const newZ = Math.max(0, Math.min(1, zOf(newPpd)));
      const newScroll = clampSc(MARGIN + anchorDay * ppdOf(newZ) - midY);
      scrollRef.current = newScroll;
      runOnJS(setZ)(newZ);
      runOnJS(setScrollPx)(newScroll);
    });

  const combinedGesture = Gesture.Simultaneous(panGesture, pinchGesture);

  // Viewport culling
  const CULL_BUFFER = 300;
  const visLo = scrollPx - CULL_BUFFER;
  const visHi = scrollPx + SH + CULL_BUFFER;
  const inView = (y: number): boolean => y >= visLo && y <= visHi;

  const SPREAD_V = { Year: 38, Month: 74, Day: 92 }[lod];

  const geom = (p: Positioned): { tcoord: number; cross0: number; bodyCross: number } => {
    const tcoord = MARGIN + p._day * ppd;
    const cross0 = centerX + waveAmp * waveNorm(tcoord);
    const half = vsize * 0.5 + 6;
    let bodyCross = cross0 + p._sNorm * SPREAD_V;
    bodyCross = Math.max(half, Math.min(SW - half, bodyCross));
    return { tcoord, cross0, bodyCross };
  };

  const openMoment = useCallback((id: string) => {
    router.push({ pathname: '/flashback/[id]', params: { id } } as never);
  }, [router]);

  // Zoom buttons
  const bump = (dir: number) => {
    const mid = scrollRef.current + SH / 2;
    const anchorDay = (mid - MARGIN) / ppdOf(zRef.current);
    const newZ = Math.max(0, Math.min(1, zRef.current + dir * 0.18));
    const newScroll = clampSc(MARGIN + anchorDay * ppdOf(newZ) - SH / 2);
    setZ(newZ);
    setScrollPx(newScroll);
  };

  const goToday = () => {
    if (!posts.length) return;
    const lastDay = posts[posts.length - 1]!._day;
    const pp = ppdOf(ANCHORS.Day);
    setZ(ANCHORS.Day);
    setScrollPx(clampSc(MARGIN + lastDay * pp - SH / 2));
  };

  // Progress rail fill
  const railFill = maxScroll > 0 ? scrollPx / maxScroll : 0;

  // Node disc size grows a touch with the lane weight (web .cm-node is 26px @ 1x)
  const discSize = 26 * nodeScale;
  const flitSize = 16 * nodeScale;

  // Render
  const topPad = insets.top + (Platform.OS === 'android' ? 10 : 0);

  return (
    <View style={[s.root, { backgroundColor: th.chatBg }]}>
      {/* ---- search-first header ---- */}
      <View style={[s.top, { paddingTop: topPad + 12, backgroundColor: th.surface, borderBottomColor: th.border }]}>
        <View style={s.toprow}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[s.backBtn, { backgroundColor: th.grapeSoft }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.7}
          >
            <Ic size={22} color={th.ink} sw={2.4}>
              <Path d="m15 18-6-6 6-6" />
            </Ic>
          </TouchableOpacity>

          <View
            style={[
              s.search,
              {
                backgroundColor: focused ? th.surface : th.surfaceSunken,
                borderColor: focused ? th.ink : 'transparent',
              },
            ]}
          >
            <Ic size={18} color={focused ? th.ink : th.fg3} sw={2.1}>
              <SvgCircle cx={11} cy={11} r={7} />
              <Path d="m21 21-3.6-3.6" />
            </Ic>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={t('Search a date or @friend')}
              placeholderTextColor={th.fg3}
              style={[s.searchInput, { color: th.ink }]}
            />
            {query ? (
              <TouchableOpacity onPress={() => setQuery('')} style={s.clr} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ic size={14} color={th.fg3} sw={2.4}>
                  <Path d="M6 6l12 12M18 6 6 18" />
                </Ic>
              </TouchableOpacity>
            ) : null}
          </View>

          <TouchableOpacity
            onPress={goToday}
            style={[s.nowBtn, { backgroundColor: th.coralSoft }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.7}
          >
            <Ic size={20} color={th.ink} sw={2}>
              <SvgCircle cx={12} cy={12} r={7.5} />
              <Path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" />
              <SvgCircle cx={12} cy={12} r={2.4} fill={th.ink} stroke="none" />
            </Ic>
          </TouchableOpacity>
        </View>
      </View>

      {/* progress rail showing where you are in time */}
      <View style={[s.rail, { backgroundColor: th.surface }]}>
        <View style={[s.railTrack, { backgroundColor: th.surfaceSunken }]} />
        <View style={[s.railFill, { backgroundColor: th.grape, width: `${8 + railFill * 92}%` }]} />
      </View>

      {/* Loading / empty states */}
      {!loaded && (
        <View style={s.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      )}
      {loaded && posts.length === 0 && (
        <View style={s.center}>
          <FlitNode size={44} grape={th.grape} coral={th.coral} ink={th.ink} />
          <Text style={[s.emptyTitle, { color: th.ink }]}>{t('No moments yet')}</Text>
          <Text style={[s.emptySub, { color: th.fg3 }]}>
            {t('Share a moment and it lands on your lane')}
          </Text>
        </View>
      )}

      {/* Canvas */}
      {loaded && posts.length > 0 && (
        <GestureDetector gesture={combinedGesture}>
          <View style={s.canvas}>
            {/* The scrollable plane */}
            <View
              style={[s.plane, { height: planeLen, transform: [{ translateY: -scrollPx }] }]}
              pointerEvents="box-none"
            >
              {/* Meander ribbon (SVG) -- round-capped dotted road, weight tracks zoom */}
              <Svg
                width={SW}
                height={planeLen}
                style={{ position: 'absolute', top: 0, left: 0 }}
                pointerEvents="none"
              >
                <Path
                  d={meanderPath}
                  stroke={th.grape}
                  strokeWidth={ribbonStroke}
                  strokeDasharray={`${(0.2 * lw).toFixed(1)},${(6 * lw).toFixed(1)}`}
                  strokeLinecap="round"
                  strokeOpacity={0.5}
                  fill="none"
                />
              </Svg>

              {/* Tick stations: a stem, a knob, and a label */}
              {ticks.map((tk, i) => {
                const yPos = MARGIN + tk.day * ppd;
                if (!inView(yPos)) return null;
                const cc = centerX + waveAmp * waveNorm(yPos);
                const label = tk.major ? String(tk.y) : MONTHS[tk.m]!;
                const labelOpacity = tk.major ? 1 : monthLabelOpacity;
                if (!tk.major && labelOpacity < 0.05) return null;
                const baseKnob = tk.major ? 13 : 9;
                const knobSize = baseKnob * knobScale;
                return (
                  <View key={`tk${i}`} pointerEvents="none">
                    {/* horizontal stem across the road */}
                    <View
                      style={[
                        s.stem,
                        { top: yPos - 0.5, left: cc - 6.5, backgroundColor: th.borderStrong },
                      ]}
                    />
                    {/* knob on the road */}
                    <View
                      style={[
                        s.knob,
                        {
                          top: yPos - knobSize / 2,
                          left: cc - knobSize / 2,
                          width: knobSize,
                          height: knobSize,
                          borderRadius: knobSize / 2,
                          backgroundColor: tk.major ? th.ink : th.surface,
                          borderColor: tk.major ? th.ink : th.grape,
                          borderWidth: tk.major ? 0 : 2,
                          opacity: labelOpacity,
                        },
                        tk.major ? { ...shadows.xs } : null,
                      ]}
                    />
                    {/* label to the right of the knob */}
                    <Text
                      style={[
                        tk.major ? s.labMajor : s.labMinor,
                        {
                          top: yPos - (tk.major ? 9 : 7),
                          left: cc + 14,
                          color: tk.major ? th.grape : th.fg3,
                          opacity: labelOpacity,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {label}
                    </Text>
                  </View>
                );
              })}

              {/* Moment nodes / clusters */}
              {clusters.map((c) => {
                const lead = c.lead;
                const { tcoord, cross0, bodyCross } = geom(lead);
                if (!inView(tcoord)) return null;

                const isCluster = c.posts.length > 1;
                const stalkLeft = Math.min(cross0, bodyCross);
                const stalkWidth = Math.abs(bodyCross - cross0) || 2;
                // cluster bodies always render at thumbnail size for a calm stack
                const bodySize = isCluster ? FORM_BASE.Month : vsize;

                return (
                  <View key={`cl-${lead.id}`} pointerEvents="box-none">
                    {/* Stalk connecting meander to body */}
                    <View
                      style={[
                        s.stalk,
                        { top: tcoord - 1, left: stalkLeft, width: stalkWidth, backgroundColor: th.grape },
                      ]}
                      pointerEvents="none"
                    />
                    {/* Butterfly node in its white disc, sitting on the meander */}
                    <View
                      style={[
                        s.nodeDisc,
                        {
                          top: tcoord - discSize / 2,
                          left: cross0 - discSize / 2,
                          width: discSize,
                          height: discSize,
                          borderRadius: discSize / 2,
                          backgroundColor: th.surface,
                        },
                        shadows.sm,
                      ]}
                      pointerEvents="none"
                    >
                      <FlitNode size={flitSize} grape={th.grape} coral={th.coral} ink={th.ink} />
                    </View>
                    {/* Moment body */}
                    <TouchableOpacity
                      style={{
                        position: 'absolute',
                        top: tcoord - bodySize / 2,
                        left: bodyCross - bodySize / 2,
                        width: bodySize,
                        zIndex: 3,
                      }}
                      onPress={() => openMoment(c.posts[0]!.id)}
                      activeOpacity={0.85}
                    >
                      {isCluster ? (
                        <ClusterStack lead={lead} count={c.posts.length} size={bodySize} theme={th} />
                      ) : (
                        <PostBody post={lead} form={lod} size={bodySize} theme={th} />
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </View>
        </GestureDetector>
      )}

      {/* Grouped zoom control (single rounded pill, divider between) */}
      {loaded && posts.length > 0 && (
        <View style={[s.zoom, { bottom: insets.bottom + 18, backgroundColor: th.surface }, shadows.md]}>
          <TouchableOpacity onPress={() => bump(1)} style={s.zoomBtn} activeOpacity={0.7}>
            <Ic size={20} color={th.ink} sw={2.4}>
              <Path d="M12 5v14M5 12h14" />
            </Ic>
          </TouchableOpacity>
          <View style={[s.zoomDivider, { backgroundColor: th.border }]} />
          <TouchableOpacity onPress={() => bump(-1)} style={s.zoomBtn} activeOpacity={0.7}>
            <Ic size={20} color={th.ink} sw={2.4}>
              <Path d="M5 12h14" />
            </Ic>
          </TouchableOpacity>
        </View>
      )}

      {/* Hint pill with pinch glyph */}
      {loaded && posts.length > 0 && (
        <View style={[s.hint, { bottom: insets.bottom + 22, opacity: showHint ? 1 : 0 }]} pointerEvents="none">
          <View style={[s.hintPill, { backgroundColor: 'rgba(255,255,255,0.86)' }]}>
            <Ic size={14} color={th.fg2} sw={2}>
              <Path d="M9 9 4 4M4 9V4h5" />
              <Path d="m15 15 5 5M20 15v5h-5" />
            </Ic>
            <Text style={[s.hintText, { color: th.fg2 }]}>{t('Scroll to zoom  drag to travel')}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Cluster: a fanned stack of cards with a count badge (mirrors web ClusterNode)
// ---------------------------------------------------------------------------
function ClusterStack({
  lead, count, size, theme: th,
}: { lead: Positioned; count: number; size: number; theme: ReturnType<typeof useTheme> }) {
  const first = lead.media[0];
  const imgUrl = first?.isVideo ? first.poster : first?.url;
  return (
    <View style={{ width: size, height: size }}>
      {/* back card 2 */}
      <View
        style={[
          cl.card,
          { backgroundColor: th.grapeSoft, transform: [{ rotate: '-7deg' }, { translateX: -3 }, { translateY: 2 }] },
          shadows.md,
        ]}
      />
      {/* back card 1 */}
      <View
        style={[
          cl.card,
          { backgroundColor: th.surface, transform: [{ rotate: '5deg' }, { translateX: 3 }, { translateY: 1 }] },
          shadows.md,
        ]}
      />
      {/* front card 0 (the media) */}
      <View style={[cl.card, cl.front, { backgroundColor: th.surface }]}>
        {imgUrl ? (
          <Image source={{ uri: mediaUrl(imgUrl) }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <FlitNode size={size * 0.42} grape={th.grape} coral={th.coral} ink={th.ink} />
          </View>
        )}
      </View>
      {/* count badge */}
      <View style={[cl.cnt, { backgroundColor: th.ink }]}>
        <Text style={cl.cntText}>{count}</Text>
      </View>
    </View>
  );
}

const cl = StyleSheet.create({
  card: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    borderRadius: radii.md,
  },
  front: { overflow: 'hidden' },
  cnt: {
    position: 'absolute', right: -5, bottom: -5,
    minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 999,
    alignItems: 'center', justifyContent: 'center', zIndex: 2,
    ...shadows.sm,
  },
  cntText: { color: '#fff', fontSize: 11.5, fontFamily: fonts.bodyExtraBold },
});

const s = StyleSheet.create({
  root: { flex: 1 },
  // header
  top: {
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    zIndex: 10,
  },
  toprow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  backBtn: {
    width: 46, height: 46, borderRadius: 23,
    alignItems: 'center', justifyContent: 'center',
  },
  search: {
    flex: 1, minWidth: 0, height: 46,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingLeft: 13, paddingRight: 8,
    borderWidth: 1.5, borderRadius: 999,
  },
  searchInput: {
    flex: 1, minWidth: 0, padding: 0,
    fontFamily: fonts.bodySemiBold, fontSize: 15,
  },
  clr: {
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
  },
  nowBtn: {
    width: 46, height: 46, borderRadius: 23,
    alignItems: 'center', justifyContent: 'center',
  },
  // rail
  rail: { height: 4, marginHorizontal: 16, marginTop: 0, justifyContent: 'center' },
  railTrack: { position: 'absolute', left: 0, right: 0, height: 3, borderRadius: 999 },
  railFill: { position: 'absolute', left: 0, height: 3, borderRadius: 999 },
  // states
  center: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    gap: 12, paddingHorizontal: 40,
  },
  emptyTitle: { fontSize: 18, fontFamily: fonts.displaySemiBold, textAlign: 'center' },
  emptySub: { fontSize: 13, fontFamily: fonts.body, textAlign: 'center', lineHeight: 18 },
  // canvas
  canvas: { flex: 1, overflow: 'hidden' },
  plane: { position: 'absolute', left: 0, top: 0, width: SW },
  // meander stations
  stem: { position: 'absolute', width: 13, height: 1 },
  knob: { position: 'absolute' },
  labMajor: {
    position: 'absolute', fontFamily: fonts.displaySemiBold, fontSize: 15, letterSpacing: -0.15,
  },
  labMinor: {
    position: 'absolute', fontFamily: fonts.bodyExtraBold, fontSize: 11,
  },
  // moment node
  stalk: { position: 'absolute', height: 2, opacity: 0.45, borderRadius: 2, zIndex: 1 },
  nodeDisc: {
    position: 'absolute', alignItems: 'center', justifyContent: 'center', zIndex: 2,
  },
  // zoom + hint
  zoom: {
    position: 'absolute', right: 14,
    borderRadius: 999, overflow: 'hidden',
  },
  zoomBtn: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  zoomDivider: { height: 1, width: '100%' },
  hint: {
    position: 'absolute', left: 14,
  },
  hintPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    ...shadows.xs,
  },
  hintText: { fontSize: 11, fontFamily: fonts.bodyBold },
});
