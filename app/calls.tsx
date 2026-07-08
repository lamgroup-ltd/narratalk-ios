/**
 * Recent calls screen for NarraTalk mobile.
 *
 * Reachable from the Chats header phone button (/calls). The product keeps the
 * four bottom tabs (Chats / Find / Channels / Photowall), so Calls lives as its
 * own pushed route rather than a tab.
 *
 * Data: api.listCallHistory(bearer) (newest first, RLS-gated). For each call we
 * show a voice or video glyph (item.kind), the other party's name + avatar, and
 * a relative time. "Me" comes from api.whoami so we can label each call as
 * incoming or outgoing, and missed via item.status. The other party is the
 * conversation's non-me member (resolved from getConversation memberIds), or the
 * initiator when that is someone other than me. Tapping a row opens the
 * conversation the call belongs to (calls themselves are started from there).
 *
 * Design: matches the app's design system (Fredoka + Manrope, blush palette,
 * circle avatars, indigo-tinted soft shadows). The header / back button and the
 * loading / empty / error states mirror app/settings.tsx and app/activity.tsx.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Image,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polyline } from 'react-native-svg';

import { useApiToken } from '../src/lib/auth';
import {
  api,
  mediaUrl,
  type CallHistoryItem,
  type ChatProfileDto,
} from '../src/lib/api';
import { useTheme, fonts, radii } from '../src/theme';
import { PhoneIcon } from '../src/components/icons';
import { t } from '../src/lib/i18n';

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

/** A call row with the other party resolved and a direction label computed. */
interface CallRow {
  call: CallHistoryItem;
  /** Who I was talking to (best effort). */
  otherId: string;
  /** True when I started this call. */
  outgoing: boolean;
  /** True when this call was missed or never answered. */
  missed: boolean;
}

/** A call counts as missed when its status says so or it ended without ever being answered. */
function isMissed(c: CallHistoryItem): boolean {
  if (c.status === 'missed') return true;
  return c.status === 'ended' && !c.answeredAt;
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function CallsScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [rows, setRows] = useState<CallRow[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    try {
      if (!isRefresh) setLoading(true);
      const tok = await getToken();

      const [me, history] = await Promise.all([
        api.whoami(tok),
        api.listCallHistory(tok),
      ]);

      // For each call, find the other party. The history item carries no member
      // list, so when I was the initiator we look up the conversation's other
      // member; otherwise the initiator is the other party. Conversation lookups
      // are cached per id within this pass and wrapped so one failure is non-fatal.
      const convoOther = new Map<string, string>();
      const uniqueConvos = Array.from(new Set(history.map((c) => c.conversationId)));
      await Promise.all(
        uniqueConvos.map(async (convoId) => {
          try {
            const convo = await api.getConversation(tok, convoId);
            const other = (convo.memberIds ?? []).find((id) => id !== me.identityId);
            if (other) convoOther.set(convoId, other);
          } catch {
            // Non-fatal: we fall back to the initiator below.
          }
        }),
      );

      const built: CallRow[] = history.map((call) => {
        const outgoing = call.initiatorIdentityId === me.identityId;
        const otherId = outgoing
          ? (convoOther.get(call.conversationId) ?? call.initiatorIdentityId)
          : call.initiatorIdentityId;
        return { call, otherId, outgoing, missed: isMissed(call) };
      });
      setRows(built);
      setError(null);

      // Resolve the other parties' names and avatars in one batch.
      const ids = Array.from(new Set(built.map((r) => r.otherId)));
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
      setError(e instanceof Error ? e.message : t('Could not load your calls.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getToken]);

  // Load on mount and refresh whenever the screen regains focus (e.g. after
  // returning from a call), so a just-finished call shows up without a manual pull.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onRefresh = () => {
    setRefreshing(true);
    void load(true);
  };

  const renderItem = ({ item }: { item: CallRow }) => {
    const profile = profiles.get(item.otherId);
    const name = (profile?.displayName || '').trim() || `${item.otherId.slice(0, 8)}`;
    const dirLabel = item.missed
      ? t('Missed call')
      : item.outgoing
        ? t('Outgoing call')
        : t('Incoming call');
    const dirColor = item.missed ? th.coral : th.fg3;
    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => router.push(`/conversation/${item.call.conversationId}` as never)}
      >
        <View style={[styles.row, { backgroundColor: th.surface, borderColor: th.border }]}>
          <Av profile={profile} id={item.otherId} size={44} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.rowName, { color: th.ink }]} numberOfLines={1}>{name}</Text>
            <View style={styles.rowMeta}>
              {item.call.kind === 'video' ? (
                <VideoGlyph color={dirColor} size={14} />
              ) : (
                <PhoneIcon size={13} color={dirColor} strokeWidth={2} />
              )}
              <Text style={[styles.rowDir, { color: dirColor }]}>{dirLabel}</Text>
            </View>
          </View>
          <Text style={[styles.rowTime, { color: th.fg3 }]}>{ago(item.call.startedAt)}</Text>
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
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Calls')}</Text>
        <View style={styles.backBtn} />
      </View>

      {loading && !refreshing ? (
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
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.call.id}
          renderItem={renderItem}
          extraData={profiles}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 40 }]}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={th.primary} />
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <View style={[styles.glyph, { backgroundColor: th.grapeSoft }]}>
                <PhoneIcon size={34} color={th.grape} />
                <View style={[styles.glyphDot, { backgroundColor: th.blush, borderColor: th.surface }]}>
                  <VideoGlyph size={16} color="#fff" />
                </View>
              </View>
              <Text style={[styles.emptyTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('No recent calls')}</Text>
              <Text style={[styles.emptyBody, { color: th.fg3 }]}>
                {t('Voice and video calls you make and receive will show up here.')}
              </Text>
              <View style={[styles.hint, { backgroundColor: th.surface, borderColor: th.border }]}>
                <PhoneIcon size={15} color={th.grape} />
                <Text style={[styles.hintText, { color: th.fg2 }]}>
                  {t('Start a call from any chat using the call button.')}
                </Text>
              </View>
            </View>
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
      <Polyline points="15 18 9 12 15 6" />
    </Svg>
  );
}

/** Filled video-camera glyph (call kind + empty-state accent). */
function VideoGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M15 10.5V7a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1v-3.5l4 3.5V7l-4 3.5z"
        fill={color}
      />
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

  list: { paddingHorizontal: 16, paddingTop: 14, flexGrow: 1 },

  // Call row: bordered rounded-bubble white card, avatar + name/direction + time.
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
  rowName: { fontSize: 14.5, fontFamily: fonts.bodyBold },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
  rowDir: { fontSize: 12.5, fontFamily: fonts.bodyMedium },
  rowTime: { fontSize: 11.5, fontFamily: fonts.bodyMedium },

  // Empty state, matching the prior calls stub + moments.tsx empty shape.
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, paddingTop: 64, gap: 14 },
  glyph: {
    width: 84,
    height: 84,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  glyphDot: {
    position: 'absolute',
    bottom: -6,
    right: -6,
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 19, textAlign: 'center' },
  emptyBody: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', lineHeight: 20 },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: radii.lg,
    borderWidth: 1,
    maxWidth: 320,
  },
  hintText: { flex: 1, fontSize: 12.5, fontFamily: fonts.bodyMedium, lineHeight: 18 },
});
