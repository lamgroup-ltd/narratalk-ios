/**
 * Saved moments screen -- the caller's private bookmarks.
 *
 * A 2-column grid of poster thumbnails for every moment the caller has saved
 * (api.listSavedMoments, newest-saved first). Videos / shorts get a small play
 * badge. Tapping a tile opens app/moment/[id]. Header with a back button and a
 * "Saved" title; a loading state and an empty state. Safe-area aware.
 *
 * Saves are private to the caller (POST/DELETE /v1/moments/:id/save). This screen
 * is reached from the Moments board header bookmark button.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
// expo-image: decodes at rendered size + memory-disk cache (same pattern as Avatar).
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../src/lib/auth';
import { api, mediaUrl, type MomentDto } from '../src/lib/api';
import { useTheme, fonts, radii } from '../src/theme';
import { t } from '../src/lib/i18n';

const COLS = 2;
const GAP = 10;
const PAD = 16;

function BackIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M15 18l-6-6 6-6" />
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

function BookmarkIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </Svg>
  );
}

/** The poster image for a moment's first media (poster frame for videos, else the image url). */
function posterFor(m: MomentDto): string | undefined {
  const first = m.media[0];
  if (!first) return undefined;
  return first.poster ?? first.url;
}

function isVideoMoment(m: MomentDto): boolean {
  return m.type === 'short' || !!m.media[0]?.isVideo;
}

export default function SavedScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();
  const { width } = useWindowDimensions();

  const tileW = Math.floor((width - PAD * 2 - GAP * (COLS - 1)) / COLS);

  const [items, setItems] = useState<MomentDto[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const tok = await getToken();
      const rows = await api.listSavedMoments(tok, { limit: 100 });
      setItems(rows);
    } catch {
      // Non-fatal: an empty grid is the graceful failure here.
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);

  const renderItem = ({ item }: { item: MomentDto }) => {
    const poster = posterFor(item);
    const src = poster ? mediaUrl(poster) : undefined;
    const video = isVideoMoment(item);
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push(`/moment/${item.id}` as never)}
        style={[styles.tile, { width: tileW, height: tileW, backgroundColor: th.grapeSoft }]}
      >
        {src ? (
          <Image source={{ uri: src }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.tileEmpty]}>
            <BookmarkIcon color={th.fg3} size={26} />
          </View>
        )}
        {video ? (
          <View style={styles.playBadge} pointerEvents="none">
            <PlayIcon color="#4A3A55" size={14} />
          </View>
        ) : null}
        {item.media.length > 1 ? (
          <View style={styles.countBadge} pointerEvents="none">
            <Text style={styles.countText}>{item.media.length}</Text>
          </View>
        ) : null}
      </TouchableOpacity>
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
        <Text style={[styles.headerTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('Saved')}</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(m) => m.id}
          renderItem={renderItem}
          numColumns={COLS}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={[styles.grid, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.empty}>
              <BookmarkIcon color={th.fg3} size={40} />
              <Text style={[styles.emptyText, { color: th.fg3 }]}>{t('Nothing saved yet.')}</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 14, borderBottomWidth: 1,
  },
  backBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  grid: { padding: PAD, gap: GAP },
  tile: { borderRadius: radii.md, overflow: 'hidden' },
  tileEmpty: { alignItems: 'center', justifyContent: 'center' },
  playBadge: {
    position: 'absolute', left: '50%', top: '50%',
    marginLeft: -16, marginTop: -16,
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },
  countBadge: {
    position: 'absolute', top: 7, right: 7,
    minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6,
    backgroundColor: 'rgba(20,12,28,0.55)',
    alignItems: 'center', justifyContent: 'center',
  },
  countText: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingTop: 96, gap: 14 },
  emptyText: { fontSize: 15, fontFamily: fonts.body },
});
