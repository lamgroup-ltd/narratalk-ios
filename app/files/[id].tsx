/**
 * Per-conversation shared-files browser for NarraTalk mobile.
 *
 * Reached from a conversation's header (the file-browser button wires
 * /files/[conversationId]). The [id] route param is the conversationId.
 *
 * Data: api.listMessages(bearer, id, 200), filtered to the media-bearing message
 * types ('media' | 'file_share' | 'voice'). Image and video items render as a
 * thumbnail grid; everything else (documents, voice notes) renders as a list of
 * icon + name + size rows. Tapping an image opens a simple full-screen lightbox
 * (a Modal with the image on a dark scrim).
 *
 * Media URLs live at payload.fileUrl and are absolutized with the mediaUrl helper
 * (matching app/conversation/[id].tsx). Image detection mirrors that screen:
 * contentType image/* or a known image extension.
 *
 * Design: matches the app's design system (Fredoka + Manrope, blush palette,
 * indigo-tinted soft shadows). The header / back button and the loading / empty
 * states mirror app/settings.tsx and app/activity.tsx.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Image,
  Modal,
  useWindowDimensions,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../../src/lib/auth';
import {
  api,
  mediaUrl,
  type MessageDto,
} from '../../src/lib/api';
import { useTheme, fonts, radii } from '../../src/theme';
import { t } from '../../src/lib/i18n';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Human-readable byte size. Local copy (the conversation screen's helper is not exported). */
function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  const rounded = n >= 10 || i === 0 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${rounded} ${units[i]}`;
}

/** A flattened shared-file entry derived from a message. */
interface FileEntry {
  id: string;
  url: string;
  name: string;
  size: number;
  isImage: boolean;
  isVideo: boolean;
  isVoice: boolean;
}

/** Pull the displayable file fields off a media-bearing message. Null when there is no usable url. */
function toEntry(m: MessageDto): FileEntry | null {
  const url = (m.payload?.fileUrl as string | undefined) ?? '';
  if (!url) return null;
  const name = (m.payload?.name as string | undefined) ?? m.body ?? t('File');
  const size = (m.payload?.size as number | undefined) ?? 0;
  const contentType = (m.payload?.contentType as string | undefined) ?? '';
  // Image / video detection mirrors app/conversation/[id].tsx.
  const isImage =
    contentType.startsWith('image/') ||
    /\.(jpe?g|png|gif|webp|heic)$/i.test(name);
  const isVoice = m.type === 'voice';
  const isVideo =
    !isVoice &&
    (contentType.startsWith('video/') || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(name));
  return { id: m.id, url, name, size, isImage, isVideo, isVoice };
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function FilesScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = Array.isArray(id) ? id[0] : id;
  const { width } = useWindowDimensions();

  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!conversationId) {
      setError(t('Missing conversation.'));
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const tok = await getToken();
      const messages = await api.listMessages(tok, conversationId, 200);
      const kept = messages
        .filter((m) => m.type === 'media' || m.type === 'file_share' || m.type === 'voice')
        .map(toEntry)
        .filter((e): e is FileEntry => e !== null)
        // Newest first (listMessages returns ascending by sentAt).
        .reverse();
      setEntries(kept);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not load shared files.'));
    } finally {
      setLoading(false);
    }
  }, [conversationId, getToken]);

  useEffect(() => { void load(); }, [load]);

  // Split into a thumbnail grid (images + videos) and a list (documents, voice).
  const { gallery, others } = useMemo(() => {
    const g: FileEntry[] = [];
    const o: FileEntry[] = [];
    for (const e of entries) {
      if (e.isImage || e.isVideo) g.push(e);
      else o.push(e);
    }
    return { gallery: g, others: o };
  }, [entries]);

  // 3-column grid sized to the 16px page gutters and an 8px inter-tile gap.
  const COLS = 3;
  const GAP = 8;
  const GUTTER = 16;
  const tile = Math.floor((width - GUTTER * 2 - GAP * (COLS - 1)) / COLS);

  return (
    <View style={[styles.root, { backgroundColor: th.bg }]}>
      {/* Header: surface bg, 1px bottom border, safe-area top. Mirrors settings.tsx. */}
      <View style={[styles.header, { backgroundColor: th.surface, borderBottomColor: th.border, paddingTop: insets.top + 14 }]}>
        <TouchableOpacity
          onPress={() => { if (router.canGoBack()) router.back(); }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.backBtn}
          accessibilityLabel={t('Back')}
        >
          <ChevronLeft color={th.ink} size={22} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Shared files')}</Text>
        <View style={styles.backBtn} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={[styles.errorText, { color: th.fg3 }]}>{error}</Text>
          <TouchableOpacity onPress={() => void load()} style={[styles.retryBtn, { backgroundColor: th.grape }]} activeOpacity={0.85}>
            <Text style={styles.retryText}>{t('Retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : entries.length === 0 ? (
        <View style={styles.empty}>
          <FolderGlyph color={th.grape} size={46} />
          <Text style={[styles.emptyTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('No shared files yet')}</Text>
          <Text style={[styles.emptyBody, { color: th.fg3 }]}>
            {t('Photos, videos, and files shared in this chat will collect here.')}
          </Text>
        </View>
      ) : (
        <FlatList
          // The non-image list drives the FlatList; the gallery grid rides in the header.
          data={others}
          keyExtractor={(e) => e.id}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 40 }]}
          ListHeaderComponent={
            <View>
              {gallery.length > 0 ? (
                <View style={{ marginBottom: others.length > 0 ? 18 : 0 }}>
                  <Text style={[styles.sectionLabel, { color: th.grape }]}>{t('Photos and videos')}</Text>
                  <View style={[styles.grid, { gap: GAP }]}>
                    {gallery.map((e) => (
                      <TouchableOpacity
                        key={e.id}
                        activeOpacity={0.85}
                        onPress={() => { if (e.isImage) setLightboxUrl(mediaUrl(e.url) ?? null); }}
                        style={{ width: tile, height: tile, borderRadius: radii.md, overflow: 'hidden', backgroundColor: th.surfaceSunken }}
                      >
                        <Image source={{ uri: mediaUrl(e.url) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                        {e.isVideo ? (
                          <View style={styles.playBadge}>
                            <PlayGlyph color="#fff" size={16} />
                          </View>
                        ) : null}
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ) : null}
              {others.length > 0 ? (
                <Text style={[styles.sectionLabel, { color: th.grape }]}>{t('Files')}</Text>
              ) : null}
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.fileRow, { backgroundColor: th.surface, borderColor: th.border }]}>
              <View style={[styles.fileIcon, { backgroundColor: th.grapeSoft }]}>
                {item.isVoice ? (
                  <MicGlyph color={th.grapeDeep} size={18} />
                ) : (
                  <DocGlyph color={th.grapeDeep} size={18} />
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.fileName, { color: th.ink }]} numberOfLines={2}>
                  {item.isVoice ? t('Voice message') : item.name}
                </Text>
                {item.size > 0 ? (
                  <Text style={[styles.fileSize, { color: th.fg3 }]}>{formatBytes(item.size)}</Text>
                ) : null}
              </View>
            </View>
          )}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        />
      )}

      {/* Full-screen image lightbox. Tap anywhere (or the close button) to dismiss. */}
      <Modal
        visible={lightboxUrl !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setLightboxUrl(null)}
      >
        <TouchableOpacity
          style={styles.lightbox}
          activeOpacity={1}
          onPress={() => setLightboxUrl(null)}
        >
          {lightboxUrl ? (
            <Image source={{ uri: lightboxUrl }} style={styles.lightboxImage} resizeMode="contain" />
          ) : null}
          <TouchableOpacity
            style={[styles.lightboxClose, { top: insets.top + 12 }]}
            onPress={() => setLightboxUrl(null)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <CloseGlyph color="#fff" size={26} />
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Inline SVG icons (no native dep, matching the app's inline-SVG convention)
// ---------------------------------------------------------------------------

function ChevronLeft({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M15 18 9 12l6-6" />
    </Svg>
  );
}

function FolderGlyph({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h6a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </Svg>
  );
}

function DocGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <Path d="M14 3v5h5" />
    </Svg>
  );
}

function MicGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </Svg>
  );
}

function PlayGlyph({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
      <Path d="M5 3l14 9-14 9V3z" />
    </Svg>
  );
}

function CloseGlyph({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    paddingBottom: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontFamily: fonts.displaySemiBold },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  errorText: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 32 },
  retryBtn: { borderRadius: radii.pill, paddingVertical: 9, paddingHorizontal: 22 },
  retryText: { color: '#fff', fontSize: 14, fontFamily: fonts.bodyBold },

  list: { paddingHorizontal: 16, paddingTop: 14 },

  // Section label. Matches the settings.tsx section-header treatment.
  sectionLabel: {
    fontSize: 11,
    fontFamily: fonts.bodyBold,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
  },

  // Gallery grid (images + videos).
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  playBadge: {
    position: 'absolute', left: '50%', top: '50%',
    marginLeft: -16, marginTop: -16,
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },

  // File rows: bordered rounded-bubble white card, icon + name + size.
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  fileIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  fileName: { fontSize: 14, fontFamily: fonts.bodySemiBold, lineHeight: 19 },
  fileSize: { fontSize: 11.5, fontFamily: fonts.bodyMedium, marginTop: 2 },

  // Empty state, matching activity.tsx / moments.tsx.
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 12 },
  emptyTitle: { fontSize: 20, textAlign: 'center' },
  emptyBody: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 8, lineHeight: 19 },

  // Lightbox.
  lightbox: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  lightboxImage: { width: '100%', height: '100%' },
  lightboxClose: { position: 'absolute', right: 16, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
