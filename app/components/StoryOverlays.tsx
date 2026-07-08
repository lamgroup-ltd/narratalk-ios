/**
 * StoryOverlays: draggable text + emoji-sticker layers painted over a photo/video
 * story preview in the Story composer.
 *
 * Scope and honesty (read this):
 *   - Overlays are CLIENT-COMPOSITED METADATA. Burning them into the image needs a
 *     native rendering pass (e.g. a ViewShot / GL module), which is out of scope for
 *     an OTA change. So the composer PERSISTS the overlays inside createStory's
 *     freeform mediaRef ({ url, overlays: [...] }) and RENDERS them live in the
 *     preview here, but the STORY VIEWER does not yet paint them. Making the viewer
 *     (app/story/[authorId].tsx) read mediaRef.overlays and re-place them is a
 *     follow-up for the viewer agent. Until then, overlays are authored + saved but
 *     not shown on playback.
 *
 * Geometry: each overlay stores x/y as NORMALIZED fractions (0..1) of the preview
 * box, plus a scale multiplier. Normalizing means the same payload re-places
 * correctly on any screen size and gives the viewer a resolution-independent layout.
 *
 * Tech: react-native-gesture-handler (Gesture.Pan + Gesture.Pinch) + reanimated
 * shared values for 60fps drag/scale; the committed values are written back to
 * parent React state on gesture end via runOnJS. Both libs are already installed
 * and GestureHandlerRootView already wraps the app (app/_layout.tsx), so this is
 * OTA-safe (no native module added).
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ScrollView,
  Platform,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  runOnJS,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, fonts, radii } from '../../src/theme';

// ---------------------------------------------------------------------------
// Overlay model (persisted inside createStory's mediaRef.overlays)
// ---------------------------------------------------------------------------

export type StoryOverlay = {
  id: string;
  type: 'text' | 'emoji';
  // Text payload (type === 'text').
  text?: string;
  color?: string; // hex; text color
  size?: number;  // base font size in px (before scale)
  // Emoji payload (type === 'emoji').
  emoji?: string;
  // Normalized center position (0..1) within the media box, and a scale factor.
  x: number;
  y: number;
  scale: number;
};

// Text color swatches (high-contrast over photos).
const TEXT_COLORS = ['#FFFFFF', '#15110F', '#EFA9B8', '#FFD43B', '#5B8DEF', '#16C172'];
// Two base sizes.
const TEXT_SIZES = [22, 34];
// A compact emoji set for the sticker grid.
const EMOJIS = [
  '😍', '😂', '🥰', '😎', '🤩', '😭', '🔥', '✨',
  '❤️', '💖', '💕', '👏', '🙌', '🎉', '🥳', '💯',
  '🌸', '🦋', '⭐', '🌈', '☀️', '🍰', '🎂', '💍',
];

function genId(): string {
  return `ov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// ---------------------------------------------------------------------------
// Icons (local svg)
// ---------------------------------------------------------------------------

function TypeGlyph({ size = 17, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M4 7V5h16v2M9 19h6M12 5v14" />
    </Svg>
  );
}
function SmileGlyph({ size = 17, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <Path d="M9 9h.01M15 9h.01" />
      <Path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" />
    </Svg>
  );
}
function TrashGlyph({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// One draggable layer. Owns shared values seeded from the overlay's normalized
// position; commits back to parent state (onCommit) on gesture end. A drag near
// the bottom over the trash zone deletes (onRequestDelete with a live flag).
// ---------------------------------------------------------------------------

function OverlayLayer({
  overlay,
  boxW,
  boxH,
  onCommit,
  onEditText,
  onDelete,
  onDragActive,
}: {
  overlay: StoryOverlay;
  boxW: number;
  boxH: number;
  onCommit: (id: string, x: number, y: number, scale: number) => void;
  onEditText: (id: string) => void;
  onDelete: (id: string) => void;
  onDragActive: (active: boolean) => void;
}) {
  // Absolute px center derived from normalized fractions.
  const tx = useSharedValue(overlay.x * boxW);
  const ty = useSharedValue(overlay.y * boxH);
  const scale = useSharedValue(overlay.scale);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startScale = useSharedValue(overlay.scale);

  const commit = (x: number, y: number, s: number) => {
    // Convert back to fractions, clamped so a layer can never be lost off-frame.
    const nx = Math.min(1, Math.max(0, x / boxW));
    const ny = Math.min(1, Math.max(0, y / boxH));
    onCommit(overlay.id, nx, ny, s);
  };

  const pan = Gesture.Pan()
    .onStart(() => {
      startX.value = tx.value;
      startY.value = ty.value;
      runOnJS(onDragActive)(true);
    })
    .onUpdate((e) => {
      tx.value = Math.min(boxW, Math.max(0, startX.value + e.translationX));
      ty.value = Math.min(boxH, Math.max(0, startY.value + e.translationY));
    })
    .onEnd(() => {
      runOnJS(commit)(tx.value, ty.value, scale.value);
      runOnJS(onDragActive)(false);
    });

  const pinch = Gesture.Pinch()
    .onStart(() => {
      startScale.value = scale.value;
    })
    .onUpdate((e) => {
      // Clamp scale to a sane range.
      scale.value = Math.min(4, Math.max(0.4, startScale.value * e.scale));
    })
    .onEnd(() => {
      runOnJS(commit)(tx.value, ty.value, scale.value);
    });

  // A double-tap re-opens the text editor for text layers.
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (overlay.type === 'text') runOnJS(onEditText)(overlay.id);
    });

  const composed = Gesture.Simultaneous(pan, pinch, doubleTap);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.View style={[styles.layer, animStyle]}>
        {/* The layer is anchored so its center sits at (tx,ty): wrap in a box and
            shift by -50% via marginLeft/Top on the content. */}
        <View style={styles.layerInner}>
          {overlay.type === 'text' ? (
            <Text
              style={[
                styles.layerText,
                { color: overlay.color ?? '#fff', fontSize: overlay.size ?? 28 },
              ]}
            >
              {overlay.text || ' '}
            </Text>
          ) : (
            <Text style={styles.layerEmoji}>{overlay.emoji}</Text>
          )}
          {/* A small delete chip on each layer (tap to remove). */}
          <TouchableOpacity
            onPress={() => onDelete(overlay.id)}
            style={styles.layerDel}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            activeOpacity={0.8}
            accessibilityLabel="Remove overlay"
          >
            <TrashGlyph size={12} color="#fff" />
          </TouchableOpacity>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

