/**
 * StickerPicker: the bottom sticker drawer (grabber + pack tabs + recent row + 5-col grid), extracted
 * from conversation/[id].tsx (god-file split, 2026-06-17). It owns loading packs/stickers, the active
 * pack, and the recently-sent list (persisted). It does NOT send: picking a sticker calls onPick, the
 * screen keeps the optimistic-insert + api.sendSticker so the message state stays in one place.
 * Behavior matches the inline drawer.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Dimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme, fonts, radii, spacing, shadows } from '../theme';
import { t } from '../lib/i18n';
import { api, type Sticker, type StickerPack, mediaUrl as abs } from '../lib/api';
import { emojiFor } from '../lib/conversation-format';

const RECENT_STICKERS_KEY = 'nt_recent_stickers';
const MAX_RECENT_STICKERS = 16;

// Sticker grid: 5 columns spanning the screen width, per the drawer spec.
const STICKER_GRID_COLUMNS = 5;
const STICKER_GRID_HPAD = 12; // horizontal padding on each side of the grid
const STICKER_CELL_SIZE = Math.floor(
  (Dimensions.get('window').width - STICKER_GRID_HPAD * 2) / STICKER_GRID_COLUMNS,
);

function packGlyph(slug: string): string {
  const map: Record<string, string> = {
    wedding_day_basics: '🥂',
    vn_tea_ceremony: '🍵',
  };
  return map[slug] ?? '✨';
}

export function StickerPicker({
  visible,
  getToken,
  onPick,
  onClose,
}: {
  visible: boolean;
  getToken: () => Promise<string>;
  onPick: (sticker: Sticker) => void;
  onClose: () => void;
}): React.ReactElement | null {
  const theme = useTheme();
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [stickerPacks, setStickerPacks] = useState<StickerPack[]>([]);
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [stickersLoading, setStickersLoading] = useState(false);
  const [recentStickers, setRecentStickers] = useState<Sticker[]>([]);

  // Preload packs + the first pack's stickers (same pattern as the web: first owned pack's stickers).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const bearer = await getToken();
        if (!bearer || cancelled) return;
        setStickersLoading(true);
        const packs = await api.listStickerPacks(bearer);
        if (cancelled) return;
        setStickerPacks(packs);
        const pack = packs[0];
        if (!pack) return;
        setActivePackId(pack.id);
        const list = await api.listStickersInPack(bearer, pack.id);
        if (!cancelled) setStickers(list);
      } catch {
        // non-fatal; the sticker button just shows no items
      } finally {
        if (!cancelled) setStickersLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getToken]);

  // Restore recently sent stickers on mount.
  useEffect(() => {
    AsyncStorage.getItem(RECENT_STICKERS_KEY)
      .then((v) => {
        if (!v) return;
        const parsed = JSON.parse(v) as Sticker[];
        if (Array.isArray(parsed)) setRecentStickers(parsed.slice(0, MAX_RECENT_STICKERS));
      })
      .catch(() => {});
  }, []);

  // Switch the active pack tab and load that pack's stickers (reuses the same fetch).
  const handleSelectPack = useCallback(
    async (pack: StickerPack) => {
      if (pack.id === activePackId) return;
      setActivePackId(pack.id);
      setStickersLoading(true);
      try {
        const bearer = await getToken();
        const list = await api.listStickersInPack(bearer, pack.id);
        setStickers(list);
      } catch {
        // non-fatal; keep whatever was showing
      } finally {
        setStickersLoading(false);
      }
    },
    [activePackId, getToken],
  );

  const saveRecent = useCallback((sticker: Sticker) => {
    setRecentStickers((prev) => {
      const next = [sticker, ...prev.filter((s) => s.id !== sticker.id)].slice(0, MAX_RECENT_STICKERS);
      AsyncStorage.setItem(RECENT_STICKERS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  // Pick = remember it, hand the send to the screen, and close.
  const pick = (sticker: Sticker): void => {
    saveRecent(sticker);
    onPick(sticker);
    onClose();
  };

  if (!visible) return null;

  return (
    <View style={[styles.stickerDrawer, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
      {/* Grabber handle */}
      <View style={styles.stickerGrabberWrap}>
        <View style={[styles.stickerGrabber, { backgroundColor: theme.fg3 }]} />
      </View>

      {/* Pack tab strip */}
      {stickerPacks.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stickerPackStrip}>
          {stickerPacks.map((pack) => {
            const active = pack.id === activePackId;
            // The active tab can show the loaded pack's first sticker; others use a pack glyph.
            const firstActiveArt = active ? stickers[0]?.artUrl : undefined;
            return (
              <Pressable
                key={pack.id}
                onPress={() => void handleSelectPack(pack)}
                accessibilityLabel={pack.name}
                style={({ pressed }) => [
                  styles.stickerPackTab,
                  { backgroundColor: active ? theme.grapeSoft : theme.surfaceSunken },
                  pressed ? styles.stickerPressed : null,
                ]}
              >
                {firstActiveArt ? (
                  <Image source={{ uri: abs(firstActiveArt) }} style={styles.stickerPackTabArt} resizeMode="contain" />
                ) : (
                  <Text style={[styles.stickerPackTabGlyph, { color: active ? theme.grape : theme.fg2 }]}>
                    {packGlyph(pack.slug)}
                  </Text>
                )}
                {active ? <View style={[styles.stickerPackTabDot, { backgroundColor: theme.grape }]} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Active pack name + close */}
      <View style={styles.stickerDrawerHeader}>
        <Text style={[styles.stickerPackLabel, { color: theme.fg3 }]} numberOfLines={1}>
          {stickerPacks.find((p) => p.id === activePackId)?.name ?? t('Wedding Day Basics')}
        </Text>
        <TouchableOpacity
          onPress={onClose}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={t('Close stickers')}
          activeOpacity={0.7}
          style={[styles.stickerCloseBtn, { backgroundColor: theme.surfaceSunken }]}
        >
          <Text style={[styles.stickerCloseGlyph, { color: theme.fg2 }]}>{'x'}</Text>
        </TouchableOpacity>
      </View>

      {/* Recent row */}
      {recentStickers.length > 0 ? (
        <View style={styles.stickerRecentBlock}>
          <Text style={[styles.stickerSectionLabel, { color: theme.fg3 }]}>{t('Recent')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stickerRecentRow}>
            {recentStickers.map((s) => (
              <Pressable
                key={`recent-${s.id}`}
                onPress={() => pick(s)}
                accessibilityLabel={s.slug}
                style={({ pressed }) => [styles.stickerRecentCell, pressed ? styles.stickerPressed : null]}
              >
                {s.artUrl ? (
                  <Image source={{ uri: abs(s.artUrl) }} style={styles.stickerRecentArt} resizeMode="contain" />
                ) : (
                  <Text style={styles.stickerRecentEmoji}>{emojiFor(s.slug)}</Text>
                )}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* Grid / loading / empty */}
      {stickersLoading && stickers.length === 0 ? (
        <View style={styles.stickerStateWrap}>
          <ActivityIndicator size="small" color={theme.grape} />
        </View>
      ) : stickers.length === 0 ? (
        <View style={styles.stickerStateWrap}>
          <Text style={styles.stickerEmptyGlyph}>{'🦋'}</Text>
          <Text style={[styles.stickerEmpty, { color: theme.fg3 }]}>{t('No stickers yet')}</Text>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.stickerGrid}>
          {stickers.map((s) => (
            <Pressable
              key={s.id}
              onPress={() => pick(s)}
              accessibilityLabel={s.slug}
              style={({ pressed }) => [styles.stickerCell, pressed ? styles.stickerPressed : null]}
            >
              {s.artUrl ? (
                <Image source={{ uri: abs(s.artUrl) }} style={styles.stickerCellArt} resizeMode="contain" />
              ) : (
                <Text style={styles.stickerCellEmoji}>{emojiFor(s.slug)}</Text>
              )}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stickerDrawer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    maxHeight: 320,
    paddingBottom: spacing[2],
    ...shadows.sm,
  },
  stickerGrabberWrap: {
    paddingTop: 8,
    paddingBottom: 4,
    alignItems: 'center',
  },
  stickerGrabber: {
    width: 38,
    height: 5,
    borderRadius: 3,
    opacity: 0.6,
  },
  stickerPackStrip: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: STICKER_GRID_HPAD,
    paddingVertical: 8,
  },
  stickerPackTab: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickerPackTabGlyph: { fontSize: 26 },
  stickerPackTabArt: { width: 30, height: 30 },
  stickerPackTabDot: {
    position: 'absolute',
    bottom: 5,
    width: 16,
    height: 3,
    borderRadius: 999,
  },
  stickerDrawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: STICKER_GRID_HPAD,
    paddingBottom: 6,
  },
  stickerPackLabel: {
    flex: 1,
    fontFamily: fonts.bodyBold,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  stickerCloseBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickerCloseGlyph: { fontFamily: fonts.bodyBold, fontSize: 14, lineHeight: 16 },
  stickerRecentBlock: { paddingBottom: 4 },
  stickerSectionLabel: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    paddingHorizontal: STICKER_GRID_HPAD,
    marginBottom: 2,
  },
  stickerRecentRow: {
    flexDirection: 'row',
    paddingHorizontal: STICKER_GRID_HPAD - 4,
  },
  stickerRecentCell: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickerRecentArt: { width: 34, height: 34 },
  stickerRecentEmoji: { fontSize: 28 },
  stickerStateWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    gap: 8,
  },
  stickerEmptyGlyph: { fontSize: 30, opacity: 0.7 },
  stickerEmpty: { fontFamily: fonts.body, fontSize: 13, textAlign: 'center' },
  stickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: STICKER_GRID_HPAD,
    paddingBottom: 8,
  },
  stickerCell: {
    width: STICKER_CELL_SIZE,
    height: STICKER_CELL_SIZE,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickerPressed: { transform: [{ scale: 0.88 }] },
  stickerCellArt: { width: '100%', height: '100%' },
  stickerCellEmoji: { fontSize: 30 },
});
