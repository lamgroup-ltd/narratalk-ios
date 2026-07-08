/**
 * Photowall Spike v2 — correct RN architecture.
 *
 * v1 mistake: separate Skia canvas + gesture overlay views with transformOrigin (CSS-only,
 * not supported in RN). Transforms in RN apply from center, so the visual and touch zones
 * were misaligned — nothing was draggable.
 *
 * v2 fix: each item IS its own GestureDetector + Animated.View (gesture zone = visual).
 * All items live inside a single pan/zoom Animated.View (the viewport). No transformOrigin.
 * Skia renders each item's shadow + face inside a small per-item Canvas.
 */

import React, { useCallback, useMemo } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { Canvas, RoundedRect, Group } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  runOnJS,
  type SharedValue,
} from 'react-native-reanimated';

const { width: SW, height: SH } = Dimensions.get('window');
const CANVAS_W = SW * 3;
const CANVAS_H = SH * 3;

const COLORS = [
  '#EFA9B8','#C98BB0','#F9E4EC','#D4EAF7',
  '#F5F0FF','#FFF0D4','#E8F5E9','#FFE4EC',
];
const NOTES = [
  'First dance 💃','Venue confirmed!','Flowers ordered','Cake tasting 🎂',
  'Guest list done','Hair & makeup','Honeymoon ✈️','Vows written 💌',
  'Ring engraved','Rehearsal dinner','Photo booth 📸','Seating chart',
  'Music playlist 🎵','Wedding favors','Transportation','Officiant booked',
  'Menu finalized','Invites sent 📬','RSVP deadline','Emergency kit',
];