// ---------------------------------------------------------------------------
// StoryOverlays: the layer canvas + the two add buttons + editor/emoji sheets.
// Rendered as an absolute-fill over the media preview. Reports drag-active so the
// composer can lock its ScrollView while a layer is being moved.
// ---------------------------------------------------------------------------

export function StoryOverlays({
  overlays,
  setOverlays,
  setEditingId,
  boxW,
  boxH,
  onDragActiveChange,
}: {
  overlays: StoryOverlay[];
  setOverlays: React.Dispatch<React.SetStateAction<StoryOverlay[]>>;
  // Double-tapping a text layer opens the toolbar's editor for that id.
  setEditingId: (id: string | null) => void;
  boxW: number;
  boxH: number;
  onDragActiveChange?: (active: boolean) => void;
}) {
  const commit = (id: string, x: number, y: number, scale: number) => {
    setOverlays((prev) => prev.map((o) => (o.id === id ? { ...o, x, y, scale } : o)));
  };
  const remove = (id: string) => setOverlays((prev) => prev.filter((o) => o.id !== id));

  // Only render layers once the box has been measured (boxW/boxH > 0).
  if (boxW <= 0 || boxH <= 0) return null;

  return (
    <>
      {overlays.map((o) => (
        <OverlayLayer
          key={o.id}
          overlay={o}
          boxW={boxW}
          boxH={boxH}
          onCommit={commit}
          onEditText={(id) => setEditingId(id)}
          onDelete={remove}
          onDragActive={(a) => onDragActiveChange?.(a)}
        />
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// OverlayToolbar: the two add buttons (Text / Sticker) plus the text editor and
// emoji-grid modals. Kept separate from the canvas so the buttons can live below
// the preview (outside the gesture surface) while the layers live over the media.
// New layers spawn centered (x=0.5, y=0.45).
// ---------------------------------------------------------------------------

export function OverlayToolbar({
  setOverlays,
  editingId,
  setEditingId,
  overlays,
}: {
  setOverlays: React.Dispatch<React.SetStateAction<StoryOverlay[]>>;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  overlays: StoryOverlay[];
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();

  const [emojiOpen, setEmojiOpen] = useState(false);
  // Local editor state for the text sheet.
  const [draftText, setDraftText] = useState('');
  const [draftColor, setDraftColor] = useState(TEXT_COLORS[0]);
  const [draftSize, setDraftSize] = useState(TEXT_SIZES[1]);

  const editing = editingId != null;
  const editingOverlay = overlays.find((o) => o.id === editingId);

  // Open the text editor for a NEW layer.
  const addText = () => {
    setDraftText('');
    setDraftColor(TEXT_COLORS[0]);
    setDraftSize(TEXT_SIZES[1]);
    setEditingId('new');
  };

  // Seed the editor when an EXISTING text layer is being edited.
  React.useEffect(() => {
    if (editingOverlay && editingOverlay.type === 'text') {
      setDraftText(editingOverlay.text ?? '');
      setDraftColor(editingOverlay.color ?? TEXT_COLORS[0]);
      setDraftSize(editingOverlay.size ?? TEXT_SIZES[1]);
    }
  }, [editingId]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveText = () => {
    const value = draftText.trim();
    if (!value) {
      // Empty text: if editing an existing layer, drop it; if new, just close.
      if (editingId && editingId !== 'new') setOverlays((prev) => prev.filter((o) => o.id !== editingId));
      setEditingId(null);
      return;
    }
    if (editingId === 'new') {
      setOverlays((prev) => [
        ...prev,
        { id: genId(), type: 'text', text: value, color: draftColor, size: draftSize, x: 0.5, y: 0.45, scale: 1 },
      ]);
    } else if (editingId) {
      setOverlays((prev) =>
        prev.map((o) => (o.id === editingId ? { ...o, text: value, color: draftColor, size: draftSize } : o)),
      );
    }
    setEditingId(null);
  };

  const addEmoji = (emoji: string) => {
    setOverlays((prev) => [
      ...prev,
      { id: genId(), type: 'emoji', emoji, x: 0.5, y: 0.45, scale: 1 },
    ]);
    setEmojiOpen(false);
  };

  return (
    <>
      {/* The two add buttons. */}
      <View style={styles.toolbar}>
        <TouchableOpacity
          onPress={addText}
          activeOpacity={0.7}
          style={[styles.toolBtn, { borderColor: t.border, backgroundColor: t.surface }]}
        >
          <TypeGlyph size={16} color={t.fg2} />
          <Text style={[styles.toolTxt, { color: t.fg2 }]}>Text</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setEmojiOpen(true)}
          activeOpacity={0.7}
          style={[styles.toolBtn, { borderColor: t.border, backgroundColor: t.surface }]}
        >
          <SmileGlyph size={16} color={t.fg2} />
          <Text style={[styles.toolTxt, { color: t.fg2 }]}>Sticker</Text>
        </TouchableOpacity>
      </View>

      {/* Text editor modal. */}
      <Modal visible={editing} transparent animationType="fade" onRequestClose={() => setEditingId(null)}>
        <View style={styles.editorScrim}>
          <View style={[styles.editorCard, { backgroundColor: t.surface, paddingBottom: insets.bottom + 16 }]}>
            <Text style={[styles.editorTitle, { color: t.ink }]}>
              {editingId === 'new' ? 'Add text' : 'Edit text'}
            </Text>
            <TextInput
              value={draftText}
              onChangeText={setDraftText}
              placeholder="Type something"
              placeholderTextColor={t.fg3}
              style={[styles.editorInput, { color: t.fg1, backgroundColor: t.surfaceSunken, borderColor: t.border }]}
              autoFocus
              multiline
              maxLength={120}
            />

            {/* Color swatches. */}
            <View style={styles.swatchRow}>
              {TEXT_COLORS.map((c) => (
                <TouchableOpacity
                  key={c}
                  onPress={() => setDraftColor(c)}
                  activeOpacity={0.8}
                  style={[
                    styles.swatch,
                    { backgroundColor: c },
                    draftColor === c && { borderColor: t.grape, borderWidth: 3 },
                  ]}
                />
              ))}
            </View>

            {/* Two sizes. */}
            <View style={styles.sizeRow}>
              {TEXT_SIZES.map((s, i) => (
                <TouchableOpacity
                  key={s}
                  onPress={() => setDraftSize(s)}
                  activeOpacity={0.8}
                  style={[
                    styles.sizeBtn,
                    draftSize === s
                      ? { backgroundColor: t.grapeSoft, borderColor: t.grape }
                      : { backgroundColor: t.surface, borderColor: t.border },
                  ]}
                >
                  <Text style={[styles.sizeTxt, { color: draftSize === s ? t.grapeDeep : t.fg2, fontSize: i === 0 ? 14 : 18 }]}>
                    {i === 0 ? 'Small' : 'Large'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.editorActions}>
              <TouchableOpacity onPress={() => setEditingId(null)} activeOpacity={0.7} style={styles.editorCancel}>
                <Text style={[styles.editorCancelTxt, { color: t.fg2 }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={saveText}
                activeOpacity={0.9}
                style={[styles.editorSave, { backgroundColor: t.grape }]}
              >
                <Text style={styles.editorSaveTxt}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Emoji grid modal. */}
      <Modal visible={emojiOpen} transparent animationType="slide" onRequestClose={() => setEmojiOpen(false)}>
        <View style={styles.emojiScrim}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setEmojiOpen(false)} />
          <View style={[styles.emojiSheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 16 }]}>
            <View style={[styles.grab, { backgroundColor: t.borderStrong }]} />
            <Text style={[styles.emojiTitle, { color: t.ink }]}>Add a sticker</Text>
            <ScrollView contentContainerStyle={styles.emojiGrid} showsVerticalScrollIndicator={false}>
              {EMOJIS.map((e) => (
                <TouchableOpacity key={e} onPress={() => addEmoji(e)} activeOpacity={0.6} style={styles.emojiCell}>
                  <Text style={styles.emojiChar}>{e}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  // The draggable layer is positioned at the box origin; the transform moves its
  // center to (tx,ty). layerInner shifts content by -50% so (tx,ty) is the center.
  layer: { position: 'absolute', left: 0, top: 0, zIndex: 20 },
  layerInner: { marginLeft: -90, marginTop: -28, alignItems: 'center', justifyContent: 'center', width: 180 },
  layerText: {
    fontFamily: fonts.displayBold, textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5,
  },
  layerEmoji: {
    fontSize: 52, textAlign: 'center',
    ...Platform.select({ android: { lineHeight: 60 } }),
  },
  layerDel: {
    position: 'absolute', top: -10, right: 24,
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(20,12,25,0.7)',
    alignItems: 'center', justifyContent: 'center',
  },

  // Add buttons below the preview.
  toolbar: { flexDirection: 'row', gap: 8 },
  toolBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: radii.bubble, borderWidth: 1, paddingVertical: 11,
  },
  toolTxt: { fontFamily: fonts.bodySemiBold, fontSize: 13 },

  // Text editor modal.
  editorScrim: { flex: 1, backgroundColor: 'rgba(20,12,25,0.5)', justifyContent: 'center', paddingHorizontal: 20 },
  editorCard: { borderRadius: radii.xl, padding: 18 },
  editorTitle: { fontFamily: fonts.displaySemiBold, fontSize: 18, marginBottom: 12 },
  editorInput: {
    minHeight: 56, borderRadius: radii.md, borderWidth: 1,
    paddingHorizontal: 14, paddingVertical: 12,
    fontFamily: fonts.bodyMedium, fontSize: 16, textAlignVertical: 'top',
  },
  swatchRow: { flexDirection: 'row', gap: 10, marginTop: 14, flexWrap: 'wrap' },
  swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(0,0,0,0.12)' },
  sizeRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  sizeBtn: { flex: 1, borderRadius: radii.md, borderWidth: 1, paddingVertical: 10, alignItems: 'center' },
  sizeTxt: { fontFamily: fonts.bodyBold },
  editorActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12, marginTop: 18 },
  editorCancel: { paddingHorizontal: 14, paddingVertical: 10 },
  editorCancelTxt: { fontFamily: fonts.bodySemiBold, fontSize: 15 },
  editorSave: { paddingHorizontal: 22, paddingVertical: 11, borderRadius: 999 },
  editorSaveTxt: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 15 },

  // Emoji grid modal.
  emojiScrim: { flex: 1, backgroundColor: 'rgba(20,12,25,0.45)', justifyContent: 'flex-end' },
  emojiSheet: { borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, paddingTop: 8, paddingHorizontal: 18, maxHeight: '60%' },
  grab: { width: 40, height: 5, borderRadius: 999, alignSelf: 'center', marginTop: 4, marginBottom: 12 },
  emojiTitle: { fontFamily: fonts.displaySemiBold, fontSize: 18, marginBottom: 10 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 12 },
  emojiCell: { width: '14.5%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  emojiChar: { fontSize: 30 },
});

// expo-router treats every file under app/ as a route and wants a default-exported component. This
// module is a shared component (used by the story composer), not a screen, so the default export is
// an inert placeholder that is never navigated to. This silences the "missing default export" warning.
export default function StoryOverlaysRoute() {
  return null;
}
