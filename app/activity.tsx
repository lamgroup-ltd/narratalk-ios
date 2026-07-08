/**
 * Activity log screen for NarraTalk mobile. A Facebook-style history of things
 * that involve you: new connections, pending friend requests, and inbound
 * message requests. Reached from the Settings ("You") screen.
 *
 * Design: matches the app's design system exactly (Fredoka + Manrope, blush
 * palette, squircle/circle avatars, indigo-tinted soft shadows). The header,
 * back button, loading / empty / error / retry states, and the FlatList shape
 * are copied from app/settings.tsx and app/moments.tsx so this screen feels
 * native and consistent with the rest of the app.
 *
 * Data: there is no single /v1/activity (or notifications-history) endpoint in
 * the NarraTalk API yet (verified against both apps/narratalk-web/src/lib/api.ts
 * and src/lib/api.ts on 2026-06-10). So this screen composes the activity feed
 * from the real relationship signals the API already exposes:
 *   - api.listConnections(includeUnconfirmed=true) -> confirmed connections and
 *     pending friend requests (a Connection the other side has not confirmed).
 *   - api.listMessageRequests() -> people who want to message you.
 * Actor names and avatars come from api.resolveChatProfiles.
 *
 * TODO (backend): when a dedicated activity / notifications-history endpoint
 * ships (reactions received, story views, mentions, and so on, each with a
 * server timestamp), replace `buildActivity()` below with a single paginated
 * fetch from that endpoint. The row rendering and states here stay as is.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useEffect, useState } from 'react';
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
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../src/lib/auth';
import {
  api,
  mediaUrl,
  type ChatProfileDto,
  type Connection,
  type ConversationSummaryDto,
} from '../src/lib/api';
import { useTheme, fonts, radii } from '../src/theme';
import { t } from '../src/lib/i18n';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Relative time label. Mirrors app/moments.tsx `ago()` exactly. */
function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return t('now');
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 604800)}w`;
}

// Avatar fallback palette, matching app/moments.tsx so colors stay consistent.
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

// ---------------------------------------------------------------------------
// Activity model
// ---------------------------------------------------------------------------

type ActivityKind = 'connection' | 'friend_request' | 'message_request';

interface ActivityItem {
  /** Stable key for the list. */
  key: string;
  kind: ActivityKind;
  /** The other person involved. */
  actorId: string;
  /** Action sentence shown next to the actor name. */
  action: string;
  /** ISO timestamp when known (message requests carry one). */
  at?: string;
  /** Where tapping the row should go, if anywhere. */
  href?: string;
}

/**
 * Compose the activity feed from the relationship endpoints the API exposes.
 * `me` is the caller's NarraID, used to find the other party in a Connection.
 */
function buildActivity(
  me: string,
  connections: Connection[],
  requests: ConversationSummaryDto[],
): ActivityItem[] {
  const items: ActivityItem[] = [];

  for (const c of connections) {
    const other = c.identityA === me ? c.identityB : c.identityA;
    const mutual = c.confirmedByA && c.confirmedByB;
    if (mutual) {
      items.push({
        key: `conn:${c.id}`,
        kind: 'connection',
        actorId: other,
        action: t('is now connected with you'),
      });
    } else {
      // Not mutually confirmed. If I am the one who has not confirmed, it is an
      // incoming request for me to act on.
      const iConfirmed = c.identityA === me ? c.confirmedByA : c.confirmedByB;
      if (!iConfirmed) {
        items.push({
          key: `req:${c.id}`,
          kind: 'friend_request',
          actorId: other,
          action: t('sent you a connection request'),
        });
      }
    }
  }

  for (const r of requests) {
    const actor = r.lastMessage?.senderIdentityId ?? r.createdByIdentityId ?? r.id;
    items.push({
      key: `msg:${r.id}`,
      kind: 'message_request',
      actorId: actor,
      action: t('wants to message you'),
      at: r.lastMessage?.sentAt ?? r.createdAt,
      href: `/conversation/${r.id}`,
    });
  }

  // Newest first where we have a timestamp; timestamped items lead, the rest
  // (connections, which carry no time from the API) follow in stable order.
  items.sort((a, b) => {
    if (a.at && b.at) return new Date(b.at).getTime() - new Date(a.at).getTime();
    if (a.at) return -1;
    if (b.at) return 1;
    return 0;
  });

  return items;
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function ActivityScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [items, setItems] = useState<ActivityItem[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    try {
      if (!isRefresh) setLoading(true);
      const tok = await getToken();

      // Real signals. Each is wrapped so one failing surface does not blank the
      // whole screen.
      const [me, connections, requests] = await Promise.all([
        api.whoami(tok),
        api.listConnections(tok, true).catch(() => [] as Connection[]),
        api.listMessageRequests(tok).catch(() => [] as ConversationSummaryDto[]),
      ]);

      const built = buildActivity(me.identityId, connections, requests);
      setItems(built);
      setError(null);

      // Resolve actor names and avatars in one batch.
      const ids = Array.from(new Set(built.map((it) => it.actorId)));
      if (ids.length > 0) {
        try {
          const rows = await api.resolveChatProfiles(tok, ids);
          setProfiles((prev) => {
            const next = new Map(prev);
            for (const p of rows) next.set(p.identityId, p);
            return next;
          });
        } catch {
          // Names fall back to the identity short code; non-fatal.
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not load your activity.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);

  const onRefresh = () => {
    setRefreshing(true);
    void load(true);
  };

  const renderItem = ({ item }: { item: ActivityItem }) => {
    const profile = profiles.get(item.actorId);
    const name = (profile?.displayName || '').trim() || `${item.actorId.slice(0, 8)}`;
    const Row = (
      <View style={[styles.row, { backgroundColor: th.surface, borderColor: th.border }]}>
        <Av profile={profile} id={item.actorId} size={44} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.rowText, { color: th.ink }]} numberOfLines={3}>
            <Text style={{ fontFamily: fonts.bodyBold }}>{name}</Text>
            <Text style={{ fontFamily: fonts.body }}>{' '}{item.action}</Text>
          </Text>
          {item.at ? (
            <Text style={[styles.rowTime, { color: th.fg3 }]}>{ago(item.at)}</Text>
          ) : null}
        </View>
        <ActivityGlyph kind={item.kind} th={th} />
      </View>
    );

    if (item.href) {
      return (
        <TouchableOpacity activeOpacity={0.7} onPress={() => router.push(item.href as never)}>
          {Row}
        </TouchableOpacity>
      );
    }
    return Row;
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
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Activity log')}</Text>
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
          data={items}
          keyExtractor={(it) => it.key}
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
              <BellIcon color={th.grape} size={46} />
              <Text style={[styles.emptyTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('No activity yet')}</Text>
              <Text style={[styles.emptyBody, { color: th.fg3 }]}>
                {t('When people connect with you or send a request, it shows up here.')}
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Per-kind trailing glyph (in a soft grape circle, matching the app's badges)
// ---------------------------------------------------------------------------

function ActivityGlyph({ kind, th }: { kind: ActivityKind; th: ReturnType<typeof useTheme> }) {
  return (
    <View style={[styles.glyph, { backgroundColor: th.grapeSoft }]}>
      {kind === 'message_request' ? (
        <ChatGlyph color={th.grapeDeep} size={18} />
      ) : (
        <PersonPlusGlyph color={th.grapeDeep} size={18} />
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

function BellIcon({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <Path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </Svg>
  );
}

function PersonPlusGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <Path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
      <Path d="M19 8v6M22 11h-6" />
    </Svg>
  );
}

function ChatGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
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

  // Activity row: bordered rounded-bubble white card, avatar + text + glyph.
  // Mirrors the blocked-account row card shape in settings.tsx.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowText: { fontSize: 14.5, lineHeight: 20 },
  rowTime: { fontSize: 11.5, fontFamily: fonts.bodyMedium, marginTop: 3 },

  glyph: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },

  // Empty state, matching moments.tsx.
  empty: { alignItems: 'center', justifyContent: 'center', paddingTop: 72, gap: 12 },
  emptyTitle: { fontSize: 20 },
  emptyBody: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 40, lineHeight: 19 },
});
