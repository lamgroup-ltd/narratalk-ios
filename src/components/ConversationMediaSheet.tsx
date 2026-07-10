/**
 * Per-conversation media and file browser (settings program slice 3; the V1 scope's
 * "per-conversation file browser"). WhatsApp's "Media, links and docs", NarraTalk-sized:
 * two tabs, Media (photo/video grid) and Files (voice notes + documents as rows).
 * Self-contained: fetches its own pages, opens photos in an internal viewer, hands
 * files to the system via Linking. Follows ConversationDeepMindSheet's modal shape.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { api, mediaUrl, type MessageDto } from '../lib/api';
import { useApiToken } from '../lib/auth';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';
import { formatBytes } from '../lib/conversation-format';

type Tab = 'media' | 'files';

interface MediaItem {
  id: string;
  url: string;
  name: string;
  contentType: string;
  size?: number;
  sentAt: string;
  isVideo: boolean;
}

function toItem(m: MessageDto): MediaItem | null {
  const p = (m.payload ?? {}) as { fileUrl?: string; name?: string; contentType?: string; size?: number };
  if (!p.fileUrl) return null;
  const url = mediaUrl(p.fileUrl);
  if (!url) return null;
  const contentType = p.contentType ?? '';
  const item: MediaItem = {
    id: m.id,
    url,
    name: p.name ?? t('File'),
    contentType,
    sentAt: m.sentAt,
    isVideo: contentType.startsWith('video/'),
  };
  if (typeof p.size === 'number') item.size = p.size;
  return item;
}

export function ConversationMediaSheet({
  visible,
  conversationId,
  onClose,
}: {
  visible: boolean;
  conversationId: string;
  onClose: () => void;
}) {
  const th = useTheme();
  const getToken = useApiToken();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>('media');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewer, setViewer] = useState<MediaItem | null>(null);

  const load = useCallback(
    async (which: Tab): Promise<void> => {
      setLoading(true);
      try {
        const tok = await getToken();
        const kinds = which === 'media' ? ['media'] : ['voice', 'file_share'];
        const rows = await api.listConversationMedia(tok, conversationId, { kinds, limit: 90 });
        setItems(rows.map(toItem).filter((x): x is MediaItem => x !== null));
      } catch {
        setItems([]);
      } finally {
        setLoading(false);
      }
    },
    [conversationId, getToken],
  );

  useEffect(() => {
    if (visible) void load(tab);
  }, [visible, tab, load]);

  if (!visible) return null;
  const cell = Math.floor((width - 32 - 8) / 3);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={sheetStyles.backdrop} onPress={onClose} />
      <View style={[sheetStyles.sheet, { backgroundColor: th.bg }]}>
        <View style={sheetStyles.grabber} />
        <View style={sheetStyles.head}>
          <Text style={[sheetStyles.title, { color: th.ink }]}>{t('Media and files')}</Text>
          <TouchableOpacity onPress={onClose} activeOpacity={0.75}>
            <Text style={{ color: th.grape, fontWeight: '700', fontSize: 15 }}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 10 }}>
          {(['media', 'files'] as const).map((k) => {
            const active = tab === k;
            return (
              <Pressable
                key={k}
                onPress={() => setTab(k)}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? th.grape : th.border,
                  backgroundColor: active ? th.grapeSoft : 'transparent',
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: active ? '700' : '500', color: active ? th.grape : th.fg2 }}>
                  {k === 'media' ? t('Media') : t('Files')}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {loading ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator color={th.grape} />
          </View>
        ) : items.length === 0 ? (
          <Text style={{ textAlign: 'center', color: th.fg3, paddingVertical: 40, fontSize: 13 }}>
            {tab === 'media' ? t('No photos or videos here yet.') : t('No files here yet.')}
          </Text>
        ) : tab === 'media' ? (
          <FlatList
            data={items}
            numColumns={3}
            keyExtractor={(i) => i.id}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
            columnWrapperStyle={{ gap: 4 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => (item.isVideo ? void Linking.openURL(item.url) : setViewer(item))}
                style={{ marginBottom: 4 }}
              >
                <Image
                  source={{ uri: item.url }}
                  style={{ width: cell, height: cell, borderRadius: 8 }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={0}
                />
                {item.isVideo ? (
                  <View style={sheetStyles.videoBadge}>
                    <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>▶</Text>
                  </View>
                ) : null}
              </Pressable>
            )}
          />
        ) : (
          <FlatList
            data={items}
            keyExtractor={(i) => i.id}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
            renderItem={({ item }) => (
              <TouchableOpacity
                onPress={() => void Linking.openURL(item.url)}
                activeOpacity={0.75}
                style={[sheetStyles.fileRow, { borderBottomColor: th.border }]}
              >
                <Text style={{ fontSize: 14, fontWeight: '600', color: th.fg1 }} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={{ fontSize: 11, color: th.fg3, marginTop: 2 }}>
                  {[item.size ? formatBytes(item.size) : null, new Date(item.sentAt).toLocaleDateString()]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </TouchableOpacity>
            )}
          />
        )}
        {viewer ? (
          <Modal visible transparent animationType="fade" onRequestClose={() => setViewer(null)}>
            <Pressable style={sheetStyles.viewerBackdrop} onPress={() => setViewer(null)}>
              <Image
                source={{ uri: viewer.url }}
                style={{ width: '100%', height: '80%' }}
                contentFit="contain"
                cachePolicy="memory-disk"
                transition={0}
              />
            </Pressable>
          </Modal>
        ) : null}
      </View>
    </Modal>
  );
}

const sheetStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(74, 58, 85, 0.35)' },
  sheet: {
    maxHeight: '82%',
    minHeight: '55%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 8,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', marginBottom: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, marginBottom: 12 },
  title: { fontSize: 17, fontWeight: '800' },
  videoBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  fileRow: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center' },
});
