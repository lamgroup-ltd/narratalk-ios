/**
 * Message search screen for NarraTalk mobile. Searches the caller's own messages
 * (Nara Layer 1 recall via pg_trgm) and lets you jump straight into the thread a
 * match came from. Reached from the Chats header search button.
 *
 * Data: api.searchMessages(bearer, q) (q must be >= 2 chars). Sender names and
 * avatars come from api.resolveChatProfiles, resolved in one batch after results
 * land. Tapping a result opens the conversation it belongs to.
 *
 * Design: matches the app's design system (Fredoka + Manrope, blush palette,
 * circle avatars, indigo-tinted soft shadows). The header / back button, the
 * loading / empty / error states, and the FlatList shape mirror app/settings.tsx
 * and app/activity.tsx so this screen feels native and consistent.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Image,
  Keyboard,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../src/lib/auth';
import {
  api,
  mediaUrl,
  type MessageDto,
  type ChatProfileDto,
} from '../src/lib/api';
import { useTheme, fonts, radii } from '../src/theme';
import { SearchIcon, CloseCircleIcon } from '../src/components/icons';
import { t } from '../src/lib/i18n';
import { searchLocalMessages, mergeSearchResults } from '../src/lib/local-search';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Relative time label. Mirrors app/moments.tsx and app/activity.tsx `ago()`. */
function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return t('now');
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 604800)}w`;
}

// Avatar fallback palette, matching app/moments.tsx and app/activity.tsx.
const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

/** Circular avatar with image or initial fallback. Mirrors app/moments.tsx `Av`. */
function Av({ profile, id, size = 44 }: { profile?: ChatProfileDto; id: string; size?: number }) {
  const color = AV_COLORS[hashIndex(id, AV_COLORS.length)] ?? '#C9A0DE';
  if (profile?.avatarUrl) {
    return (
      <Image
        source={{ uri: mediaUrl(profile.avatarUrl) }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  const initial = ((profile?.displayName || '?')[0] ?? '?').toUpperCase();
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: color, alignItems: 'center', justifyContent: 'center',
      }}
    >
      <Text style={{ color: '#fff', fontFamily: fonts.bodyBold, fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

/** A short, single-line snippet for a result row. Falls back when a match has no body. */
function snippet(m: MessageDto): string {
  const body = (m.body ?? '').trim();
  if (body) return body;
  if (m.type === 'media') return t('Photo or video');
  if (m.type === 'file_share') return t('File');
  if (m.type === 'voice') return t('Voice message');
  if (m.type === 'sticker') return t('Sticker');
  return t('Message');
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

type Phase = 'idle' | 'loading' | 'done' | 'error';

export default function SearchScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MessageDto[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  // The query the current results belong to, shown in the empty state.
  const [searchedFor, setSearchedFor] = useState('');

  const inputRef = useRef<TextInput>(null);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (q.length < 2) return;
    Keyboard.dismiss();
    setPhase('loading');
    setError(null);
    setSearchedFor(q);
    // Local hits first (P0.3): the on-device cache answers instantly, works offline, and is
    // diacritic-insensitive. The server then merges in deep history it alone still holds.
    const local = await searchLocalMessages(q);
    if (local.length > 0) {
      setResults(local);
      setPhase('done');
    }
    try {
      const tok = await getToken();
      const rows = await api.searchMessages(tok, q);
      setResults(mergeSearchResults(rows, local));
      setPhase('done');

      // Resolve sender names and avatars in one batch.
      const ids = Array.from(new Set(rows.map((r) => r.senderIdentityId)));
      if (ids.length > 0) {
        try {
          const resolved = await api.resolveChatProfiles(tok, ids);
          setProfiles((prev) => {
            const next = new Map(prev);
            for (const p of resolved) next.set(p.identityId, p);
            return next;
          });
        } catch {
          // Names fall back to the identity short code; non-fatal.
        }
      }
    } catch (e) {
      // Offline or server trouble: local results still stand. Only surface an error
      // when the device produced nothing at all.
      if (local.length === 0) {
        setError(e instanceof Error ? e.message : t('Could not run your search.'));
        setPhase('error');
      }
    }
  }, [query, getToken]);

  const clear = () => {
    setQuery('');
    setResults([]);
    setPhase('idle');
    setError(null);
    setSearchedFor('');
    inputRef.current?.focus();
  };

  const renderItem = ({ item }: { item: MessageDto }) => {
    const profile = profiles.get(item.senderIdentityId);
    const name = (profile?.displayName || '').trim() || `${item.senderIdentityId.slice(0, 8)}`;
    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => router.push(`/conversation/${item.conversationId}` as never)}
      >
        <View style={[styles.row, { backgroundColor: th.surface, borderColor: th.border }]}>
          <Av profile={profile} id={item.senderIdentityId} size={44} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.rowTop}>
              <Text style={[styles.rowName, { color: th.ink }]} numberOfLines={1}>{name}</Text>
              <Text style={[styles.rowTime, { color: th.fg3 }]}>{ago(item.sentAt)}</Text>
            </View>
            <Text style={[styles.rowSnippet, { color: th.fg2 }]} numberOfLines={2}>{snippet(item)}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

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
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Search')}</Text>
        <View style={styles.backBtn} />
      </View>

      {/* Search field */}
      <View style={styles.searchWrap}>
        <View style={[styles.searchBar, { backgroundColor: th.surfaceSunken, borderColor: th.border }]}>
          <SearchIcon size={18} color={th.fg3} />
          <TextInput
            ref={inputRef}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void runSearch()}
            placeholder={t('Search your messages')}
            placeholderTextColor={th.fg3}
            returnKeyType="search"
            autoFocus
            autoCorrect={false}
            style={[styles.searchInput, { color: th.ink }]}
          />
          {query.length > 0 ? (
            <TouchableOpacity onPress={clear} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <CloseCircleIcon size={16} color={th.fg3} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {phase === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      ) : phase === 'error' ? (
        <View style={styles.center}>
          <Text style={[styles.errorText, { color: th.fg3 }]}>{error}</Text>
          <TouchableOpacity onPress={() => void runSearch()} style={[styles.retryBtn, { backgroundColor: th.grape }]} activeOpacity={0.85}>
            <Text style={styles.retryText}>{t('Retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(m) => m.id}
          renderItem={renderItem}
          extraData={profiles}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 40 }]}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          ListEmptyComponent={
            phase === 'idle' ? (
              <View style={styles.empty}>
                <SearchIcon size={44} color={th.grape} strokeWidth={1.6} />
                <Text style={[styles.emptyTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('Find a message')}</Text>
                <Text style={[styles.emptyBody, { color: th.fg3 }]}>
                  {t('Type at least two characters to search across your conversations.')}
                </Text>
              </View>
            ) : (
              <View style={styles.empty}>
                <SearchIcon size={44} color={th.grape} strokeWidth={1.6} />
                <Text style={[styles.emptyTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('No matches')}</Text>
                <Text style={[styles.emptyBody, { color: th.fg3 }]}>
                  {t('Nothing found for')} {`"${searchedFor}"`}.
                </Text>
              </View>
            )
          }
        />
      )}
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

  // Search field. Rounded-bubble bordered pill on the sunken surface.
  searchWrap: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: 15, fontFamily: fonts.bodyMedium, padding: 0 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  errorText: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 32 },
  retryBtn: { borderRadius: radii.pill, paddingVertical: 9, paddingHorizontal: 22 },
  retryText: { color: '#fff', fontSize: 14, fontFamily: fonts.bodyBold },

  list: { paddingHorizontal: 16, paddingTop: 14 },

  // Result row: bordered rounded-bubble white card, avatar + name/time + snippet.
  // Mirrors the activity row card shape.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowName: { fontSize: 14.5, fontFamily: fonts.bodyBold, flex: 1 },
  rowTime: { fontSize: 11.5, fontFamily: fonts.bodyMedium },
  rowSnippet: { fontSize: 13.5, fontFamily: fonts.body, lineHeight: 18, marginTop: 2 },

  // Empty / idle state, matching moments.tsx.
  empty: { alignItems: 'center', justifyContent: 'center', paddingTop: 72, gap: 12 },
  emptyTitle: { fontSize: 20 },
  emptyBody: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 40, lineHeight: 19 },
});
