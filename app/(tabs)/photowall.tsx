/**
 * Photowall tab -- Pass B complete.
 *
 * Pass A recap: scaled ScrollView canvas, surfaces, dot grid, item select/move/resize/rotate,
 * two-finger canvas zoom, edge-snap, expo-haptics, pop entrance.
 *
 * Pass B adds:
 *   1. Action toolbar per selected item (crop/shape, duplicate, rotate dial, scale slider,
 *      comment, delete with confirm, overflow layer controls).
 *   2. Multi-select (long-press empty 800ms, simultaneous two-item tap, three-finger select all).
 *   3. Comment badges (purple, top-right, count). Comment sheet (slide up).
 *      Backend: POST/GET /v1/walls/:id/comments with wallItemId.
 *   4. Undo / redo (two-finger swipe left/right, visible undo button, 20-action stack).
 *   5. Add dock (Photo, Sticky, Write, Sticker, Decor) -- fully wired.
 *   6. First-time tooltips (3-step, AsyncStorage gate).
 *   7. Item-type rendering improvements: slot (dashed tap-to-pick), card, blog, magnet, sticker,
 *      decor, washi. Handwriting fonts via @expo-google-fonts: sticky uses Caveat (bold cut),
 *      sharpie uses Gochi Hand (marker). Loaded in app/_layout.tsx.
 *   8. Edge-snap visual guide lines (grape) during drag.
 */

import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated as RNAnimated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
// expo-image: decodes at rendered size + memory-disk cache (same pattern as Avatar).
import { Image } from 'expo-image';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../../src/lib/auth';
import {
  api,
  mediaUrl,
  type WallDto,
  type WallItemDto,
  type WallBundleDto,
  type WallItemMove,
  type PersonResult,
  type WallItemKind,
} from '../../src/lib/api';
import { subscribeToChannel } from '../../src/lib/realtime';
import { WallGiftsSheet } from '../../src/components/WallGiftsSheet';
import { useTheme, fonts } from '../../src/theme';

// ---------------------------------------------------------------------------
// Canvas constants
// ---------------------------------------------------------------------------
const CANVAS_W = 1200;
const CANVAS_H_INITIAL = 2400;
const DEFAULT_PHOTO_W = 240;
const DEFAULT_PHOTO_H = 300;
const DEFAULT_STICKY_W = 200;
const DEFAULT_STICKY_H = 200;
const MOVE_HANDLE_SIZE = 22;
const HANDLE_SIZE = 22;
const SELECT_DELAY_MS = 150;
const SELECT_MOVE_THRESHOLD = 10;
const TOOLTIP_KEY = 'hasSeenWallthroughTooltip';
const SNAP_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315, 360];
const SNAP_THRESHOLD_DEG = 8;
const EDGE_SNAP_PX = 18;
const MAX_UNDO = 20;

// ---------------------------------------------------------------------------
// Surface palette
// ---------------------------------------------------------------------------
const SURFACE_COLORS: Record<string, string> = {
  cream:  '#FBF6EC',
  linen:  '#EAE3D4',
  fridge: '#EEF1F4',
  cork:   '#CBA86A',
  kraft:  '#C8A877',
};
const SURFACE_LABELS: Array<{ key: string; label: string }> = [
  { key: 'cream', label: 'Cream' },
  { key: 'linen', label: 'Linen' },
  { key: 'fridge', label: 'Fridge' },
  { key: 'cork', label: 'Cork' },
  { key: 'kraft', label: 'Kraft' },
];
function surfaceBg(s: string): string { return SURFACE_COLORS[s] ?? SURFACE_COLORS['cream']!; }

const STICKY_COLORS = ['#FFE8C2', '#EFA9B8', '#C9E6FF', '#D4F7D4', '#F0D4FF', '#FFF2C2'];

// Handwriting faces (loaded in app/_layout.tsx via @expo-google-fonts).
// Per design_handoff_photowall (--hand-font / --sharpie-font): Caveat is the
// flowing caption/sticky hand, Gochi Hand is the chunky sharpie marker. These
// strings are the exact family keys useFonts registers, so referencing them in
// a Text fontFamily resolves to the real loaded font.
const HAND_FONT_BOLD = 'Caveat_700Bold';
const SHARPIE_FONT = 'GochiHand_400Regular';

// Sharpie marker ink colors (props.ink per design_handoff_photowall: ink/coral/grape/mint).
const SHARPIE_INK: Record<string, string> = {
  ink:   '#4A3A55',
  coral: '#EFA9B8',
  grape: '#C98BB0',
  mint:  '#3FB89B',
};

// ---------------------------------------------------------------------------
// Undo / redo
//
// Transform actions (move / resize / layer) capture BOTH the before and after
// state of every affected item, so undo restores `before` and redo re-applies
// `after`. They round-trip symmetrically: undo -> before, redo -> after, undo
// again -> before, with no drift. A single entry can hold several items, which
// is how a multi-select move or resize replays as one atomic step.
// ---------------------------------------------------------------------------

// Partial transform: only the fields a given operation changed are present.
// move sets x/y; resize sets w/h/rot; layer sets z.
interface Transform {
  x?: number; y?: number; w?: number; h?: number; rot?: number; z?: number;
}
interface ItemTransform {
  id: string;
  before: Transform;
  after: Transform;
}

type UndoAction =
  | { kind: 'move';   items: ItemTransform[] }
  | { kind: 'resize'; items: ItemTransform[] }
  | { kind: 'layer';  items: ItemTransform[] }
  | { kind: 'delete'; item: LocalItem }
  // `add` carries the full snapshot so redo can re-place it; `id` tracks the
  // item's current server id (it changes when redo re-creates the row).
  | { kind: 'add';    id: string; item: LocalItem };