function seededRand(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

type ItemKind = 'photo' | 'note' | 'card';
interface WallItem {
  id: string; kind: ItemKind; label: string; color: string;
  initX: number; initY: number; w: number; h: number; initRot: number;
}

const ITEMS: WallItem[] = Array.from({ length: 40 }, (_, i) => {
  const r = seededRand(i * 137 + 42);
  const kind: ItemKind = i % 5 === 0 ? 'card' : i % 3 === 0 ? 'photo' : 'note';
  const w = kind === 'photo' ? 130 + r() * 80 : kind === 'card' ? 170 + r() * 50 : 110 + r() * 60;
  const h = kind === 'photo' ? w * (0.65 + r() * 0.6) : kind === 'card' ? 85 + r() * 45 : 70 + r() * 60;
  return {
    id: `item-${i}`, kind, label: NOTES[i % NOTES.length],
    color: COLORS[Math.floor(r() * COLORS.length)],
    initX: 40 + r() * (CANVAS_W - w - 80),
    initY: 40 + r() * (CANVAS_H - h - 80),
    w, h, initRot: (r() - 0.5) * 20,
  };
});

// ─── Single item: gesture + visual in one Animated.View ──────────────────────

function WallItem({
  item, vpScale, onBringToFront,
}: {
  item: WallItem;
  vpScale: SharedValue<number>;
  onBringToFront: (id: string) => void;
}) {
  const tx = useSharedValue(item.initX);
  const ty = useSharedValue(item.initY);
  const rot = useSharedValue(item.initRot);
  const sc  = useSharedValue(1.0);

  const pan = Gesture.Pan()
    .minDistance(2)
    .onBegin(() => { runOnJS(onBringToFront)(item.id); })
    .onChange((e) => {
      // divide by vpScale so 1px finger move = 1px item move regardless of zoom
      tx.value += e.changeX / vpScale.value;
      ty.value += e.changeY / vpScale.value;
    });

  const rotate = Gesture.Rotation()
    .onChange((e) => { rot.value += (e.rotation * 180) / Math.PI; });

  const pinch = Gesture.Pinch()
    .onChange((e) => { sc.value = Math.max(0.4, Math.min(3.5, sc.value * e.scaleChange)); });

  const gesture = Gesture.Simultaneous(pan, rotate, pinch);

  const style = useAnimatedStyle(() => ({
    position: 'absolute' as const,
    left: tx.value,
    top: ty.value,
    width: item.w,
    height: item.h,
    transform: [{ rotate: `${rot.value}deg` }, { scale: sc.value }],
  }));

  const faceColor = item.kind === 'photo' ? '#C4A8D4'
    : item.kind === 'card' ? '#FFFFFF' : item.color;

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={style}>
        <Canvas style={{ width: item.w, height: item.h }}>
          {/* two-layer shadow */}
          <RoundedRect x={5} y={9}  width={item.w} height={item.h} r={10} color="rgba(74,58,85,0.10)" />
          <RoundedRect x={2} y={4}  width={item.w} height={item.h} r={10} color="rgba(74,58,85,0.16)" />
          {/* face */}
          <RoundedRect x={0} y={0}  width={item.w} height={item.h} r={10} color={faceColor} />
          {/* photo inner */}
          {item.kind === 'photo' && (
            <RoundedRect x={8} y={8} width={item.w - 16} height={item.h - 32} r={6} color="#B090C8" />
          )}
          {/* card color bar */}
          {item.kind === 'card' && (
            <RoundedRect x={0} y={0} width={item.w} height={10} r={10} color={item.color} />
          )}
        </Canvas>
        {/* label */}
        <View style={styles.label} pointerEvents="none">
          <Text style={[styles.labelText, { color: item.kind === 'photo' ? '#fff' : '#4A3A55' }]} numberOfLines={2}>
            {item.label}
          </Text>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function PhotowallSpike() {
  // Viewport state: pan + pinch-zoom
  const vpX     = useSharedValue(-(CANVAS_W - SW) / 2);
  const vpY     = useSharedValue(-(CANVAS_H - SH) / 2 + 40);
  const vpScale = useSharedValue(0.5);

  const [zOrder, setZOrder] = React.useState(() => ITEMS.map((i) => i.id));
  const onBringToFront = useCallback((id: string) => {
    setZOrder((prev) => [...prev.filter((x) => x !== id), id]);
  }, []);
  const ordered = useMemo(
    () => zOrder.map((id) => ITEMS.find((i) => i.id === id)!).filter(Boolean),
    [zOrder],
  );

  // Two-finger pan
  const lastX = useSharedValue(vpX.value);
  const lastY = useSharedValue(vpY.value);
  const vpPan = Gesture.Pan()
    .minPointers(2)
    .onBegin(() => { lastX.value = vpX.value; lastY.value = vpY.value; })
    .onChange((e) => { vpX.value = lastX.value + e.translationX; vpY.value = lastY.value + e.translationY; });

  // Two-finger pinch-zoom
  const lastScale = useSharedValue(vpScale.value);
  const vpPinch = Gesture.Pinch()
    .onBegin(() => { lastScale.value = vpScale.value; })
    .onChange((e) => { vpScale.value = Math.max(0.2, Math.min(2.5, lastScale.value * e.scale)); });

  const vpGesture = Gesture.Simultaneous(vpPan, vpPinch);

  // Viewport container: ALL items live inside this.
  // RN transforms from center — use a CANVAS_W x CANVAS_H view so center = canvas center.
  const vpStyle = useAnimatedStyle(() => ({
    position: 'absolute' as const,
    width: CANVAS_W,
    height: CANVAS_H,
    left: -(CANVAS_W - SW) / 2,  // center it over the screen by default
    top:  -(CANVAS_H - SH) / 2,
    transform: [
      { translateX: vpX.value },
      { translateY: vpY.value },
      { scale: vpScale.value },
    ],
  }));

  return (
    <View style={styles.root}>
      <GestureDetector gesture={vpGesture}>
        <View style={StyleSheet.absoluteFill}>
          {/* dot-grid background */}
          <Animated.View style={vpStyle} pointerEvents="box-none">
            <Canvas style={{ width: CANVAS_W, height: CANVAS_H }} pointerEvents="none">
              {Array.from({ length: Math.ceil(CANVAS_W / 45) * Math.ceil(CANVAS_H / 45) }, (_, i) => {
                const x = (i % Math.ceil(CANVAS_W / 45)) * 45;
                const y = Math.floor(i / Math.ceil(CANVAS_W / 45)) * 45;
                return <RoundedRect key={i} x={x - 1} y={y - 1} width={2} height={2} r={1} color="rgba(201,139,176,0.2)" />;
              })}
            </Canvas>
          </Animated.View>

          {/* Items inside the viewport transform */}
          <Animated.View style={vpStyle} pointerEvents="box-none">
            {ordered.map((item) => (
              <WallItem key={item.id} item={item} vpScale={vpScale} onBringToFront={onBringToFront} />
            ))}
          </Animated.View>
        </View>
      </GestureDetector>

      {/* HUD */}
      <View style={styles.header} pointerEvents="none">
        <Text style={styles.title}>Photowall Spike</Text>
        <Text style={styles.sub}>1-finger drag · 2-finger rotate/pinch · 2-finger pan+zoom canvas</Text>
      </View>
      <View style={styles.hud} pointerEvents="none">
        <Text style={styles.hudText}>40 items · Skia shadows · Reanimated 4 UI-thread gestures</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFF7F5' },
  header: { position: 'absolute', top: 60, left: 0, right: 0, alignItems: 'center', zIndex: 100 },
  title: { fontSize: 17, fontWeight: '800', color: '#4A3A55' },
  sub:   { fontSize: 10, color: '#9E8BA3', marginTop: 2, textAlign: 'center', paddingHorizontal: 20 },
  hud:   { position: 'absolute', bottom: 48, left: 0, right: 0, alignItems: 'center' },
  hudText: { fontSize: 10, color: '#9E8BA3', backgroundColor: 'rgba(255,247,245,0.92)', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20, overflow: 'hidden' },
  label: { position: 'absolute', bottom: 6, left: 8, right: 8 },
  labelText: { fontSize: 11, fontWeight: '600' },
});