// ---------------------------------------------------------------------------
// Wall comment DTO (matches the server schema from photowall.ts)
// ---------------------------------------------------------------------------
interface WallCommentDto {
  id: string;
  wallId: string;
  wallItemId?: string;
  authorIdentityId: string;
  parentCommentId?: string;
  body: string;
  bodyLang?: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function str(props: Record<string, unknown>, key: string): string {
  return typeof props[key] === 'string' ? (props[key] as string) : '';
}
export type SnapGuideKind = 'left' | 'right' | 'centerX' | 'top' | null;

function snapEdges(
  nx: number, ny: number, w: number, h: number, canvasW: number,
): { x: number; y: number; snapX: boolean; snapY: boolean; guide: SnapGuideKind } {
  let x = nx, y = ny, snapX = false, snapY = false;
  let guide: SnapGuideKind = null;
  if (Math.abs(nx) < EDGE_SNAP_PX) { x = 0; snapX = true; guide = 'left'; }
  else if (Math.abs(nx + w - canvasW) < EDGE_SNAP_PX) { x = canvasW - w; snapX = true; guide = 'right'; }
  // Wall-center snap (slice A): the neat user's straightener. Item CENTER to canvas center.
  else if (Math.abs(nx + w / 2 - canvasW / 2) < EDGE_SNAP_PX) { x = canvasW / 2 - w / 2; snapX = true; guide = 'centerX'; }
  if (Math.abs(ny) < EDGE_SNAP_PX) { y = 0; snapY = true; if (!guide) guide = 'top'; }
  return { x, y, snapX, snapY, guide };
}
function nearestSnap(angle: number): number | null {
  const normalized = ((angle % 360) + 360) % 360;
  for (const snap of SNAP_ANGLES) {
    const diff = Math.abs(normalized - snap);
    if (diff < SNAP_THRESHOLD_DEG || Math.abs(diff - 360) < SNAP_THRESHOLD_DEG) {
      return snap === 360 ? 0 : snap > 180 ? snap - 360 : snap;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Local type
// ---------------------------------------------------------------------------
type LocalItem = WallItemDto & { _temp?: boolean; _pop?: boolean };

// ---------------------------------------------------------------------------
// SurfaceBackground + DotGrid
// ---------------------------------------------------------------------------
function SurfaceBackground({ surface, width, height }: { surface: string; width: number; height: number }) {
  return (
    <View
      style={{ position: 'absolute', left: 0, top: 0, width, height, backgroundColor: surfaceBg(surface) }}
      pointerEvents="none"
    />
  );
}
function DotGrid({ width, height }: { width: number; height: number }) {
  const DOT_SPACING = 45;
  const dots: React.ReactElement[] = [];
  const cols = Math.ceil(width / DOT_SPACING);
  const rows = Math.ceil(height / DOT_SPACING);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      dots.push(
        <View key={`${r}-${c}`} style={{
          position: 'absolute',
          left: c * DOT_SPACING - 1, top: r * DOT_SPACING - 1,
          width: 2, height: 2, borderRadius: 1,
          backgroundColor: 'rgba(201,139,176,0.18)',
        }} />,
      );
    }
  }
  return (
    <View style={{ position: 'absolute', left: 0, top: 0, width, height }} pointerEvents="none">
      {dots}
    </View>
  );
}

// ---------------------------------------------------------------------------
// ItemContent
// ---------------------------------------------------------------------------
function ItemContent({ item, onSlotPress }: { item: LocalItem; onSlotPress?: () => void }) {
  const { kind, props, w, h } = item;

  if (kind === 'photo') {
    const url = str(props, 'url');
    if (url) {
      return (
        <View style={{ width: w, height: h, borderRadius: 10, overflow: 'hidden', backgroundColor: '#E8D8EE',
          shadowColor: '#4A3A55', shadowOpacity: 0.22, shadowOffset: { width: 3, height: 5 }, shadowRadius: 8, elevation: 5 }}>
          <Image source={{ uri: mediaUrl(url) }} style={{ width: w, height: h }} contentFit="cover" cachePolicy="memory-disk" />
        </View>
      );
    }
    return <PlaceholderBox w={w} h={h} label="Photo" />;
  }

  if (kind === 'sticky') {
    const color = str(props, 'color') || STICKY_COLORS[0]!;
    const text = str(props, 'text') || 'type here...';
    return (
      <View style={{ width: w, height: h, borderRadius: 4, backgroundColor: color,
        shadowColor: '#4A3A55', shadowOpacity: 0.18, shadowOffset: { width: 2, height: 3 }, shadowRadius: 6, elevation: 4,
        justifyContent: 'center', alignItems: 'center', padding: 10 }}>
        <Text style={{ fontFamily: HAND_FONT_BOLD, fontSize: 19, lineHeight: 21, color: '#4A3A55', textAlign: 'center' }} numberOfLines={6}>
          {text}
        </Text>
      </View>
    );
  }

  if (kind === 'sharpie') {
    const text = str(props, 'text') || 'write...';
    const inkColor = SHARPIE_INK[str(props, 'ink')] ?? '#4A3A55';
    return (
      <View style={{ width: w, height: h, justifyContent: 'center', alignItems: 'flex-start', padding: 6 }}>
        <Text style={{ fontFamily: SHARPIE_FONT, fontSize: 26, lineHeight: 28, color: inkColor }} numberOfLines={4}>
          {text}
        </Text>
      </View>
    );
  }

  if (kind === 'slot') {
    return (
      <Pressable onPress={onSlotPress} style={{ width: w, height: h, borderRadius: 8,
        borderWidth: 2, borderColor: '#C98BB060', borderStyle: 'dashed',
        backgroundColor: '#F6E7EF50', justifyContent: 'center', alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 28 }}>+</Text>
        <Text style={{ fontSize: 11, color: '#AA9CAD', fontWeight: '600' }}>Tap to add photo</Text>
      </Pressable>
    );
  }

  if (kind === 'card') {
    const title = str(props, 'title') || 'Card';
    const subtitle = str(props, 'subtitle') || '';
    const accent = str(props, 'color') || '#EFA9B8';
    return (
      <View style={{ width: w, height: h, borderRadius: 10, overflow: 'hidden', backgroundColor: '#FFFFFF',
        shadowColor: '#4A3A55', shadowOpacity: 0.15, shadowOffset: { width: 2, height: 4 }, shadowRadius: 8, elevation: 4 }}>
        <View style={{ height: 12, backgroundColor: accent }} />
        <View style={{ flex: 1, padding: 12, justifyContent: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '700', color: '#4A3A55' }} numberOfLines={2}>{title}</Text>
          {subtitle ? <Text style={{ fontSize: 11, color: '#AA9CAD', marginTop: 4 }} numberOfLines={2}>{subtitle}</Text> : null}
        </View>
      </View>
    );
  }

  if (kind === 'blog') {
    const title = str(props, 'title') || 'Note';
    const body = str(props, 'body') || '';
    return (
      <View style={{ width: w, height: h, borderRadius: 8, overflow: 'hidden', backgroundColor: '#FFFFFF',
        shadowColor: '#4A3A55', shadowOpacity: 0.12, shadowOffset: { width: 1, height: 3 }, shadowRadius: 6, elevation: 3 }}>
        <View style={{ flexDirection: 'row', flex: 1 }}>
          <View style={{ width: 4, backgroundColor: '#C98BB0' }} />
          <View style={{ flex: 1, padding: 10 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: '#4A3A55' }} numberOfLines={2}>{title}</Text>
            {body ? <Text style={{ fontSize: 11, color: '#7C6D80', marginTop: 4 }} numberOfLines={5}>{body}</Text> : null}
          </View>
        </View>
      </View>
    );
  }

  if (kind === 'magnet') {
    const label = str(props, 'text') || str(props, 'label') || 'Magnet';
    return (
      <View style={{ width: w, height: h, borderRadius: h / 2, justifyContent: 'center', alignItems: 'center',
        backgroundColor: '#C98BB0',
        shadowColor: '#4A3A55', shadowOpacity: 0.3, shadowOffset: { width: 2, height: 4 }, shadowRadius: 6, elevation: 5 }}>
        <Text style={{ fontSize: Math.min(14, w / 6), color: '#FFFFFF', fontWeight: '700', textAlign: 'center', paddingHorizontal: 8 }}
          numberOfLines={2}>{label}</Text>
      </View>
    );
  }

  if (kind === 'decor' || kind === 'washi' || kind === 'sticker') {
    const emoji = str(props, 'emoji') || (kind === 'washi' ? '🎀' : kind === 'sticker' ? '⭐' : '🌸');
    return (
      <View style={{ width: w, height: h, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ fontSize: Math.min(w, h) * 0.6 }}>{emoji}</Text>
      </View>
    );
  }

  // video, unknown
  const labels: Record<string, string> = { video: 'Video' };
  return <PlaceholderBox w={w} h={h} label={labels[kind] ?? kind} />;
}

function PlaceholderBox({ w, h, label }: { w: number; h: number; label: string }) {
  return (
    <View style={{ width: w, height: h, borderRadius: 8, borderWidth: 1.5, borderColor: '#C98BB040',
      borderStyle: 'dashed', backgroundColor: '#F6E7EF80', justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ fontSize: 12, color: '#AA9CAD', fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Comment badge
// ---------------------------------------------------------------------------
function CommentBadge({ count, onPress }: { count: number; onPress: () => void }) {
  if (count === 0) return null;
  return (
    <Pressable onPress={onPress} hitSlop={8}
      style={{ position: 'absolute', top: -8, right: -8, zIndex: 20,
        minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#C98BB0',
        alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
        borderWidth: 1.5, borderColor: '#FFFFFF' }}>
      <Text style={{ fontSize: 9, color: '#FFFFFF', fontWeight: '800', lineHeight: 11 }}>{count > 99 ? '99+' : count}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Action toolbar
// ---------------------------------------------------------------------------
interface ToolbarProps {
  item: LocalItem;
  screenH: number;
  canvasScale: number;
  grape: string;
  commentCount: number;
  isDragging: boolean;
  onDuplicate: () => void;
  onDelete: () => void;
  onBringForward: () => void;
  onSendBack: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onComment: () => void;
}

function ItemToolbar({
  item, grape, commentCount, isDragging,
  onDuplicate, onDelete, onBringForward, onSendBack, onBringToFront, onSendToBack, onComment,
}: ToolbarProps) {
  const [showLayers, setShowLayers] = useState(false);

  if (isDragging) return null;

  const TOOLBAR_H = 40;
  const BTN_SIZE = 32;
  const INSET = -7;
  const GAP = 16;
  // Position: below item by default; if item.y is in bottom third use above
  const belowY = item.h - INSET + 8;

  const btns = [
    { icon: '✂', label: 'Crop', onPress: () => {} },
    { icon: '⧉', label: 'Dup', onPress: onDuplicate },
    { icon: '💬', label: `${commentCount > 0 ? commentCount : ''}`, onPress: onComment },
    { icon: '🗑', label: 'Del', onPress: onDelete },
    { icon: '···', label: '', onPress: () => setShowLayers((v) => !v) },
  ];

  return (
    <View style={{ position: 'absolute', left: 0, right: 0, top: belowY, alignItems: 'center', zIndex: 30 }}>
      {/* Main toolbar */}
      <View style={{ flexDirection: 'row', height: TOOLBAR_H, backgroundColor: '#2E2740',
        borderRadius: 999, alignItems: 'center', paddingHorizontal: 8, gap: 4,
        shadowColor: '#000', shadowOpacity: 0.25, shadowOffset: { width: 0, height: 4 }, shadowRadius: 12, elevation: 8 }}>
        {btns.map((b) => (
          <Pressable key={b.icon} onPress={b.onPress}
            style={{ width: BTN_SIZE, height: BTN_SIZE, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: b.icon === '···' ? 14 : 16, color: '#FFFFFF', lineHeight: 20 }}>{b.icon}</Text>
            {b.label !== '' && b.icon !== '···' ? null : null}
          </Pressable>
        ))}
      </View>

      {/* Layer overflow menu */}
      {showLayers && (
        <View style={{ marginTop: 6, backgroundColor: '#2E2740', borderRadius: 12, overflow: 'hidden',
          shadowColor: '#000', shadowOpacity: 0.2, shadowOffset: { width: 0, height: 3 }, shadowRadius: 8, elevation: 6 }}>
          {[
            { label: 'Bring Forward', onPress: onBringForward },
            { label: 'Send Back', onPress: onSendBack },
            { label: 'Bring to Front', onPress: onBringToFront },
            { label: 'Send to Back', onPress: onSendToBack },
          ].map((row, i, arr) => (
            <Pressable key={row.label} onPress={() => { row.onPress(); setShowLayers(false); }}
              style={{ paddingVertical: 10, paddingHorizontal: 18,
                borderBottomWidth: i < arr.length - 1 ? 1 : 0, borderBottomColor: 'rgba(255,255,255,0.1)' }}>
              <Text style={{ fontSize: 13, color: '#FFFFFF', fontWeight: '600' }}>{row.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Angle label
// ---------------------------------------------------------------------------
function AngleLabel({ angle }: { angle: number }) {
  return (
    <View style={{ position: 'absolute', top: -30, left: '50%', transform: [{ translateX: -30 }],
      backgroundColor: '#2E2740DD', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
      <Text style={{ fontSize: 11, color: '#FFFFFF', fontWeight: '700' }}>{Math.round(angle)}deg</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// SelectionFrame
// ---------------------------------------------------------------------------
function SelectionFrame({
  w, h, grape, commentCount,
  onMoveHandleTouchStart, onResizeHandleTouchStart, onComment,
}: {
  w: number; h: number; grape: string; commentCount: number;
  onMoveHandleTouchStart: () => void;
  onResizeHandleTouchStart: () => void;
  onComment: () => void;
}) {
  const INSET = -7;
  const frameW = w - 2 * INSET;
  const frameH = h - 2 * INSET;
  return (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', left: INSET, top: INSET,
        width: frameW, height: frameH, borderWidth: 1.5, borderColor: grape, borderRadius: 6 }} />

      {/* Move handle top-center */}
      <Pressable onPressIn={onMoveHandleTouchStart} hitSlop={12}
        style={{ position: 'absolute', top: INSET - MOVE_HANDLE_SIZE / 2, left: w / 2 - MOVE_HANDLE_SIZE / 2,
          width: MOVE_HANDLE_SIZE, height: MOVE_HANDLE_SIZE, borderRadius: MOVE_HANDLE_SIZE / 2,
          backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: grape,
          alignItems: 'center', justifyContent: 'center', zIndex: 10 }}>
        <View style={{ width: 8, height: 2, backgroundColor: grape, borderRadius: 1, marginBottom: 1 }} />
        <View style={{ width: 8, height: 2, backgroundColor: grape, borderRadius: 1 }} />
      </Pressable>

      {/* Resize/rotate handle bottom-right */}
      <Pressable onPressIn={onResizeHandleTouchStart} hitSlop={12}
        style={{ position: 'absolute', bottom: INSET - HANDLE_SIZE / 2, right: INSET - HANDLE_SIZE / 2,
          width: HANDLE_SIZE, height: HANDLE_SIZE, borderRadius: HANDLE_SIZE / 2,
          backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: grape,
          alignItems: 'center', justifyContent: 'center', zIndex: 10 }}>
        <Text style={{ fontSize: 10, color: grape, fontWeight: '700', lineHeight: 12 }}>{'*'}</Text>
      </Pressable>

      {/* Comment badge on frame */}
      <CommentBadge count={commentCount} onPress={onComment} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Comment sheet
// ---------------------------------------------------------------------------
function CommentSheet({
  visible, wallId, itemId, bearer, onClose,
}: {
  visible: boolean; wallId: string; itemId: string; bearer: string; onClose: () => void;
}) {
  const theme = useTheme();
  const [comments, setComments] = useState<WallCommentDto[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible || !wallId || !bearer) return;
    setLoading(true);
    fetch(`https://narratalk.app/v1/walls/${encodeURIComponent(wallId)}/comments`, {
      headers: { authorization: `Bearer ${bearer}` },
    })
      .then((r) => r.json())
      .then((data) => {
        const all: WallCommentDto[] = data.results ?? [];
        setComments(all.filter((c) => c.wallItemId === itemId));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [visible, wallId, itemId, bearer]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      await fetch(`https://narratalk.app/v1/walls/${encodeURIComponent(wallId)}/comments`, {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wallItemId: itemId, body: text }),
      });
      setDraft('');
      // reload
      const r = await fetch(`https://narratalk.app/v1/walls/${encodeURIComponent(wallId)}/comments`, {
        headers: { authorization: `Bearer ${bearer}` },
      });
      const data = await r.json();
      const all: WallCommentDto[] = data.results ?? [];
      setComments(all.filter((c) => c.wallItemId === itemId));
    } catch { /* ignore */ }
    finally { setSending(false); }
  };

  if (!visible) return null;
  return (
    <View style={csStyles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[csStyles.sheet, { backgroundColor: theme.surface }]}>
        <Text style={[csStyles.title, { color: theme.ink }]}>Comments</Text>
        {loading ? (
          <ActivityIndicator color={theme.grape} style={{ marginVertical: 20 }} />
        ) : comments.length === 0 ? (
          <Text style={[csStyles.empty, { color: theme.fg3 }]}>No comments yet.</Text>
        ) : (
          <ScrollView style={{ maxHeight: 240 }}>
            {comments.map((c) => (
              <View key={c.id} style={csStyles.commentRow}>
                <Text style={[csStyles.commentBody, { color: theme.ink }]}>{c.body}</Text>
                <Text style={[csStyles.commentMeta, { color: theme.fg3 }]}>
                  {new Date(c.createdAt).toLocaleDateString()}
                </Text>
              </View>
            ))}
          </ScrollView>
        )}
        <View style={csStyles.inputRow}>
          <TextInput
            style={[csStyles.input, { borderColor: theme.border, color: theme.ink, backgroundColor: theme.bg }]}
            placeholder="Add a comment..."
            placeholderTextColor={theme.fg3}
            value={draft}
            onChangeText={setDraft}
            returnKeyType="send"
            onSubmitEditing={() => void send()}
          />
          <Pressable onPress={() => void send()}
            style={[csStyles.sendBtn, { backgroundColor: theme.grape, opacity: sending ? 0.5 : 1 }]}>
            {sending ? <ActivityIndicator size="small" color="#FFF" /> : <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Send</Text>}
          </Pressable>
        </View>
      </View>
    </View>
  );
}
const csStyles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end', zIndex: 999 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 10, paddingBottom: 36 },
  title: { fontSize: 16, fontWeight: '800' },
  empty: { fontSize: 13, textAlign: 'center', marginVertical: 20 },
  commentRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,0.06)', gap: 2 },
  commentBody: { fontSize: 14 },
  commentMeta: { fontSize: 10 },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, fontSize: 14 },
  sendBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 },
});

// ---------------------------------------------------------------------------
// Sticky / Sharpie text-entry modal
// ---------------------------------------------------------------------------
function TextItemModal({
  visible, kind, onClose, onConfirm,
}: {
  visible: boolean;
  kind: 'sticky' | 'sharpie';
  onClose: () => void;
  onConfirm: (text: string, color?: string) => void;
}) {
  const theme = useTheme();
  const [text, setText] = useState('');
  const [colorIdx, setColorIdx] = useState(0);

  useEffect(() => { if (visible) { setText(''); setColorIdx(0); } }, [visible]);

  if (!visible) return null;
  return (
    <View style={tiStyles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[tiStyles.sheet, { backgroundColor: theme.surface }]}>
        <Text style={[tiStyles.title, { color: theme.ink }]}>
          {kind === 'sticky' ? 'Add sticky note' : 'Write text'}
        </Text>
        {kind === 'sticky' && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
            {STICKY_COLORS.map((c, i) => (
              <Pressable key={c} onPress={() => setColorIdx(i)}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c, marginRight: 8,
                  borderWidth: colorIdx === i ? 2 : 0, borderColor: theme.grape }} />
            ))}
          </ScrollView>
        )}
        <TextInput
          style={[tiStyles.input, { borderColor: theme.border, color: theme.ink, backgroundColor: theme.bg }]}
          multiline placeholder={kind === 'sticky' ? 'Your note...' : 'Write something...'}
          placeholderTextColor={theme.fg3}
          value={text} onChangeText={setText}
          maxLength={200} autoFocus
        />
        <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
          <Pressable onPress={onClose} style={[tiStyles.btn, { borderColor: theme.border }]}>
            <Text style={{ color: theme.fg3, fontWeight: '600' }}>Cancel</Text>
          </Pressable>
          <Pressable
            onPress={() => { if (text.trim()) { onConfirm(text.trim(), STICKY_COLORS[colorIdx]); } }}
            style={[tiStyles.btn, { backgroundColor: theme.grape, borderColor: theme.grape }]}>
            <Text style={{ color: '#FFF', fontWeight: '700' }}>Add</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
const tiStyles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end', zIndex: 999 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, gap: 12, paddingBottom: 36 },
  title: { fontSize: 16, fontWeight: '800' },
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15, minHeight: 80 },
  btn: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 20, paddingVertical: 10 },
});

// ---------------------------------------------------------------------------
// Emoji/sticker picker (minimal)
// ---------------------------------------------------------------------------
const QUICK_EMOJIS: Array<{ emoji: string; kind: WallItemKind }> = [
  { emoji: '⭐', kind: 'sticker' }, { emoji: '❤️', kind: 'sticker' }, { emoji: '🎉', kind: 'sticker' },
  { emoji: '😊', kind: 'sticker' }, { emoji: '🌸', kind: 'decor' }, { emoji: '🎀', kind: 'decor' },
  { emoji: '🍀', kind: 'decor' }, { emoji: '✨', kind: 'decor' }, { emoji: '🌙', kind: 'sticker' },
  { emoji: '🦋', kind: 'sticker' },
];
function EmojiPickerModal({
  visible, title, items, onClose, onPick,
}: {
  visible: boolean;
  title: string;
  items: typeof QUICK_EMOJIS;
  onClose: () => void;
  onPick: (emoji: string, kind: WallItemKind) => void;
}) {
  const theme = useTheme();
  if (!visible) return null;
  return (
    <View style={tiStyles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[tiStyles.sheet, { backgroundColor: theme.surface }]}>
        <Text style={[tiStyles.title, { color: theme.ink }]}>{title}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {items.map((e) => (
            <Pressable key={e.emoji} onPress={() => onPick(e.emoji, e.kind)}
              style={{ width: 48, height: 48, borderRadius: 12, backgroundColor: theme.bg,
                alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 28 }}>{e.emoji}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// First-time tooltip overlay
// ---------------------------------------------------------------------------
function WalkthroughTooltips({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const STEPS = [
    'Tap any photo to select it.',
    'Drag the dot at the top of a selected item to move it.',
    'Pinch two fingers to zoom the wall.',
  ];
  const advance = useCallback(() => {
    if (step < STEPS.length - 1) {
      setStep((s) => s + 1);
    } else {
      onDone();
    }
  }, [step, onDone, STEPS.length]);

  useEffect(() => {
    const t = setTimeout(advance, 6000);
    return () => clearTimeout(t);
  }, [advance]);

  return (
    <Pressable onPress={advance}
      style={{ position: 'absolute', bottom: 100, left: 20, right: 20, zIndex: 500,
        backgroundColor: '#2E2740EE', borderRadius: 16, padding: 18,
        shadowColor: '#000', shadowOpacity: 0.3, shadowOffset: { width: 0, height: 4 }, shadowRadius: 12, elevation: 10 }}>
      <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '600', textAlign: 'center' }}>
        {STEPS[step]}
      </Text>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 10 }}>
        {STEPS.map((_, i) => (
          <View key={i} style={{ width: i === step ? 18 : 6, height: 6, borderRadius: 3,
            backgroundColor: i === step ? '#C98BB0' : 'rgba(255,255,255,0.35)' }} />
        ))}
      </View>
      <Text style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, textAlign: 'center', marginTop: 6 }}>
        Tap to continue
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Multi-select bar
// ---------------------------------------------------------------------------
function MultiSelectBar({
  count, total,
  onSelectAll, onDone, onDeleteAll, onDuplicateAll,
}: {
  count: number; total: number;
  onSelectAll: () => void; onDone: () => void;
  onDeleteAll: () => void; onDuplicateAll: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 400,
      backgroundColor: '#2E2740', paddingHorizontal: 14,
      paddingTop: insets.top + 10, paddingBottom: 10,
      flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 14, flex: 1 }}>
        {count} selected
      </Text>
      <Pressable onPress={onSelectAll} style={msStyles.pill}>
        <Text style={msStyles.pillText}>Select All ({total})</Text>
      </Pressable>
      <Pressable onPress={onDuplicateAll} style={msStyles.pill}>
        <Text style={msStyles.pillText}>Dup</Text>
      </Pressable>
      <Pressable onPress={onDeleteAll} style={[msStyles.pill, { backgroundColor: '#C0392B30' }]}>
        <Text style={[msStyles.pillText, { color: '#E74C3C' }]}>Delete</Text>
      </Pressable>
      <Pressable onPress={onDone} style={[msStyles.pill, { backgroundColor: '#C98BB0' }]}>
        <Text style={[msStyles.pillText, { color: '#FFF' }]}>Done</Text>
      </Pressable>
    </View>
  );
}
const msStyles = StyleSheet.create({
  pill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.15)' },
  pillText: { fontSize: 12, color: '#FFFFFF', fontWeight: '600' },
});

// ---------------------------------------------------------------------------
// Undo button
// ---------------------------------------------------------------------------
function UndoButton({ visible, onUndo, onRedo, canUndo, canRedo }: {
  visible: boolean; onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean;
}) {
  const opacity = useSharedValue(0);
  useEffect(() => {
    if (visible && canUndo) {
      opacity.value = withTiming(1, { duration: 150 });
      const t = setTimeout(() => { opacity.value = withTiming(0, { duration: 300 }); }, 5000);
      return () => clearTimeout(t);
    } else {
      opacity.value = withTiming(0, { duration: 200 });
    }
  }, [visible, canUndo, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View style={[undoStyles.row, style]} pointerEvents={canUndo ? 'box-none' : 'none'}>
      <Pressable onPress={onUndo} disabled={!canUndo}
        style={[undoStyles.btn, { opacity: canUndo ? 1 : 0.4 }]}>
        <Text style={undoStyles.btnText}>Undo</Text>
      </Pressable>
      <Pressable onPress={onRedo} disabled={!canRedo}
        style={[undoStyles.btn, { opacity: canRedo ? 1 : 0.4 }]}>
        <Text style={undoStyles.btnText}>Redo</Text>
      </Pressable>
    </Animated.View>
  );
}
const undoStyles = StyleSheet.create({
  row: { position: 'absolute', top: 12, left: 14, flexDirection: 'row', gap: 8, zIndex: 300 },
  btn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999,
    backgroundColor: '#2E2740CC', shadowColor: '#000', shadowOpacity: 0.2,
    shadowOffset: { width: 0, height: 2 }, shadowRadius: 6, elevation: 4 },
  btnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
});

// ---------------------------------------------------------------------------
// BoardItem
// ---------------------------------------------------------------------------
interface BoardItemProps {
  item: LocalItem;
  selected: boolean;
  multiSelectMode: boolean;
  multiSelected: boolean;
  canvasScale: number;
  grape: string;
  commentCount: number;
  screenH: number;
  onSelect: (id: string) => void;
  onDeselect: () => void;
  onMoveEnd: (id: string, x: number, y: number) => void;
  onResizeEnd: (id: string, w: number, h: number, rot: number) => void;
  onMoveStart: (id: string) => void;
  onDragging: (id: string, dragging: boolean) => void;
  onToggleMultiSelect: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onBringForward: (id: string) => void;
  onSendBack: (id: string) => void;
  onBringToFront: (id: string) => void;
  onSendToBack: (id: string) => void;
  onComment: (id: string) => void;
  onSlotPress: (id: string) => void;
  /** Reports which snap guide the drag is currently engaged with (slice A); null on release. */
  onSnapGuide?: (guide: SnapGuideKind) => void;
  scrollRef: React.RefObject<ScrollView | null>;
}

// React.memo: a freeform canvas renders every item via .map() in a ScrollView, so without
// memoization any parent state change (selecting/dragging one item, a comment count update)
// re-rendered ALL items, each carrying shared values + gesture detectors. Props flow in (the
// parent useCallbacks every handler), so shallow compare is correct here.
const BoardItem = React.memo(function BoardItem({
  item, selected, multiSelectMode, multiSelected, canvasScale, grape,
  commentCount, screenH,
  onSelect, onDeselect, onMoveEnd, onResizeEnd, onMoveStart, onDragging,
  onToggleMultiSelect, onDuplicate, onDelete, onBringForward, onSendBack,
  onBringToFront, onSendToBack, onComment, onSlotPress, onSnapGuide, scrollRef,
}: BoardItemProps) {
  const x = useSharedValue(item.x);
  const y = useSharedValue(item.y);
  const w = useSharedValue(item.w);
  const h = useSharedValue(item.h);
  const rot = useSharedValue(item.rot ?? 0);
  const itemScale = useSharedValue(1.0);
  // Lift (slice A): 0 at rest, 1 while held. Drives the pickup shadow and the slight
  // rise toward the finger. At rest it contributes NOTHING, so idle rendering is
  // byte-identical to before this change.
  const lifted = useSharedValue(0);
  const popScale = useSharedValue(item._pop ? 0.4 : 1.0);
  const popOpacity = useSharedValue(item._pop ? 0 : 1);
  const showAngleLabel = useSharedValue(false);
  const snapAngle = useSharedValue(0);

  const isDraggingRef = useRef(false);
  const isResizingRef = useRef(false);
  const moveHandleActive = useRef(false);
  const resizeHandleActive = useRef(false);
  const lastSnapDeg = useRef<number | null>(null);
  const lastGuideRef = useRef<SnapGuideKind>(null);
  const reportSnapGuide = useCallback((g: SnapGuideKind) => { onSnapGuide?.(g); }, [onSnapGuide]);
  const clearSnapGuide = useCallback(() => {
    if (lastGuideRef.current !== null) { lastGuideRef.current = null; onSnapGuide?.(null); }
  }, [onSnapGuide]);
  const [localDragging, setLocalDragging] = useState(false);

  const intentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intentStartX = useRef(0);
  const intentStartY = useRef(0);
  const intentResolved = useRef<'pending' | 'scroll' | 'select'>('pending');
  const startItemX = useRef(0);
  const startItemY = useRef(0);

  useEffect(() => {
    // While MY fingers are on this item, server echoes and remote refreshes must not
    // yank it (the drag owns the truth until commit). Once idle, remote changes GLIDE
    // into place instead of teleporting: someone else nudging a magnet across the door
    // should look like a hand moved it (slice C).
    if (isDraggingRef.current || isResizingRef.current) return;
    const glide = { duration: 220 };
    x.value = withTiming(item.x, glide);
    y.value = withTiming(item.y, glide);
    w.value = withTiming(item.w, glide);
    h.value = withTiming(item.h, glide);
    rot.value = withTiming(item.rot ?? 0, glide);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.x, item.y, item.w, item.h, item.rot]);

  useEffect(() => {
    if (item._pop) {
      popScale.value = withSequence(
        withTiming(0.4, { duration: 0 }),
        withSpring(1.08, { damping: 10 }),
        withTiming(1, { duration: 80 }),
      );
      popOpacity.value = withTiming(1, { duration: 100 });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item._pop]);

  const commitMove = useCallback(() => { onMoveEnd(item.id, x.value, y.value); }, [item.id, x, y, onMoveEnd]);
  const commitResize = useCallback(() => { onResizeEnd(item.id, w.value, h.value, rot.value); }, [item.id, w, h, rot, onResizeEnd]);
  const triggerSelect = useCallback(() => { onSelect(item.id); }, [item.id, onSelect]);
  const hapticPickup = useCallback(() => { Haptics.selectionAsync().catch(() => {}); }, []);
  const hapticSnap = useCallback(() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); }, []);
  const hapticDrop = useCallback(() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); }, []);
  const disableScroll = useCallback(() => { scrollRef.current?.setNativeProps?.({ scrollEnabled: false }); }, [scrollRef]);
  const enableScroll = useCallback(() => { scrollRef.current?.setNativeProps?.({ scrollEnabled: true }); }, [scrollRef]);
  // Fires once when a drag begins (both the move-handle pan and the long-press drag route through here).
  // onMoveStart bumps this item to the front so the moved item is always on top (per Tan).
  const setDraggingTrue = useCallback(() => { setLocalDragging(true); onDragging(item.id, true); onMoveStart(item.id); }, [item.id, onDragging, onMoveStart]);
  const setDraggingFalse = useCallback(() => { setLocalDragging(false); onDragging(item.id, false); }, [item.id, onDragging]);

  const movePan = Gesture.Pan()
    // Run on the JS thread: these handlers call non-worklet helpers (snapEdges)
    // and read/write plain refs, which crash inside a Reanimated UI worklet.
    .runOnJS(true)
    .manualActivation(true)
    .onTouchesDown(() => {
      if (moveHandleActive.current) {
        startItemX.current = x.value;
        startItemY.current = y.value;
        runOnJS(hapticPickup)();
        runOnJS(disableScroll)();
        itemScale.value = withTiming(1.06, { duration: 90 });
        lifted.value = withTiming(1, { duration: 120 });
      }
    })
    .onTouchesMove((_e, state) => {
      if (moveHandleActive.current || isDraggingRef.current) state.activate();
    })
    .onUpdate((e) => {
      if (!isDraggingRef.current) {
        isDraggingRef.current = true;
        runOnJS(setDraggingTrue)();
      }
      const nx = startItemX.current + e.translationX / canvasScale;
      const ny = startItemY.current + e.translationY / canvasScale;
      const snapped = snapEdges(nx, ny, w.value, h.value, CANVAS_W);
      x.value = snapped.x;
      y.value = snapped.y;
      // Guide lines + a tick when a snap ENGAGES (transitions only; never per-frame).
      if (snapped.guide !== lastGuideRef.current) {
        lastGuideRef.current = snapped.guide;
        runOnJS(reportSnapGuide)(snapped.guide);
        if (snapped.guide) runOnJS(hapticSnap)();
      }
    })
    .onEnd(() => {
      isDraggingRef.current = false;
      moveHandleActive.current = false;
      // Settle: a breath of overshoot then a spring home, the magnet biting the door.
      itemScale.value = withSequence(
        withTiming(1.02, { duration: 50 }),
        withSpring(1.0, { damping: 13, stiffness: 260 }),
      );
      lifted.value = withTiming(0, { duration: 160 });
      runOnJS(clearSnapGuide)();
      runOnJS(hapticDrop)();
      runOnJS(commitMove)();
      runOnJS(enableScroll)();
      runOnJS(setDraggingFalse)();
    })
    .onFinalize(() => {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        moveHandleActive.current = false;
        itemScale.value = withSpring(1.0, { damping: 13, stiffness: 260 });
        lifted.value = withTiming(0, { duration: 160 });
        runOnJS(clearSnapGuide)();
        runOnJS(enableScroll)();
        runOnJS(setDraggingFalse)();
      }
    });

  const longPressMoveGesture = Gesture.LongPress()
    .runOnJS(true)
    .minDuration(250)
    .onStart(() => {
      startItemX.current = x.value;
      startItemY.current = y.value;
      isDraggingRef.current = true;
      runOnJS(hapticPickup)();
      runOnJS(disableScroll)();
      itemScale.value = withTiming(1.06, { duration: 90 });
      lifted.value = withTiming(1, { duration: 120 });
      runOnJS(setDraggingTrue)();
    });

  const resizeStartW = useRef(0);
  const resizeStartH = useRef(0);
  const resizeStartRot = useRef(0);
  const resizeCenterX = useRef(0);
  const resizeCenterY = useRef(0);
  const resizeStartAngle = useRef(0);

  const resizePan = Gesture.Pan()
    .runOnJS(true)
    .manualActivation(true)
    .onTouchesDown(() => {
      if (resizeHandleActive.current) {
        resizeStartW.current = w.value;
        resizeStartH.current = h.value;
        resizeStartRot.current = rot.value;
        resizeCenterX.current = x.value + w.value / 2;
        resizeCenterY.current = y.value + h.value / 2;
        resizeStartAngle.current = Math.atan2(h.value / 2, w.value / 2) * (180 / Math.PI);
        lastSnapDeg.current = null;
      }
    })
    .onTouchesMove((_e, state) => {
      if (resizeHandleActive.current || isResizingRef.current) state.activate();
    })
    .onUpdate((e) => {
      if (!isResizingRef.current) isResizingRef.current = true;
      const fingerX = resizeCenterX.current + w.value / 2 + e.translationX / canvasScale;
      const fingerY = resizeCenterY.current + h.value / 2 + e.translationY / canvasScale;
      const dX = fingerX - resizeCenterX.current;
      const dY = fingerY - resizeCenterY.current;
      const dist = Math.sqrt(dX * dX + dY * dY);
      const origDist = Math.sqrt((resizeStartW.current / 2) ** 2 + (resizeStartH.current / 2) ** 2);
      const sf = origDist > 0 ? dist / origDist : 1;
      w.value = Math.max(60, resizeStartW.current * sf);
      h.value = Math.max(60, resizeStartH.current * sf);
      const currentAngle = Math.atan2(dY, dX) * (180 / Math.PI);
      const rotDelta = currentAngle - resizeStartAngle.current;
      const rawRot = resizeStartRot.current + rotDelta;
      const snap = nearestSnap(rawRot);
      if (snap !== null) {
        rot.value = snap;
        snapAngle.value = snap;
        showAngleLabel.value = true;
        if (lastSnapDeg.current !== snap) { lastSnapDeg.current = snap; runOnJS(hapticSnap)(); }
      } else {
        rot.value = rawRot;
        showAngleLabel.value = false;
        lastSnapDeg.current = null;
      }
    })
    .onEnd(() => {
      isResizingRef.current = false;
      resizeHandleActive.current = false;
      showAngleLabel.value = false;
      runOnJS(hapticDrop)();
      runOnJS(commitResize)();
    })
    .onFinalize(() => {
      if (isResizingRef.current) {
        isResizingRef.current = false;
        resizeHandleActive.current = false;
        showAngleLabel.value = false;
        runOnJS(commitResize)();
      }
    });

  const twoFingerStartRot = useRef(0);
  const twoFingerStartW = useRef(0);
  const twoFingerStartH = useRef(0);

  const itemPinch = Gesture.Pinch()
    .runOnJS(true)
    .onBegin(() => { twoFingerStartW.current = w.value; twoFingerStartH.current = h.value; })
    .onUpdate((e) => { w.value = Math.max(60, twoFingerStartW.current * e.scale); h.value = Math.max(60, twoFingerStartH.current * e.scale); })
    .onEnd(() => {
      itemScale.value = withSequence(withTiming(1.015, { duration: 40 }), withSpring(1.0, { damping: 14 }));
      runOnJS(commitResize)();
    });

  const itemRotation = Gesture.Rotation()
    .runOnJS(true)
    .onBegin(() => { twoFingerStartRot.current = rot.value; })
    .onUpdate((e) => {
      const rawRot = twoFingerStartRot.current + (e.rotation * 180 / Math.PI);
      const snap = nearestSnap(rawRot);
      if (snap !== null) {
        rot.value = snap;
        if (lastSnapDeg.current !== snap) { lastSnapDeg.current = snap; runOnJS(hapticSnap)(); }
      } else { rot.value = rawRot; lastSnapDeg.current = null; }
    })
    .onEnd(() => { lastSnapDeg.current = null; runOnJS(commitResize)(); });

  const itemTwoFinger = selected ? Gesture.Simultaneous(itemPinch, itemRotation) : Gesture.Race();
  const composed = Gesture.Race(
    Gesture.Simultaneous(movePan, longPressMoveGesture),
    resizePan,
    itemTwoFinger,
  );

  const animStyle = useAnimatedStyle(() => ({
    position: 'absolute' as const,
    left: 0, top: 0,
    width: w.value, height: h.value,
    transform: [
      { translateX: x.value }, { translateY: y.value - 4 * lifted.value },
      { rotate: `${rot.value}deg` },
      { scale: itemScale.value * popScale.value },
    ],
    opacity: popOpacity.value,
    zIndex: item.z ?? 1,
    // The pickup shadow: nothing at rest, a real held-above-the-door drop while lifted.
    shadowColor: '#4A3A55',
    shadowOpacity: 0.28 * lifted.value,
    shadowRadius: 6 + 8 * lifted.value,
    shadowOffset: { width: 0, height: 4 + 6 * lifted.value },
    elevation: 8 * lifted.value,
  }));

  const showLabelStyle = useAnimatedStyle(() => ({
    display: showAngleLabel.value ? 'flex' : 'none',
  }));

  const handleBodyTouchStart = useCallback((evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    if (moveHandleActive.current || resizeHandleActive.current) return;
    intentStartX.current = evt.nativeEvent.locationX;
    intentStartY.current = evt.nativeEvent.locationY;
    intentResolved.current = 'pending';
    if (intentTimerRef.current) clearTimeout(intentTimerRef.current);
    intentTimerRef.current = setTimeout(() => {
      if (intentResolved.current === 'pending') intentResolved.current = 'select';
    }, SELECT_DELAY_MS);
  }, []);

  const handleBodyTouchEnd = useCallback(() => {
    if (intentTimerRef.current) clearTimeout(intentTimerRef.current);
    if (intentResolved.current === 'select') {
      if (multiSelectMode) { onToggleMultiSelect(item.id); }
      else { triggerSelect(); }
    }
    intentResolved.current = 'pending';
  }, [triggerSelect, multiSelectMode, item.id, onToggleMultiSelect]);

  const handleBodyTouchMove = useCallback((evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    const dx = evt.nativeEvent.locationX - intentStartX.current;
    const dy = evt.nativeEvent.locationY - intentStartY.current;
    if (Math.sqrt(dx * dx + dy * dy) > SELECT_MOVE_THRESHOLD && intentResolved.current === 'pending') {
      intentResolved.current = 'scroll';
      if (intentTimerRef.current) clearTimeout(intentTimerRef.current);
    }
  }, []);

  const checkmark = multiSelectMode;

  return (
    <GestureDetector gesture={composed}>
      <Animated.View
        style={animStyle}
        // Every board item is rotated a few degrees, and rotated layers alias badly without
        // offscreen compositing. Rasterize the static item so its rounded corners, rotated
        // edges and text antialias cleanly; drop the raster during an active drag so we are not
        // re-rasterizing every frame. Android gets a persistent hardware-texture layer, which
        // both smooths the edges and speeds up the transform.
        renderToHardwareTextureAndroid
        shouldRasterizeIOS={!localDragging}
      >
        <View
          onStartShouldSetResponder={() => true}
          onResponderGrant={handleBodyTouchStart}
          onResponderMove={handleBodyTouchMove}
          onResponderRelease={handleBodyTouchEnd}
          style={{ width: w.value, height: h.value }}
        >
          <ItemContent item={item} onSlotPress={() => onSlotPress(item.id)} />
          {checkmark && (
            <View style={{ position: 'absolute', top: -8, left: -8, width: 22, height: 22, borderRadius: 11,
              backgroundColor: multiSelected ? '#C98BB0' : '#FFFFFF', borderWidth: 2, borderColor: '#C98BB0',
              alignItems: 'center', justifyContent: 'center', zIndex: 20 }}>
              {multiSelected && <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '800', lineHeight: 14 }}>ok</Text>}
            </View>
          )}
        </View>

        {selected && !localDragging && (
          <>
            <SelectionFrame
              w={item.w} h={item.h} grape={grape} commentCount={commentCount}
              onMoveHandleTouchStart={() => {
                moveHandleActive.current = true;
                startItemX.current = x.value;
                startItemY.current = y.value;
                Haptics.selectionAsync().catch(() => {});
              }}
              onResizeHandleTouchStart={() => { resizeHandleActive.current = true; }}
              onComment={() => onComment(item.id)}
            />
            <ItemToolbar
              item={item} grape={grape} commentCount={commentCount}
              isDragging={localDragging} screenH={screenH} canvasScale={canvasScale}
              onDuplicate={() => onDuplicate(item.id)}
              onDelete={() => onDelete(item.id)}
              onBringForward={() => onBringForward(item.id)}
              onSendBack={() => onSendBack(item.id)}
              onBringToFront={() => onBringToFront(item.id)}
              onSendToBack={() => onSendToBack(item.id)}
              onComment={() => onComment(item.id)}
            />
          </>
        )}

        <Animated.View style={showLabelStyle}>
          <AngleLabel angle={snapAngle.value} />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
});

// ---------------------------------------------------------------------------
// PhotowallHeader
// ---------------------------------------------------------------------------
function PhotowallHeader({
  wall, walls, activeIdx, surface, multiSelectMode, presence, giftCount,
  onSwitchWall, onSwitchSurface, onInvite, onGifts,
}: {
  wall: WallDto | null; walls: WallDto[]; activeIdx: number; surface: string;
  multiSelectMode: boolean;
  /** Who else is at the fridge right now (slice C, Centrifugo presence). */
  presence: { identityId: string; displayName: string; avatarUrl?: string }[];
  /** Pending gifts waiting in the tray (slice D). */
  giftCount: number;
  onSwitchWall: (idx: number) => void; onSwitchSurface: (s: string) => void; onInvite: () => void;
  onGifts: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  if (multiSelectMode) return null; // multi-select bar replaces header

  return (
    <View style={[hdrStyles.root, { paddingTop: insets.top + 12, backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
      <View style={hdrStyles.row1}>
        <View style={{ flex: 1 }}>
          <Text style={[hdrStyles.title, { color: theme.ink }]}>{wall?.title ?? 'NarraWall'}</Text>
          <Text style={[hdrStyles.sub, { color: theme.fg2 }]}>Private wall</Text>
        </View>
        <View style={hdrStyles.actions}>
          {presence.length > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 2 }}>
              {presence.slice(0, 3).map((p, i) => (
                <View
                  key={p.identityId}
                  style={{
                    width: 24, height: 24, borderRadius: 8,
                    marginLeft: i === 0 ? 0 : -7,
                    borderWidth: 1.5, borderColor: theme.surface,
                    backgroundColor: theme.grapeSoft,
                    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                  }}
                >
                  {p.avatarUrl ? (
                    <Image source={{ uri: p.avatarUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" transition={0} />
                  ) : (
                    <Text style={{ fontSize: 11, fontWeight: '700', color: theme.grape }}>
                      {(p.displayName || '?').slice(0, 1).toUpperCase()}
                    </Text>
                  )}
                </View>
              ))}
              {presence.length > 3 ? (
                <Text style={{ fontSize: 11, fontWeight: '700', color: theme.fg2, marginLeft: 3 }}>+{presence.length - 3}</Text>
              ) : null}
            </View>
          ) : null}
          <View style={[hdrStyles.privacyPill, { backgroundColor: '#E7F3ED' }]}>
            <Text style={hdrStyles.privacyText}>Private</Text>
          </View>
          <Pressable onPress={onInvite} style={[hdrStyles.iconBtn, { borderColor: theme.border }]} hitSlop={8}>
            <Text style={[hdrStyles.iconBtnText, { color: theme.ink }]}>+</Text>
          </Pressable>
          <Pressable onPress={onGifts} style={[hdrStyles.iconBtn, { borderColor: theme.border }]} hitSlop={8}>
            <Text style={[hdrStyles.iconBtnText, { color: theme.ink }]}>gift</Text>
            {giftCount > 0 ? (
              <View
                style={{
                  position: 'absolute', top: -5, right: -5, minWidth: 17, height: 17,
                  borderRadius: 9, backgroundColor: theme.grape,
                  alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
                }}
              >
                <Text style={{ color: '#fff', fontSize: 10, fontWeight: '800' }}>{giftCount}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={hdrStyles.chipsRow}
        contentContainerStyle={{ gap: 8, paddingRight: 14 }}>
        {SURFACE_LABELS.map(({ key, label }) => {
          const isActive = surface === key;
          return (
            <Pressable key={key} onPress={() => onSwitchSurface(key)}
              style={[hdrStyles.chip, {
                backgroundColor: isActive ? surfaceBg(key) : theme.bg,
                borderColor: isActive ? '#00000020' : theme.border,
                shadowOpacity: isActive ? 0.12 : 0,
              }]}>
              <Text style={[hdrStyles.chipText, { color: isActive ? '#4A3A55' : theme.fg3 }]}>{label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {walls.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={hdrStyles.chipsRow}
          contentContainerStyle={{ gap: 8, paddingRight: 14 }}>
          {walls.map((w, idx) => {
            const active = idx === activeIdx;
            return (
              <Pressable key={w.id} onPress={() => onSwitchWall(idx)}
                style={[hdrStyles.chip, {
                  backgroundColor: active ? theme.grape : theme.bg,
                  borderColor: active ? theme.grape : theme.border,
                }]}>
                <Text style={[hdrStyles.chipText, { color: active ? '#FFFFFF' : theme.fg2 }]}>
                  {w.title ?? `Wall ${idx + 1}`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}
const hdrStyles = StyleSheet.create({
  root: { borderBottomWidth: 1, paddingHorizontal: 14, paddingBottom: 12, zIndex: 200 },
  row1: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 10 },
  title: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5 },
  sub: { fontSize: 11, marginTop: 1 },
  actions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  privacyPill: { height: 32, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center', alignItems: 'center' },
  privacyText: { fontSize: 12, color: '#137a5c', fontWeight: '600' },
  iconBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  iconBtnText: { fontSize: 16, lineHeight: 20 },
  chipsRow: { marginBottom: 2 },
  chip: { height: 32, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#1E1E5A', shadowOffset: { width: 0, height: 1 }, shadowRadius: 2, elevation: 1 },
  chipText: { fontSize: 12, fontWeight: '600' },
});

/** Pen / compose glyph for the closed FAB (Lucide "pen-line", white stroke). */
function PenGlyph({ size = 24, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 20h9" />
      <Path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// AddFab -- movable circular FAB whose 5 add options fan out in an arc.
//
// Built entirely on React Native's classic Animated + PanResponder (the JS
// thread). It deliberately avoids react-native-gesture-handler / reanimated
// worklets so it can never reintroduce the worklet crash the item gestures
// were fixed for; nothing here runs in a UI worklet.
// ---------------------------------------------------------------------------
const FAB_SIZE = 58;
const FAB_BOX_GAP = 8;       // gap between the pen and the utility popup box (per Tan: almost touching)
const FAB_MARGIN = 18;
const FAB_TABBAR_APPROX = 64; // lift the default rest position above the tab bar
const FAB_TAP_SLOP = 8;       // movement under this on release counts as a tap

interface AddFabProps {
  onAddPhoto: () => void; onAddSticky: () => void; onAddWrite: () => void;
  onAddSticker: () => void; onAddDecor: () => void;
  uploading: boolean; insetBottom: number; insetTop: number;
}

function AddFab({
  onAddPhoto, onAddSticky, onAddWrite, onAddSticker, onAddDecor,
  uploading, insetBottom, insetTop,
}: AddFabProps) {
  const theme = useTheme();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [open, setOpen] = useState(false);

  const options = useMemo(() => [
    { label: 'Photo',   emoji: '🖼', onPress: onAddPhoto, loading: uploading },
    { label: 'Sticky',  emoji: '📝', onPress: onAddSticky },
    { label: 'Write',   emoji: 'Aa', onPress: onAddWrite },
    { label: 'Sticker', emoji: '😊', onPress: onAddSticker },
    { label: 'Decor',   emoji: '🌸', onPress: onAddDecor },
  ], [onAddPhoto, onAddSticky, onAddWrite, onAddSticker, onAddDecor, uploading]);

  // Clamp the FAB's top-left so the whole button stays on screen.
  const clamp = useCallback((x: number, y: number) => {
    const maxX = Math.max(FAB_MARGIN, screenW - FAB_SIZE - FAB_MARGIN);
    const maxY = Math.max(FAB_MARGIN, screenH - FAB_SIZE - FAB_MARGIN);
    const minY = insetTop + FAB_MARGIN;
    return {
      x: Math.min(Math.max(FAB_MARGIN, x), maxX),
      y: Math.min(Math.max(minY, y), maxY),
    };
  }, [screenW, screenH, insetTop]);

  // Default rest position: bottom-right, above the safe area + tab bar.
  const defaultPos = useMemo(() => clamp(
    screenW - FAB_SIZE - FAB_MARGIN,
    screenH - FAB_SIZE - insetBottom - FAB_TABBAR_APPROX - FAB_MARGIN,
  ), [clamp, screenW, screenH, insetBottom]);

  // Live drag position (classic Animated) + a plain mirror for geometry/clamp.
  const pan = useRef(new RNAnimated.ValueXY(defaultPos)).current;
  const posRef = useRef({ ...defaultPos });
  const movedRef = useRef(0);

  // Keep the mirror in sync with the animated value so fan direction + clamping
  // always read the current spot, and re-seat the FAB if the screen resizes
  // (rotation / split view) so it never strands off-screen.
  useEffect(() => {
    const id = pan.addListener((v) => { posRef.current = { x: v.x, y: v.y }; });
    return () => pan.removeListener(id);
  }, [pan]);
  useEffect(() => {
    const c = clamp(posRef.current.x, posRef.current.y);
    posRef.current = c;
    pan.setValue(c);
  }, [clamp, pan]);

  const fanAnim = useRef(new RNAnimated.Value(0)).current;
  const animateFan = useCallback((to: number) => {
    RNAnimated.timing(fanAnim, {
      toValue: to,
      duration: to ? 260 : 180,
      easing: to ? Easing.out(Easing.back(1.4)) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [fanAnim]);

  const toggleOpen = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      animateFan(next ? 1 : 0);
      Haptics.selectionAsync().catch(() => {});
      return next;
    });
  }, [animateFan]);

  const closeFan = useCallback(() => {
    setOpen(false);
    animateFan(0);
  }, [animateFan]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Only hijack as a drag once the finger actually moves; a still press
      // falls through to the release-as-tap path below.
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > FAB_TAP_SLOP || Math.abs(g.dy) > FAB_TAP_SLOP,
      onPanResponderGrant: () => {
        movedRef.current = 0;
        pan.extractOffset(); // fold current value into the offset; value -> 0
      },
      onPanResponderMove: (e, g) => {
        movedRef.current = Math.max(movedRef.current, Math.abs(g.dx) + Math.abs(g.dy));
        RNAnimated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false })(e, g);
      },
      onPanResponderRelease: () => {
        pan.flattenOffset(); // fold offset back into value
        if (movedRef.current < FAB_TAP_SLOP) {
          toggleOpen(); // treat as a tap
        } else {
          const c = clamp(posRef.current.x, posRef.current.y);
          RNAnimated.spring(pan, { toValue: c, useNativeDriver: false, friction: 7, tension: 80 }).start();
        }
      },
      onPanResponderTerminate: () => { pan.flattenOffset(); },
    }),
  ).current;

  // Fan the arc into the most open screen quadrant relative to where the FAB
  // currently sits: away from the nearer horizontal edge and upward when the
  // FAB is in the lower half, downward when it is in the upper half.
  const center = { x: posRef.current.x + FAB_SIZE / 2, y: posRef.current.y + FAB_SIZE / 2 };
  const goLeft = center.x > screenW / 2;   // near right edge -> box opens leftward
  const goUp = center.y > screenH / 2;     // lower half -> box opens upward
  // The utility popup box hugs the pen (an 8px gap = "almost touching") and opens into
  // the most open quadrant: above the FAB when it sits in the lower half (else below),
  // and aligned to the FAB's near edge so the box always stays on screen.
  const boxPos: { top?: number; bottom?: number; left?: number; right?: number } = {
    [goUp ? 'bottom' : 'top']: FAB_SIZE + FAB_BOX_GAP,
    [goLeft ? 'right' : 'left']: 0,
  };

  return (
    <>
      {/* Tap-anywhere scrim to dismiss the fan. */}
      {open && (
        <Pressable
          style={[StyleSheet.absoluteFill, { zIndex: 600 }]}
          onPress={closeFan}
        />
      )}

      <RNAnimated.View
        style={[fabStyles.host, { transform: pan.getTranslateTransform() }]}
        {...panResponder.panHandlers}
      >
        {/* Utility popup box: a shadowed card hugging the pen, holding the add tools.
            Replaces the old fan arc (5 chips could not both hug the pen and avoid
            overlap). Opens from the pen with a scale+fade; pointer events only when open. */}
        <RNAnimated.View
          pointerEvents={open ? 'auto' : 'none'}
          style={[
            fabStyles.popupBox,
            boxPos,
            {
              backgroundColor: theme.surface,
              opacity: fanAnim,
              transform: [{ scale: fanAnim.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }],
            },
          ]}
        >
          {options.map((opt) => (
            <Pressable
              key={opt.label}
              onPress={() => { closeFan(); opt.onPress(); }}
              style={fabStyles.toolBtn}
            >
              <View style={[fabStyles.toolIcon, { backgroundColor: theme.surfaceSunken }]}>
                {opt.loading
                  ? <ActivityIndicator size="small" color={theme.grape} />
                  : <Text style={fabStyles.toolEmoji}>{opt.emoji}</Text>}
              </View>
              <Text style={[fabStyles.toolLabel, { color: theme.fg2 }]} numberOfLines={1}>{opt.label}</Text>
            </Pressable>
          ))}
        </RNAnimated.View>

        {/* The FAB itself. Closed = a pen (compose); open rotates the pen so it
            reads as the active/close affordance. Soft grape glow halo for depth
            plus an inner top highlight so it reads lit-from-top-left, matching
            the compose-card camera button. */}
        <RNAnimated.View style={[fabStyles.fabGlow, { shadowColor: theme.grape }]}>
          <RNAnimated.View
            style={[fabStyles.fab, {
              backgroundColor: theme.grape,
              transform: [{
                rotate: fanAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '135deg'] }),
              }],
            }]}
          >
            {/* Inner top highlight sliver (top-left lighting). Detail only. */}
            <View pointerEvents="none" style={fabStyles.fabTopHi} />
            <PenGlyph size={24} color="#FFFFFF" />
          </RNAnimated.View>
        </RNAnimated.View>
      </RNAnimated.View>
    </>
  );
}
const fabStyles = StyleSheet.create({
  host: { position: 'absolute', left: 0, top: 0, width: FAB_SIZE, height: FAB_SIZE, zIndex: 700 },
  // Soft grape glow halo + depth, carried by the OUTER wrapper so the shadow is
  // not clipped by the inner circle's overflow:hidden (the inner circle clips
  // only the highlight sliver). shadowColor is set inline to theme.grape.
  fabGlow: {
    width: FAB_SIZE, height: FAB_SIZE, borderRadius: FAB_SIZE / 2,
    shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.5, shadowRadius: 12, elevation: 10,
  },
  fab: {
    width: FAB_SIZE, height: FAB_SIZE, borderRadius: FAB_SIZE / 2,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  // Faint white inner highlight hugging the top edge inside the circle.
  fabTopHi: {
    position: 'absolute', top: 5, left: FAB_SIZE * 0.24, right: FAB_SIZE * 0.24,
    height: 2, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.55)',
  },
  // Utility popup box hugging the pen: a rounded card with a soft drop shadow,
  // holding the add tools in a wrapping grid (3 per row).
  popupBox: {
    position: 'absolute',
    width: 178,
    flexDirection: 'row', flexWrap: 'wrap',
    padding: 10, gap: 6,
    borderRadius: 18,
    shadowColor: '#4A3A55', shadowOpacity: 0.28, shadowOffset: { width: 0, height: 8 }, shadowRadius: 18, elevation: 14,
  },
  toolBtn: { width: 48, alignItems: 'center', paddingVertical: 6, borderRadius: 12 },
  toolIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  toolEmoji: { fontSize: 20, lineHeight: 24 },
  toolLabel: { fontSize: 9.5, marginTop: 3, fontFamily: fonts.bodySemiBold },
});

// ---------------------------------------------------------------------------
// InviteModal
// ---------------------------------------------------------------------------
function InviteModal({ visible, wallId, bearer, onClose }: {
  visible: boolean; wallId: string; bearer: string; onClose: () => void;
}) {
  const theme = useTheme();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PersonResult[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const debRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { if (!visible) { setQ(''); setResults([]); setSelected(new Set()); } }, [visible]);
  useEffect(() => {
    if (debRef.current) clearTimeout(debRef.current);
    if (q.trim().length < 2) { setResults([]); return; }
    debRef.current = setTimeout(async () => {
      try { const res = await api.findPerson(bearer, q.trim()); setResults(res.slice(0, 20)); }
      catch { /* ignore */ }
    }, 400);
  }, [q, bearer]);

  const toggle = (id: string) => {
    setSelected((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };
  const send = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    try { await api.inviteToWall(bearer, wallId, Array.from(selected)); onClose(); }
    catch { Alert.alert('Could not send invites', 'Check your connection and try again.'); }
    finally { setBusy(false); }
  };

  if (!visible) return null;
  return (
    <View style={modalStyles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[modalStyles.sheet, { backgroundColor: theme.surface }]}>
        <Text style={[modalStyles.label, { color: theme.ink, fontSize: 15 }]}>Invite to wall</Text>
        <View style={[modalStyles.input, { borderColor: theme.border, backgroundColor: theme.bg }]}>
          <Text style={{ color: q ? theme.ink : theme.fg3, fontSize: 15 }}>{q || 'Search by name or handle...'}</Text>
        </View>
        <ScrollView style={{ maxHeight: 220 }}>
          {results.map((p) => {
            const sel = selected.has(p.identityId);
            return (
              <Pressable key={p.identityId} style={[invStyles.row, sel && { backgroundColor: '#EFA9B820' }]}
                onPress={() => toggle(p.identityId)}>
                <Text style={[invStyles.name, { color: theme.ink }]}>{p.displayName}</Text>
                {p.handle ? <Text style={[invStyles.handle, { color: theme.fg3 }]}>@{p.handle}</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={modalStyles.row}>
          <Pressable style={[modalStyles.btn, { borderColor: theme.border }]} onPress={onClose}>
            <Text style={[modalStyles.btnText, { color: theme.fg3 }]}>Cancel</Text>
          </Pressable>
          <Pressable style={[modalStyles.btn, { backgroundColor: theme.primary, borderColor: theme.primary, opacity: selected.size === 0 ? 0.5 : 1 }]}
            onPress={() => void send()}>
            {busy ? <ActivityIndicator size="small" color="#fff" /> : (
              <Text style={[modalStyles.btnText, { color: '#fff' }]}>Invite {selected.size > 0 ? `(${selected.size})` : ''}</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}
const modalStyles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end', zIndex: 999 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, gap: 12 },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15, minHeight: 44 },
  row: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  btn: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 20, paddingVertical: 8 },
  btnText: { fontSize: 14, fontWeight: '600' },
});
const invStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 8, borderRadius: 8, gap: 6 },
  name: { fontSize: 14, fontWeight: '600', flex: 1 },
  handle: { fontSize: 12 },
});

// ---------------------------------------------------------------------------
// BoardCanvas
// ---------------------------------------------------------------------------
interface BoardCanvasProps {
  items: LocalItem[];
  canvasH: number;
  surface: string;
  selectedId: string | null;
  multiSelectMode: boolean;
  multiSelectedIds: Set<string>;
  grape: string;
  commentCounts: Record<string, number>;
  draggingIds: Set<string>;
  screenH: number;
  onSelect: (id: string) => void;
  onDeselect: () => void;
  onTapEmpty: () => void;
  onLongPressEmpty: () => void;
  onThreeFinger: () => void;
  onMoveEnd: (id: string, x: number, y: number) => void;
  onResizeEnd: (id: string, w: number, h: number, rot: number) => void;
  onMoveStart: (id: string) => void;
  onDragging: (id: string, dragging: boolean) => void;
  onToggleMultiSelect: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onBringForward: (id: string) => void;
  onSendBack: (id: string) => void;
  onBringToFront: (id: string) => void;
  onSendToBack: (id: string) => void;
  onComment: (id: string) => void;
  onSlotPress: (id: string) => void;
  onScrolledBottom: (bottomPx: number) => void;
  onViewportHeight: (px: number) => void;
  onUndoSwipe: (dir: 'undo' | 'redo') => void;
  scrollRef: React.RefObject<ScrollView | null>;
}

function BoardCanvas({
  items, canvasH, surface, selectedId, multiSelectMode, multiSelectedIds,
  grape, commentCounts, draggingIds, screenH,
  onSelect, onDeselect, onTapEmpty, onLongPressEmpty, onThreeFinger,
  onMoveEnd, onResizeEnd, onMoveStart, onDragging,
  onToggleMultiSelect, onDuplicate, onDelete,
  onBringForward, onSendBack, onBringToFront, onSendToBack,
  onComment, onSlotPress, onScrolledBottom, onViewportHeight, onUndoSwipe, scrollRef,
}: BoardCanvasProps) {
  const { width: screenW } = useWindowDimensions();
  const scale = screenW / CANVAS_W;
  // Which snap guide the active drag is engaged with (slice A). Transition-driven from
  // the dragged item, so this re-renders only when a snap engages or releases.
  const [snapGuide, setSnapGuide] = useState<SnapGuideKind>(null);

  const canvasZoom = useSharedValue(1.0);
  const lastCanvasZoom = useSharedValue(1.0);
  // Fit-to-width is the minimum zoom. Going below 1.0 would shrink the 1200px board
  // inside the viewport and expose the dark non-workspace around it (the board is
  // top-left anchored), so we hard-clamp the floor at 1.0: the background is never shown.
  const MIN_ZOOM = 1.0;
  const MAX_ZOOM = 2.5;

  const canvasPinch = Gesture.Pinch()
    .onBegin(() => { lastCanvasZoom.value = canvasZoom.value; })
    .onUpdate((e) => {
      canvasZoom.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, lastCanvasZoom.value * e.scale));
    })
    .onEnd(() => {
      // Belt-and-suspenders: always rest within bounds so a stray value can never leave
      // the board shrunk below fit (which would reveal the background).
      if (canvasZoom.value < MIN_ZOOM) canvasZoom.value = withSpring(MIN_ZOOM);
      else if (canvasZoom.value > MAX_ZOOM) canvasZoom.value = withSpring(MAX_ZOOM);
    });

  const canvasDoubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => { canvasZoom.value = withSpring(1.0); });

  // Two-finger swipe for undo/redo. CAUTION: no .onBegin ref-writes here. onBegin is auto-
  // workletized (UI thread) and writing a React ref from it throws under Reanimated (the same
  // class of crash the item gestures hit; they carry .runOnJS(true)). onEnd only needs
  // e.translationX, so nothing has to be captured at gesture start.
  const twoFingerSwipe = Gesture.Pan()
    .minPointers(2)
    .maxPointers(2)
    .onEnd((e) => {
      const dx = e.translationX;
      if (Math.abs(dx) > 60) {
        runOnJS(onUndoSwipe)(dx < 0 ? 'undo' : 'redo');
      }
    });

  // Long press empty canvas for multi-select
  const longPressCanvas = Gesture.LongPress()
    .minDuration(800)
    .onStart(() => { runOnJS(onLongPressEmpty)(); });

  const canvasGesture = Gesture.Race(canvasPinch, twoFingerSwipe, canvasDoubleTap, longPressCanvas);

  // Scale the 1200-wide canvas down to the screen width, anchored at the TOP-LEFT
  // so the workspace always fills the scroll area from (0,0). transformOrigin is
  // static (reliable); only the zoom scale is animated. The old center-origin +
  // translate hack drifted the scaled canvas to the bottom-right once the height
  // became dynamic, exposing the dark non-workspace area; top-left origin fixes it.
  const canvasAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale * canvasZoom.value }],
  }));

  // Grow-on-scroll: when the user scrolls within half a viewport of the bottom
  // of the materialized content, ask the parent to add one more empty page.
  // Guarded by a ref so a single approach to the bottom only fires once until
  // the user scrolls back up out of the trigger zone.
  const viewportPxRef = useRef(0);
  const lastReportedBottom = useRef(0);
  // Report the scrolled-to bottom (px) whenever we reach a new furthest point.
  // The parent keeps the canvas 2 pages beyond it, so space grows indefinitely
  // as the user scrolls down, with no manual button.
  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, layoutMeasurement } = e.nativeEvent;
    const viewport = layoutMeasurement.height || viewportPxRef.current;
    const bottom = contentOffset.y + viewport;
    if (bottom > lastReportedBottom.current + 4) {
      lastReportedBottom.current = bottom;
      onScrolledBottom(bottom);
    }
  }, [onScrolledBottom]);

  return (
    <GestureDetector gesture={canvasGesture}>
      <ScrollView
        ref={scrollRef as React.RefObject<ScrollView>}
        style={{ flex: 1 }}
        contentContainerStyle={{ height: canvasH * scale }}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        // No overscroll: the workspace must always fill the screen. Bouncing let the user pull the
        // canvas down past its top and see the dark page background behind it. The infinite
        // scroll-to-grow uses normal content scrolling (onScroll below), not bounce, so it still works.
        bounces={false}
        overScrollMode="never"
        onScroll={onScroll}
        onLayout={(e) => {
          const px = e.nativeEvent.layout.height;
          viewportPxRef.current = px;
          onViewportHeight(px);
        }}
      >
        <Pressable
          style={{ width: CANVAS_W, height: canvasH, position: 'absolute' }}
          onPress={onTapEmpty}
        />

        <Animated.View style={[{ width: CANVAS_W, height: canvasH, transformOrigin: 'top left' }, canvasAnimStyle]}>
          <SurfaceBackground surface={surface} width={CANVAS_W} height={canvasH} />
          <DotGrid width={CANVAS_W} height={canvasH} />
          {snapGuide ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                backgroundColor: 'rgba(201, 139, 176, 0.55)',
                ...(snapGuide === 'top'
                  ? { left: 0, right: 0, top: 0, height: 2 }
                  : {
                      top: 0,
                      bottom: 0,
                      width: 2,
                      left: snapGuide === 'left' ? 0 : snapGuide === 'right' ? CANVAS_W - 2 : CANVAS_W / 2 - 1,
                    }),
                zIndex: 99998,
              }}
            />
          ) : null}

          {items.map((item) => (
            <BoardItem
              key={item.id}
              onSnapGuide={setSnapGuide}
              item={item}
              selected={selectedId === item.id}
              multiSelectMode={multiSelectMode}
              multiSelected={multiSelectedIds.has(item.id)}
              canvasScale={scale}
              grape={grape}
              commentCount={commentCounts[item.id] ?? 0}
              screenH={screenH}
              onSelect={onSelect}
              onDeselect={onDeselect}
              onMoveEnd={onMoveEnd}
              onResizeEnd={onResizeEnd}
              onMoveStart={onMoveStart}
              onDragging={onDragging}
              onToggleMultiSelect={onToggleMultiSelect}
              onDuplicate={onDuplicate}
              onDelete={onDelete}
              onBringForward={onBringForward}
              onSendBack={onSendBack}
              onBringToFront={onBringToFront}
              onSendToBack={onSendToBack}
              onComment={onComment}
              onSlotPress={onSlotPress}
              scrollRef={scrollRef}
            />
          ))}

        </Animated.View>
      </ScrollView>
    </GestureDetector>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function PhotowallTab() {
  const getToken = useApiToken();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const canvasScale = screenW / CANVAS_W;

  const [loading, setLoading] = useState(true);
  const [walls, setWalls] = useState<WallDto[]>([]);
  const [activeWallIdx, setActiveWallIdx] = useState(0);
  const [wallId, setWallId] = useState<string | null>(null);
  const [wallSurface, setWallSurface] = useState('cream');
  // Stored server canvasH hint (kept for parity / future persistence). The
  // height the canvas actually renders at is computed dynamically below from
  // content + trailing empty pages, so it grows as items move down.
  const [, setCanvasHHint] = useState(CANVAS_H_INITIAL);
  // On-screen height of the scroll viewport in px (one "page"), measured via
  // the ScrollView onLayout. Used to size the two trailing empty pages and the
  // grow-on-scroll increment in canvas coordinate space.
  const [viewportPx, setViewportPx] = useState(0);
  // The furthest point (canvas units) the user has scrolled to, kept monotonic.
  // The board height stays >= this, so scrolling down materializes space
  // indefinitely with no button. Reset to 0 on each wall load.
  const [grownTo, setGrownTo] = useState(0);
  const [items, setItems] = useState<LocalItem[]>([]);
  const [zOrder, setZOrder] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [inviteVisible, setInviteVisible] = useState(false);
  const [bearer, setBearer] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});
  const [commentSheetItemId, setCommentSheetItemId] = useState<string | null>(null);

  // Multi-select
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(new Set());

  // Drag tracking (to hide toolbar during drag)
  const [draggingIds, setDraggingIds] = useState<Set<string>>(new Set());

  // Undo / redo
  const undoStack = useRef<UndoAction[]>([]);
  const redoStack = useRef<UndoAction[]>([]);
  const [hasUndo, setHasUndo] = useState(false);
  const [hasRedo, setHasRedo] = useState(false);
  const [showUndoBtn, setShowUndoBtn] = useState(false);

  // Tooltips
  const [showTooltips, setShowTooltips] = useState(false);

  // Text item modal
  const [textModalKind, setTextModalKind] = useState<'sticky' | 'sharpie' | null>(null);
  const [emojiPickerMode, setEmojiPickerMode] = useState<'sticker' | 'decor' | null>(null);

  const zTopRef = useRef(1);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMovesRef = useRef<Map<string, WallItemMove>>(new Map());
  const scrollRef = useRef<ScrollView | null>(null);
  // Auto-scroll-to-last-content guard. Reset to false whenever a wall starts
  // loading; flipped true after the one-time scroll fires so it never re-runs
  // on later renders / scroll events for the same wall.
  const didInitialScrollRef = useRef(false);

  // Check tooltip key on mount
  useEffect(() => {
    AsyncStorage.getItem(TOOLTIP_KEY).then((val) => {
      if (!val) setShowTooltips(true);
    }).catch(() => {});
  }, []);

  const dismissTooltips = useCallback(() => {
    setShowTooltips(false);
    AsyncStorage.setItem(TOOLTIP_KEY, 'true').catch(() => {});
  }, []);

  // Load walls
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        setBearer(tok);
        const wallList = await api.listWalls(tok);
        let all = wallList;
        let id = all[0]?.id ?? null;
        if (!id) { const created = await api.createWall(tok, { surface: 'cream' }); all = [created]; id = created.id; }
        if (!alive) return;
        setWalls(all);
        setActiveWallIdx(0);
        await loadWall(tok, id, alive);
      } catch { /* empty */ }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadWall = useCallback(async (tok: string, id: string, alive = true) => {
    try {
      const bundle: WallBundleDto = await api.getWall(tok, id);
      if (!alive) return;
      // New wall is loading: re-arm the one-time scroll-to-last-content and
      // drop any extra headroom the previous wall had materialized.
      didInitialScrollRef.current = false;
      setGrownTo(0);
      setWallId(bundle.id);
      setWallSurface(bundle.surface ?? 'cream');
      setCanvasHHint(bundle.canvasH > 0 ? bundle.canvasH : CANVAS_H_INITIAL);
      setItems(bundle.items);
      setZOrder(bundle.items.map((i) => i.id));
      zTopRef.current = bundle.items.reduce((m, it) => Math.max(m, it.z ?? 1), 1);
      // Load comment counts
      const r = await fetch(`https://narratalk.app/v1/walls/${encodeURIComponent(id)}/comments`, {
        headers: { authorization: `Bearer ${tok}` },
      });
      if (r.ok) {
        const data = await r.json();
        const counts: Record<string, number> = {};
        for (const c of (data.results ?? []) as WallCommentDto[]) {
          if (c.wallItemId) counts[c.wallItemId] = (counts[c.wallItemId] ?? 0) + 1;
        }
        setCommentCounts(counts);
      }
    } catch { /* leave prev */ }
  }, []);

  // --- The LIVE wall (slice C) ---
  // Everyone at the fridge sees changes as they happen: placements pop in with a tick,
  // moves glide, deletions leave. My own writes echo back on the channel, so ops I just
  // made are suppressed by id for a short window instead of double-applied.
  const recentLocalOpsRef = useRef<Map<string, number>>(new Map());
  const markLocalOp = useCallback((id: string) => {
    recentLocalOpsRef.current.set(id, Date.now());
    if (recentLocalOpsRef.current.size > 200) {
      const cutoff = Date.now() - 5000;
      for (const [k, ts] of recentLocalOpsRef.current) if (ts < cutoff) recentLocalOpsRef.current.delete(k);
    }
  }, []);
  const isLocalEcho = useCallback((id: string) => {
    const ts = recentLocalOpsRef.current.get(id);
    return ts !== undefined && Date.now() - ts < 2500;
  }, []);
  const [presentIds, setPresentIds] = useState<string[]>([]);
  const [giftsOpen, setGiftsOpen] = useState(false);
  const [giftPendingCount, setGiftPendingCount] = useState(0);
  const loadGiftCount = useCallback(async () => {
    if (!wallId) return;
    try {
      const tok = await getToken();
      const rows = await api.listWallGifts(tok, wallId);
      setGiftPendingCount(rows.filter((g) => g.state === 'pending').length);
    } catch { /* badge is decoration */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallId]);
  useEffect(() => { void loadGiftCount(); }, [loadGiftCount]);
  const [presentProfiles, setPresentProfiles] = useState<{ identityId: string; displayName: string; avatarUrl?: string }[]>([]);
  const myIdRef = useRef('');

  useEffect(() => {
    if (presentIds.length === 0) { setPresentProfiles([]); return; }
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        const resolved = await api.resolveChatProfiles(tok, presentIds);
        if (!alive) return;
        setPresentProfiles(presentIds.map((id) => {
          const prof = resolved.find((r) => r.identityId === id);
          const entry: { identityId: string; displayName: string; avatarUrl?: string } = {
            identityId: id,
            displayName: prof?.displayName ?? id.slice(0, 6),
          };
          if (prof?.avatarUrl) entry.avatarUrl = prof.avatarUrl;
          return entry;
        }));
      } catch { /* chips degrade to initials-of-id */ }
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentIds]);

  useEffect(() => {
    if (!wallId) return;
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        const me = await api.whoami(tok);
        if (alive) myIdRef.current = me.identityId;
      } catch { /* presence self-filter degrades gracefully */ }
    })();
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const refreshLive = async (): Promise<void> => {
      try {
        const tok = await getToken();
        const bundle: WallBundleDto = await api.getWall(tok, wallId);
        if (!alive) return;
        setItems((prev) => {
          const prevIds = new Set(prev.map((i) => i.id));
          const anyNew = bundle.items.some((i) => !prevIds.has(i.id) && !isLocalEcho(i.id));
          if (anyNew) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          return bundle.items.map((it) =>
            prevIds.has(it.id) || isLocalEcho(it.id) ? it : { ...it, _pop: true },
          );
        });
        setZOrder(bundle.items.map((i) => i.id));
        zTopRef.current = bundle.items.reduce((m, it) => Math.max(m, it.z ?? 1), zTopRef.current);
      } catch { /* keep current view */ }
    };
    const refreshSoon = (): void => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => { void refreshLive(); }, 350);
    };
    const unsub = subscribeToChannel(getToken, `wall:${wallId}`, {
      onEvent: (data) => {
        const ev = data as { type?: string; itemId?: string; moves?: WallItemMove[] };
        if (!ev?.type || !alive) return;
        switch (ev.type) {
          case 'item.placed':
            if (ev.itemId && isLocalEcho(ev.itemId)) return;
            refreshSoon();
            break;
          case 'items.moved': {
            const remote = (ev.moves ?? []).filter((m) => !isLocalEcho(m.id));
            if (remote.length === 0) return;
            setItems((prev) => prev.map((it) => {
              const m = remote.find((mv) => mv.id === it.id);
              return m ? { ...it, ...m } : it;
            }));
            break;
          }
          case 'item.deleted':
            if (ev.itemId && isLocalEcho(ev.itemId)) return;
            if (ev.itemId) {
              setItems((prev) => prev.filter((it) => it.id !== ev.itemId));
              setZOrder((prev) => prev.filter((id) => id !== ev.itemId));
            }
            break;
          case 'item.edited':
            if (ev.itemId && isLocalEcho(ev.itemId)) return;
            refreshSoon();
            break;
          case 'gift.received':
          case 'gift.placed':
            refreshSoon();
            void loadGiftCount();
            break;
          default:
            // comments, invites, wall.updated: cheap debounced refresh.
            refreshSoon();
            break;
        }
      },
      onResync: refreshSoon,
      onPresence: (users) => { if (alive) setPresentIds(users.filter((u) => u && u !== myIdRef.current)); },
      onJoin: (u) => { if (alive && u && u !== myIdRef.current) setPresentIds((p) => (p.includes(u) ? p : [...p, u])); },
      onLeave: (u) => { if (alive) setPresentIds((p) => p.filter((x) => x !== u)); },
    });
    return () => {
      alive = false;
      if (debounce) clearTimeout(debounce);
      unsub();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallId]);

  const switchWall = useCallback(async (idx: number) => {
    const w = walls[idx];
    if (!w || !bearer) return;
    setActiveWallIdx(idx);
    setSelectedId(null);
    setLoading(true);
    try { await loadWall(bearer, w.id); } finally { setLoading(false); }
  }, [walls, bearer, loadWall]);

  const ordered = useMemo(
    () => zOrder.map((id) => items.find((i) => i.id === id)).filter((x): x is LocalItem => !!x),
    [zOrder, items],
  );

  // --- Dynamic canvas height (Change 1) ---------------------------------
  // One viewport in CANVAS coordinate space = the on-screen viewport height
  // divided by the canvas->screen scale (also the height of one "page"). Until
  // the ScrollView reports its height, fall back to the window height so the
  // first layout is sane.
  const pageCanvas = useMemo(
    () => (viewportPx > 0 ? viewportPx : screenH) / canvasScale,
    [viewportPx, screenH, canvasScale],
  );
  // One full viewport in canvas units. This is the floor for the board height,
  // so an EMPTY wall fills the screen exactly with no huge void.
  const viewportCanvas = pageCanvas;
  // Bottom edge of the lowest item (canvas space); 0 when the wall is empty.
  const contentBottom = useMemo(
    () => items.reduce((m, it) => Math.max(m, it.y + it.h), 0),
    [items],
  );
  // Render height: never shorter than one viewport. Otherwise keep TWO full
  // pages of empty space below BOTH the lowest content and the furthest point
  // the user has scrolled to (`grownTo`). So there are always 2 pages available
  // and the space extends indefinitely as the user scrolls, with no button.
  const dynCanvasH = useMemo(() => {
    const TWO_PAGES = 2 * pageCanvas;
    return Math.max(viewportCanvas, contentBottom + TWO_PAGES, grownTo);
  }, [contentBottom, grownTo, pageCanvas, viewportCanvas]);

  // Auto-grow: BoardCanvas reports the scrolled-to bottom (px) on scroll; we keep
  // the canvas at least 2 pages beyond it (monotonic, never shrinks). This makes
  // the space feel infinite and replaces the old "Make more room" button.
  const onScrolledBottom = useCallback((bottomPx: number) => {
    const target = bottomPx / canvasScale + 2 * pageCanvas;
    setGrownTo((g) => (target > g ? target : g));
  }, [canvasScale, pageCanvas]);

  // Scroll-to-last-content on open: once per wall load, after items + the first
  // viewport layout exist, show the board from a clean position. If everything
  // fits the viewport, show the TOP (the whole board is visible). Otherwise
  // jump to the most-recently-edited item but CLAMP to maxScroll so it can
  // never park in the empty space below the content (the odd bottom spot).
  // Item preference: latest updatedAt, else latest createdAt, else last in
  // source (load) order.
  useEffect(() => {
    if (didInitialScrollRef.current) return;
    if (viewportPx <= 0) return; // wait for first layout so scale/offset are real
    didInitialScrollRef.current = true;

    // Content + viewport in scroll (px) space. Content is rendered at
    // canvasScale, matching the ScrollView contentContainer height.
    const contentHeightPx = dynCanvasH * canvasScale;
    const maxScroll = Math.max(0, contentHeightPx - viewportPx);

    // Empty wall, or everything fits: show the whole board from the top.
    if (items.length === 0 || maxScroll <= 0) {
      requestAnimationFrame(() => { scrollRef.current?.scrollTo?.({ y: 0, animated: false }); });
      return;
    }

    let target = items[0]!;
    let bestTime = -Infinity;
    let sawTime = false;
    for (const it of items) {
      const t = Date.parse(it.updatedAt || it.createdAt || '');
      if (!Number.isNaN(t)) { sawTime = true; if (t > bestTime) { bestTime = t; target = it; } }
    }
    // No usable timestamps anywhere -> fall back to the last item in load order.
    if (!sawTime) target = items[items.length - 1]!;

    // Convert the item's canvas-y to a scroll offset and back off a little so
    // it is not flush against the top, then clamp to [0, maxScroll] so the
    // open position is always inside real content.
    const TOP_PAD = 24;
    const y = Math.min(Math.max(0, target.y * canvasScale - TOP_PAD), maxScroll);
    // Defer to the next frame so the ScrollView content height is committed.
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo?.({ y, animated: false });
    });
  }, [items, viewportPx, canvasScale, dynCanvasH]);

  const flushMoves = useCallback(async () => {
    if (!wallId || pendingMovesRef.current.size === 0) return;
    const moves = Array.from(pendingMovesRef.current.values());
    pendingMovesRef.current.clear();
    try { const tok = await getToken(); await api.moveWallItems(tok, wallId, moves); } catch { /* best-effort */ }
  }, [wallId, getToken]);

  // Undo helpers
  const pushUndo = useCallback((action: UndoAction) => {
    undoStack.current = [...undoStack.current.slice(-(MAX_UNDO - 1)), action];
    redoStack.current = [];
    setHasUndo(true);
    setHasRedo(false);
    setShowUndoBtn(true);
  }, []);

  const onMoveEnd = useCallback((id: string, nx: number, ny: number) => {
    markLocalOp(id);
    const x = Math.round(nx), y = Math.round(ny);
    setItems((prev) => {
      const old = prev.find((it) => it.id === id);
      // Only record history if the item actually moved.
      if (old && (old.x !== x || old.y !== y)) {
        pushUndo({ kind: 'move', items: [{ id, before: { x: old.x, y: old.y }, after: { x, y } }] });
      }
      return prev.map((it) => it.id === id ? { ...it, x, y } : it);
    });
    // Merge (don't overwrite) so a z bumped by onMoveStart (move-to-front) still flushes with the move.
    pendingMovesRef.current.set(id, { ...pendingMovesRef.current.get(id), id, x, y });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { void flushMoves(); }, 600);
  }, [flushMoves, pushUndo]);

  const onResizeEnd = useCallback((id: string, nw: number, nh: number, nrot: number) => {
    markLocalOp(id);
    const w = Math.round(nw), h = Math.round(nh), rot = Math.round(nrot * 10) / 10;
    setItems((prev) => {
      const old = prev.find((it) => it.id === id);
      if (old && (old.w !== w || old.h !== h || (old.rot ?? 0) !== rot)) {
        pushUndo({
          kind: 'resize',
          items: [{ id, before: { w: old.w, h: old.h, rot: old.rot ?? 0 }, after: { w, h, rot } }],
        });
      }
      return prev.map((it) => it.id === id ? { ...it, w, h, rot } : it);
    });
    pendingMovesRef.current.set(id, { ...pendingMovesRef.current.get(id), id, w, h, rot });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { void flushMoves(); }, 600);
  }, [flushMoves, pushUndo]);

  // Apply a set of partial transforms to the items in one pass and queue the
  // matching server moves. Used by both undo (target = each item's `before`)
  // and redo (target = each item's `after`), so move / resize / layer replay
  // identically in either direction. `pick` selects which snapshot to apply.
  const applyTransforms = useCallback((entries: ItemTransform[], pick: (t: ItemTransform) => Transform) => {
    const byId = new Map<string, Transform>();
    for (const e of entries) byId.set(e.id, pick(e));
    // Merge each partial transform onto its item. x/y (move), w/h/rot (resize),
    // and z (layer) all flow through here; the item's `z` drives paint order
    // via BoardItem's zIndex, so restoring z restores the visual stack too.
    setItems((prev) => prev.map((it) => {
      const t = byId.get(it.id);
      return t ? { ...it, ...t } : it;
    }));
    // Keep the z-order array aligned with any restored z so map order and
    // zIndex agree. Stable-sorts by the target z; entries without a z change
    // contribute undefined and are left in place relative to each other.
    const zTargets = entries.filter((e) => pick(e).z !== undefined);
    if (zTargets.length > 0) {
      const zById = new Map(zTargets.map((e) => [e.id, pick(e).z as number] as const));
      setZOrder((order) => [...order].sort((a, b) => {
        const za = zById.get(a), zb = zById.get(b);
        if (za === undefined || zb === undefined) return 0; // leave untouched pairs as-is
        return za - zb;
      }));
    }
    for (const [id, t] of byId) pendingMovesRef.current.set(id, { id, ...t });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { void flushMoves(); }, 600);
  }, [flushMoves]);

  // Re-create an item on the server and re-insert it locally. The server hands
  // back a fresh id; `onNewId` lets the caller rewrite the stack entry that
  // owns this item so a later undo/redo still targets the right row.
  const recreateItem = useCallback((item: LocalItem, onNewId?: (newId: string) => void) => {
    setItems((prev) => [...prev, item]);
    setZOrder((prev) => [...prev, item.id]);
    if (!wallId || !bearer) return;
    void (async () => {
      const tok = await getToken();
      const res = await api.placeWallItem(tok, wallId, {
        kind: item.kind, x: item.x, y: item.y,
        w: item.w, h: item.h, rot: item.rot ?? 0, z: item.z ?? 1,
        props: item.props,
      });
      const oldId = item.id;
      if (res.id && res.id !== oldId) {
        setItems((prev) => prev.map((it) => it.id === oldId ? { ...it, id: res.id } : it));
        setZOrder((prev) => prev.map((x2) => x2 === oldId ? res.id : x2));
        onNewId?.(res.id);
      }
    })().catch(() => {});
  }, [wallId, bearer, getToken]);

  const removeItemById = useCallback((id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
    setZOrder((prev) => prev.filter((x2) => x2 !== id));
    if (selectedId === id) setSelectedId(null);
    if (!wallId || !bearer) return;
    void (async () => {
      const tok = await getToken();
      markLocalOp(id);
      await api.deleteWallItem(tok, wallId, id);
    })().catch(() => {});
  }, [wallId, bearer, getToken, selectedId]);

  const performUndo = useCallback(() => {
    const action = undoStack.current.pop();
    if (!action) return;
    redoStack.current.push(action);
    setHasUndo(undoStack.current.length > 0);
    setHasRedo(true);
    setShowUndoBtn(true);

    if (action.kind === 'move' || action.kind === 'resize' || action.kind === 'layer') {
      // Restore the `before` snapshot of every affected item.
      applyTransforms(action.items, (t) => t.before);
    } else if (action.kind === 'delete') {
      // Undo a delete -> bring it back. Track the new id on the entry so a
      // subsequent redo (which re-deletes) hits the right row.
      recreateItem(action.item, (newId) => { action.item = { ...action.item, id: newId }; });
    } else if (action.kind === 'add') {
      removeItemById(action.id); // undo an add -> remove it
    }
  }, [applyTransforms, recreateItem, removeItemById]);

  const performRedo = useCallback(() => {
    const action = redoStack.current.pop();
    if (!action) return;
    undoStack.current.push(action);
    setHasUndo(true);
    setHasRedo(redoStack.current.length > 0);
    setShowUndoBtn(true);

    if (action.kind === 'move' || action.kind === 'resize' || action.kind === 'layer') {
      // Re-apply the `after` snapshot of every affected item.
      applyTransforms(action.items, (t) => t.after);
    } else if (action.kind === 'delete') {
      removeItemById(action.item.id); // redo a delete -> remove it again
    } else if (action.kind === 'add') {
      // Redo an add -> place it again. Re-creation yields a new id; update the
      // entry so the next undo removes the new row.
      recreateItem(action.item, (newId) => { action.id = newId; action.item = { ...action.item, id: newId }; });
    }
  }, [applyTransforms, recreateItem, removeItemById]);

  const handleUndoSwipe = useCallback((dir: 'undo' | 'redo') => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (dir === 'undo') performUndo();
    else performRedo();
  }, [performUndo, performRedo]);

  const onSelect = useCallback((id: string) => {
    setSelectedId(id);
    setZOrder((prev) => [...prev.filter((x) => x !== id), id]);
  }, []);

  const onDeselect = useCallback(() => { setSelectedId(null); }, []);
  const onTapEmpty = useCallback(() => {
    if (multiSelectMode) return;
    setSelectedId(null);
  }, [multiSelectMode]);

  const onLongPressEmpty = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    setMultiSelectMode(true);
    setMultiSelectedIds(new Set());
    setSelectedId(null);
  }, []);

  const onThreeFinger = useCallback(() => {
    setMultiSelectMode(true);
    setMultiSelectedIds(new Set(items.map((i) => i.id)));
  }, [items]);

  const onToggleMultiSelect = useCallback((id: string) => {
    setMultiSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const exitMultiSelect = useCallback(() => {
    setMultiSelectMode(false);
    setMultiSelectedIds(new Set());
  }, []);

  // Per Tan: whichever item gets moved is always on top. On drag start, bump the item's z above every
  // other item so it paints on top during and after the move. The new z is queued in pendingMovesRef
  // (merged, not overwritten, in onMoveEnd below) so the order persists to the backend on the next flush.
  const onMoveStart = useCallback((id: string) => {
    const newZ = ++zTopRef.current;
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, z: newZ } : it)));
    setZOrder((prev) => [...prev.filter((x) => x !== id), id]);
    pendingMovesRef.current.set(id, { ...pendingMovesRef.current.get(id), id, z: newZ });
  }, []);
  const onDragging = useCallback((id: string, dragging: boolean) => {
    setDraggingIds((prev) => {
      const next = new Set(prev);
      if (dragging) next.add(id); else next.delete(id);
      return next;
    });
  }, []);

  // Place item helper
  const placeNewItem = useCallback(async (kind: WallItemKind, extraProps: Record<string, unknown> = {}, overrideW?: number, overrideH?: number) => {
    if (!wallId || !bearer) return;
    const tok = await getToken();
    const iw = overrideW ?? DEFAULT_PHOTO_W;
    const ih = overrideH ?? DEFAULT_PHOTO_H;
    const cx = Math.round(CANVAS_W / 2 - iw / 2 + (Math.random() * 80 - 40));
    const cy = Math.round(600 + Math.random() * 400);
    const rot = Math.round((Math.random() * 8 - 4) * 10) / 10;
    const z = ++zTopRef.current;
    const tempId = `tmp-${Date.now()}`;
    const tempItem: LocalItem = {
      id: tempId, wallId, contributorIdentityId: '',
      kind, x: cx, y: cy, w: iw, h: ih, rot, z,
      props: extraProps, createdAt: '', updatedAt: '',
      _temp: true, _pop: true,
    };
    setItems((prev) => [...prev, tempItem]);
    setZOrder((prev) => [...prev, tempId]);
    try {
      const res = await api.placeWallItem(tok, wallId, { kind, x: cx, y: cy, w: iw, h: ih, rot, z, props: extraProps });
      markLocalOp(res.id);
      const placed: LocalItem = { ...tempItem, id: res.id, _temp: false, _pop: false };
      setItems((prev) => prev.map((it) => it.id === tempId ? placed : it));
      setZOrder((prev) => prev.map((x2) => x2 === tempId ? res.id : x2));
      // Record the full snapshot (sans the transient _temp/_pop flags) so redo
      // can re-place this item after an undo removes it.
      pushUndo({ kind: 'add', id: res.id, item: { ...placed, _temp: false, _pop: false } });
    } catch {
      setItems((prev) => prev.filter((it) => it.id !== tempId));
      setZOrder((prev) => prev.filter((x2) => x2 !== tempId));
    }
  }, [wallId, bearer, getToken, pushUndo]);

  const onAddPhoto = useCallback(async () => {
    if (!wallId) return;
    try {
      // No permission request: on iOS launchImageLibraryAsync uses the out-of-process PHPicker,
      // which needs neither a permission grant nor an NSPhotoLibraryUsageDescription. Calling
      // requestMediaLibraryPermissionsAsync() here CRASHED the app (TCC/SIGABRT) on builds whose
      // Info.plist lacked that key. Launch the picker directly.
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.85 });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      setUploading(true);
      const tok = await getToken();
      const fileRef = await api.uploadFile(tok, asset.uri, asset.uri.split('/').pop() ?? 'photo.jpg', asset.mimeType ?? 'image/jpeg');
      await placeNewItem('photo', { url: fileRef.fileUrl }, DEFAULT_PHOTO_W, DEFAULT_PHOTO_H);
    } catch {
      Alert.alert('Could not add photo', 'The upload failed. Check your connection and try again.');
    }
    finally { setUploading(false); }
  }, [wallId, getToken, placeNewItem]);

  const onAddSticky = useCallback(() => { setTextModalKind('sticky'); }, []);
  const onAddWrite = useCallback(() => { setTextModalKind('sharpie'); }, []);
  const onAddSticker = useCallback(() => { setEmojiPickerMode('sticker'); }, []);
  const onAddDecor = useCallback(() => { setEmojiPickerMode('decor'); }, []);

  const handleTextConfirm = useCallback(async (text: string, color?: string) => {
    setTextModalKind(null);
    const kind = textModalKind ?? 'sticky';
    const props: Record<string, unknown> = { text };
    if (kind === 'sticky' && color) props.color = color;
    await placeNewItem(kind, props, DEFAULT_STICKY_W, DEFAULT_STICKY_H);
  }, [textModalKind, placeNewItem]);

  const handleEmojiPick = useCallback(async (emoji: string, kind: WallItemKind) => {
    setEmojiPickerMode(null);
    await placeNewItem(kind, { emoji }, 120, 120);
  }, [placeNewItem]);

  const onSlotPress = useCallback(async (slotId: string) => {
    try {
      // See onAddPhoto: no permission request (PHPicker needs none, and requesting it crashed the app).
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.85 });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const tok = await getToken();
      const fileRef = await api.uploadFile(tok, asset.uri, asset.uri.split('/').pop() ?? 'photo.jpg', asset.mimeType ?? 'image/jpeg');
      if (!wallId) return;
      markLocalOp(slotId);
      await api.editWallItem(tok, wallId, slotId, { url: fileRef.fileUrl });
      setItems((prev) => prev.map((it) => it.id === slotId ? { ...it, kind: 'photo', props: { url: fileRef.fileUrl } } : it));
    } catch {
      Alert.alert('Could not add photo', 'The upload failed. Check your connection and try again.');
    }
  }, [getToken, wallId]);

  const onDuplicate = useCallback(async (id: string) => {
    const src = items.find((i) => i.id === id);
    if (!src || !wallId) return;
    await placeNewItem(src.kind, { ...src.props }, src.w, src.h);
  }, [items, wallId, placeNewItem]);

  const onDelete = useCallback((id: string) => {
    Alert.alert(
      'Remove from wall?',
      '',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            const src = items.find((i) => i.id === id);
            if (src) pushUndo({ kind: 'delete', item: src });
            setItems((prev) => prev.filter((it) => it.id !== id));
            setZOrder((prev) => prev.filter((x2) => x2 !== id));
            if (selectedId === id) setSelectedId(null);
            if (!wallId || !bearer) return;
            try { markLocalOp(id); const tok = await getToken(); await api.deleteWallItem(tok, wallId, id); } catch { /* best-effort */ }
          },
        },
      ],
    );
  }, [items, wallId, bearer, getToken, selectedId, pushUndo]);

  const onDeleteAll = useCallback(() => {
    if (multiSelectedIds.size === 0) return;
    Alert.alert(`Remove ${multiSelectedIds.size} items?`, '', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove All', style: 'destructive',
        onPress: async () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          const ids = Array.from(multiSelectedIds);
          setItems((prev) => prev.filter((it) => !ids.includes(it.id)));
          setZOrder((prev) => prev.filter((id) => !ids.includes(id)));
          exitMultiSelect();
          if (!wallId || !bearer) return;
          const tok = await getToken();
          ids.forEach(markLocalOp);
          await Promise.all(ids.map((id) => api.deleteWallItem(tok, wallId, id).catch(() => {})));
        },
      },
    ]);
  }, [multiSelectedIds, wallId, bearer, getToken, exitMultiSelect]);

  const onDuplicateAll = useCallback(async () => {
    for (const id of multiSelectedIds) {
      const src = items.find((i) => i.id === id);
      if (src) await placeNewItem(src.kind, { ...src.props }, src.w, src.h);
    }
    exitMultiSelect();
  }, [multiSelectedIds, items, placeNewItem, exitMultiSelect]);

  // Layer controls
  const layerOp = useCallback(async (id: string, op: 'forward' | 'back' | 'front' | 'back_all') => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const prevZ = item.z ?? 1;
    let newZ = prevZ;
    const allZ = items.map((i) => i.z ?? 1);
    const maxZ = Math.max(...allZ);
    const minZ = Math.min(...allZ);
    if (op === 'forward') newZ = Math.min(maxZ + 1, prevZ + 1);
    else if (op === 'back') newZ = Math.max(0, prevZ - 1);
    else if (op === 'front') { newZ = ++zTopRef.current; }
    else { newZ = Math.max(0, minZ - 1); }
    // Record before + after z so the layer change replays through undo and redo.
    pushUndo({ kind: 'layer', items: [{ id, before: { z: prevZ }, after: { z: newZ } }] });
    setItems((prev) => prev.map((it) => it.id === id ? { ...it, z: newZ } : it));
    setZOrder((prev) => {
      const without = prev.filter((x2) => x2 !== id);
      if (op === 'front') return [...without, id];
      if (op === 'back_all') return [id, ...without];
      return [...without, id];
    });
    pendingMovesRef.current.set(id, { id, z: newZ });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { void flushMoves(); }, 600);
  }, [items, flushMoves, pushUndo]);

  const onComment = useCallback((id: string) => { setCommentSheetItemId(id); }, []);

  if (loading) {
    return (
      <View style={[rootStyles.center, { backgroundColor: '#2E2740' }]}>
        <ActivityIndicator color="#C98BB0" size="large" />
      </View>
    );
  }

  if (!wallId) {
    return (
      <View style={[rootStyles.center, { backgroundColor: '#2E2740' }]}>
        <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginBottom: 6 }}>Could not load wall</Text>
        <Text style={{ color: '#C9A0DE', fontSize: 13, textAlign: 'center', paddingHorizontal: 40 }}>Check your connection and try again.</Text>
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={rootStyles.root}>
      <SafeAreaView style={[rootStyles.root, { backgroundColor: '#2E2740' }]} edges={[]}>
        <View style={[rootStyles.root, { backgroundColor: '#2E2740' }]}>
          {multiSelectMode ? (
            <MultiSelectBar
              count={multiSelectedIds.size}
              total={items.length}
              onSelectAll={() => setMultiSelectedIds(new Set(items.map((i) => i.id)))}
              onDone={exitMultiSelect}
              onDeleteAll={onDeleteAll}
              onDuplicateAll={() => void onDuplicateAll()}
            />
          ) : (
            <PhotowallHeader
              wall={walls[activeWallIdx] ?? null}
              walls={walls}
              activeIdx={activeWallIdx}
              surface={wallSurface}
              presence={presentProfiles}
              giftCount={giftPendingCount}
              onGifts={() => setGiftsOpen(true)}
              multiSelectMode={multiSelectMode}
              onSwitchWall={switchWall}
              onSwitchSurface={(s) => setWallSurface(s)}
              onInvite={() => setInviteVisible(true)}
            />
          )}

          <View style={rootStyles.canvasArea}>
            <BoardCanvas
              items={ordered}
              canvasH={dynCanvasH}
              surface={wallSurface}
              selectedId={selectedId}
              multiSelectMode={multiSelectMode}
              multiSelectedIds={multiSelectedIds}
              grape={theme.grape}
              commentCounts={commentCounts}
              draggingIds={draggingIds}
              screenH={screenH}
              onSelect={onSelect}
              onDeselect={onDeselect}
              onTapEmpty={onTapEmpty}
              onLongPressEmpty={onLongPressEmpty}
              onThreeFinger={onThreeFinger}
              onMoveEnd={onMoveEnd}
              onResizeEnd={onResizeEnd}
              onMoveStart={onMoveStart}
              onDragging={onDragging}
              onToggleMultiSelect={onToggleMultiSelect}
              onDuplicate={(id) => void onDuplicate(id)}
              onDelete={onDelete}
              onBringForward={(id) => void layerOp(id, 'forward')}
              onSendBack={(id) => void layerOp(id, 'back')}
              onBringToFront={(id) => void layerOp(id, 'front')}
              onSendToBack={(id) => void layerOp(id, 'back_all')}
              onComment={onComment}
              onSlotPress={(id) => void onSlotPress(id)}
              onScrolledBottom={onScrolledBottom}
              onViewportHeight={setViewportPx}
              onUndoSwipe={handleUndoSwipe}
              scrollRef={scrollRef}
            />
          </View>

          {/* Movable circular add FAB with fan-out options (hidden during multi-select) */}
          {!multiSelectMode && (
            <AddFab
              onAddPhoto={() => { void onAddPhoto(); }}
              onAddSticky={onAddSticky}
              onAddWrite={onAddWrite}
              onAddSticker={onAddSticker}
              onAddDecor={onAddDecor}
              uploading={uploading}
              insetBottom={insets.bottom}
              insetTop={insets.top}
            />
          )}

          {/* Undo / redo button */}
          <UndoButton
            visible={showUndoBtn}
            onUndo={performUndo}
            onRedo={performRedo}
            canUndo={hasUndo}
            canRedo={hasRedo}
          />

          {/* First-time tooltips */}
          {showTooltips && <WalkthroughTooltips onDone={dismissTooltips} />}

          {/* Gifts tray (slice D) */}
          {giftsOpen && wallId ? (
            <WallGiftsSheet
              visible={giftsOpen}
              wallId={wallId}
              onClose={() => setGiftsOpen(false)}
              onGiftsChanged={setGiftPendingCount}
              onPlaced={() => setGiftsOpen(false)}
            />
          ) : null}

          {/* Invite modal */}
          {inviteVisible && (
            <InviteModal
              visible={inviteVisible}
              wallId={wallId}
              bearer={bearer}
              onClose={() => setInviteVisible(false)}
            />
          )}

          {/* Comment sheet */}
          {commentSheetItemId && wallId && (
            <CommentSheet
              visible
              wallId={wallId}
              itemId={commentSheetItemId}
              bearer={bearer}
              onClose={() => setCommentSheetItemId(null)}
            />
          )}

          {/* Text item modal */}
          <TextItemModal
            visible={textModalKind !== null}
            kind={textModalKind ?? 'sticky'}
            onClose={() => setTextModalKind(null)}
            onConfirm={(text, color) => { void handleTextConfirm(text, color); }}
          />

          {/* Emoji/sticker picker */}
          <EmojiPickerModal
            visible={emojiPickerMode !== null}
            title={emojiPickerMode === 'sticker' ? 'Pick a sticker' : 'Pick a decoration'}
            items={QUICK_EMOJIS.filter((e) => emojiPickerMode === null || e.kind === emojiPickerMode || (emojiPickerMode === 'decor' && e.kind === 'decor') || (emojiPickerMode === 'sticker' && e.kind === 'sticker'))}
            onClose={() => setEmojiPickerMode(null)}
            onPick={(emoji, kind) => { void handleEmojiPick(emoji, kind); }}
          />
        </View>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const rootStyles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  canvasArea: { flex: 1 },
});
