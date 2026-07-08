/**
 * ForwardModal: forward one existing chat message into one or more conversations.
 *
 * Self-contained. The parent passes the message being forwarded (`source`), the
 * conversation it currently lives in (`currentConversationId`, excluded from the
 * target list), and visibility. When opened, this loads my identity (api.whoami)
 * and my conversations (api.listConversations) once, names each target (group
 * title, DM other-party display name, or "Saved messages" for a self chat), and
 * presents a transparent slide-up sheet of selectable rows. Pressing Forward
 * re-sends the message into each selected conversation using the right send
 * method for `source.type`, then calls onForwarded and closes.
 *
 * The picker UX (transparent Modal, scrim + rounded sheet, tappable rows with a
 * checkmark, selection in a Set, a Cancel + primary action footer, the inline Av
 * avatar) mirrors the "Add people" picker in app/group/[id].tsx. Loading / empty
 * states and theme usage mirror app/files/[id].tsx.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Image,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polyline } from 'react-native-svg';

import { useApiToken } from '../../src/lib/auth';
import {
  api,
  mediaUrl,
  type MessageDto,
  type ConversationSummaryDto,
  type ChatProfileDto,
  type FileRef,
} from '../../src/lib/api';
import { useTheme, fonts, radii } from '../../src/theme';
import { t } from '../../src/lib/i18n';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface ForwardModalProps {
  visible: boolean;
  source: MessageDto | null;          // the message being forwarded (forward mode)
  currentConversationId: string;      // exclude this one from the target list
  onClose: () => void;
  onForwarded?: (count: number) => void; // called with how many conversations it was sent to
  /**
   * Generic-share mode. When provided, the sheet stops being a message-forwarder and becomes a
   * conversation PICKER: it ignores `source`, includes every conversation, and the primary button
   * calls onShare with the selected conversation ids (the caller does the sending, e.g. share a
   * moment via api.sendSharedMoment). Without onShare the sheet behaves exactly as before
   * (forward `source` by its type). This keeps the existing forward usage untouched.
   */
  onShare?: (conversationIds: string[]) => Promise<void>;
  /** Sheet heading + primary-button verb. Defaults to "Forward to" / "Forward". */
  title?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Avatar fallback palette, matching app/group/[id].tsx and app/calls.tsx.
const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

/** Circular avatar with image or initial fallback. Mirrors app/group/[id].tsx `Av`. */
function Av({ profile, id, label, size = 44 }: { profile?: ChatProfileDto; id: string; label?: string; size?: number }) {
  const color = AV_COLORS[hashIndex(id, AV_COLORS.length)] ?? '#C9A0DE';
  if (profile?.avatarUrl) {
    return (
      <Image
        source={{ uri: mediaUrl(profile.avatarUrl) }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  const initial = ((label || profile?.displayName || '?')[0] ?? '?').toUpperCase();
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

/** A single forwardable target: a conversation plus the bits we render. */
interface TargetRow {
  conversationId: string;
  name: string;
  profile?: ChatProfileDto; // present for DMs so the avatar shows the other person
  isGroup: boolean;
  sortKey: string;          // lastMessage.sentAt ?? createdAt, for newest-first ordering
}

/** Build the FileRef payload defensively from a source message's payload. */
function fileRefFrom(source: MessageDto): FileRef {
  return {
    fileUrl: String(source.payload?.fileUrl ?? ''),
    name: String(source.payload?.name ?? source.body ?? 'file'),
    contentType: String(source.payload?.contentType ?? ''),
    size: Number(source.payload?.size ?? 0),
  };
}

/** Send one copy of `source` into `target`, choosing the method by message type. */
async function forwardOne(tok: string, target: string, source: MessageDto): Promise<void> {
  switch (source.type) {
    case 'text': {
      const body = source.body ?? '';
      if (body) await api.sendMessage(tok, target, body);
      return;
    }
    case 'media':
      await api.sendMediaMessage(tok, target, fileRefFrom(source));
      return;
    case 'file_share':
      await api.sendFileShareMessage(tok, target, fileRefFrom(source));
      return;
    case 'voice':
      await api.sendVoiceMessage(tok, target, fileRefFrom(source));
      return;
    case 'sticker':
      await api.sendSticker(tok, target, {
        id: String(source.payload?.stickerId ?? ''),
        slug: String(source.payload?.stickerSlug ?? ''),
        artUrl: String(source.payload?.artUrl ?? ''),
      });
      return;
    default: {
      // system / inquiry_card / listing_card are not forwardable. Fall back to the
      // text body only if there is one, otherwise skip this target silently.
      const body = source.body ?? '';
      if (body) await api.sendMessage(tok, target, body);
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ForwardModal(props: ForwardModalProps) {
  const { visible, source, currentConversationId, onClose, onForwarded, onShare, title } = props;
  // Share mode: a generic conversation picker (caller does the sending). Forward mode: the
  // original behavior (re-send `source` by its type). onShare presence is the switch.
  const shareMode = !!onShare;
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  const [rows, setRows] = useState<TargetRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load the target list once per open. Runs only while visible with a source.
  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const tok = await getToken();
      const [me, conversations] = await Promise.all([
        api.whoami(tok),
        api.listConversations(tok),
      ]);
      const myId = me.identityId;

      // Everything except the conversation the message already lives in.
      const targets = conversations.filter((c) => c.id !== currentConversationId);

      // Collect the DM other-party ids so we can resolve them all in one call.
      const dmOtherIds = new Set<string>();
      for (const c of targets) {
        if ((c.title || '').trim()) continue; // titled => group, no profile needed
        const ids = c.memberIds ?? [];
        if (ids.length <= 1) continue; // self chat => no other party
        const other = ids.find((mid) => mid !== myId);
        if (other) dmOtherIds.add(other);
      }

      let profileMap = new Map<string, ChatProfileDto>();
      if (dmOtherIds.size > 0) {
        try {
          const resolved = await api.resolveChatProfiles(tok, Array.from(dmOtherIds));
          profileMap = new Map(resolved.map((p) => [p.identityId, p]));
        } catch {
          // Names fall back to the identity short code; non-fatal.
        }
      }

      const built: TargetRow[] = targets.map((c) => buildRow(c, myId, profileMap));
      // Newest first by lastMessage.sentAt, falling back to createdAt.
      built.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

      setRows(built);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not load your conversations.'));
    } finally {
      setLoading(false);
    }
  }, [getToken, currentConversationId]);

  // Open => load and start from a clean slate. Close or a changed source resets
  // everything so the next open is fresh. `source?.id` in the deps re-runs the
  // reset (and reload) whenever the message being forwarded changes.
  useEffect(() => {
    if (visible && (source || shareMode)) {
      setSelected(new Set());
      setQuery('');
      setError(null);
      void load();
    } else {
      setRows([]);
      setSelected(new Set());
      setQuery('');
      setError(null);
      setSending(false);
      setLoading(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, source?.id, shareMode, load]);

  const toggle = useCallback((conversationId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(conversationId)) next.delete(conversationId);
      else next.add(conversationId);
      return next;
    });
  }, []);

  // Filter rows by the search box (name match, case-insensitive).
  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q));
  }, [rows, query]);

  const close = useCallback(() => {
    if (sending) return; // do not abandon an in-flight forward
    onClose();
  }, [sending, onClose]);

  const handleForward = useCallback(async () => {
    if (selected.size === 0 || sending) return;
    const targets = Array.from(selected);
    // Share mode: hand the selected conversations to the caller and let it send (e.g. a moment).
    // Forward mode needs a source; without one there is nothing to re-send.
    if (!shareMode && !source) return;
    try {
      setSending(true);
      setError(null);
      if (shareMode) {
        await onShare!(targets);
      } else {
        const tok = await getToken();
        await Promise.all(targets.map((target) => forwardOne(tok, target, source!)));
        onForwarded?.(targets.length);
      }
      setSelected(new Set());
      onClose();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : shareMode
            ? t('Could not share to those conversations.')
            : t('Could not forward this message.'),
      );
      setSending(false); // stay open so the user can retry
    }
  }, [shareMode, onShare, source, selected, sending, getToken, onForwarded, onClose]);

  const count = selected.size;
  // Primary-button verb. Forward mode says "Forward"; share mode says "Send" (the heading
  // already carries the fuller "Send to chat" context via `title`).
  const primaryVerb = shareMode ? t('Send') : t('Forward');

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
    >
      <View style={styles.modalScrim}>
        <View style={[styles.sheet, { backgroundColor: th.surface, paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.sheetHandleWrap}>
            <View style={[styles.sheetHandle, { backgroundColor: th.border }]} />
          </View>
          <Text style={[styles.sheetTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{title ?? t('Forward to')}</Text>

          {/* Search filter. Only shown once there is something worth filtering. */}
          {!loading && rows.length > 6 ? (
            <View style={[styles.search, { backgroundColor: th.surfaceSunken, borderColor: th.border }]}>
              <SearchGlyph color={th.fg3} size={16} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t('Search conversations')}
                placeholderTextColor={th.fg3}
                style={[styles.searchInput, { color: th.ink }]}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
              />
            </View>
          ) : null}

          {/* Body: loading, empty, or the selectable list. */}
          {loading ? (
            <View style={styles.bodyCenter}>
              <ActivityIndicator color={th.primary} size="small" />
            </View>
          ) : rows.length === 0 ? (
            <Text style={[styles.sheetEmpty, { color: th.fg3 }]}>
              {shareMode ? t('No conversations to share to yet.') : t('No other conversations to forward to.')}
            </Text>
          ) : (
            <ScrollView style={styles.sheetList} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {visibleRows.map((row) => {
                const isOn = selected.has(row.conversationId);
                return (
                  <TouchableOpacity
                    key={row.conversationId}
                    activeOpacity={0.7}
                    onPress={() => toggle(row.conversationId)}
                    style={styles.pickRow}
                  >
                    <Av profile={row.profile} id={row.conversationId} label={row.name} size={40} />
                    <View style={styles.pickNameWrap}>
                      <Text style={[styles.pickName, { color: th.ink }]} numberOfLines={1}>
                        {row.name}
                      </Text>
                      {row.isGroup ? (
                        <View style={styles.pickMeta}>
                          <GroupGlyph color={th.fg3} size={12} />
                          <Text style={[styles.pickMetaText, { color: th.fg3 }]}>{t('Group')}</Text>
                        </View>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.check,
                        isOn
                          ? { backgroundColor: th.grape, borderColor: th.grape }
                          : { backgroundColor: 'transparent', borderColor: th.borderStrong },
                      ]}
                    >
                      {isOn ? <CheckGlyph color="#fff" size={13} /> : null}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {/* Inline error (e.g. a failed send). Keeps the sheet open for retry. */}
          {error ? (
            <Text style={[styles.inlineError, { color: th.coral }]}>{error}</Text>
          ) : null}

          {/* Footer: Cancel + primary Forward (N). */}
          <View style={styles.sheetActions}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={close}
              style={[styles.sheetCancel, { borderColor: th.border }]}
            >
              <Text style={[styles.sheetCancelText, { color: th.fg2 }]}>{t('Cancel')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.85}
              disabled={count === 0 || sending}
              onPress={() => void handleForward()}
              style={[
                styles.sheetForward,
                { backgroundColor: th.grape, opacity: count === 0 || sending ? 0.5 : 1 },
              ]}
            >
              {sending ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.sheetForwardText}>
                  {count > 0 ? `${primaryVerb} (${count})` : primaryVerb}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Turn a conversation into a render row: name, optional DM profile, group flag. */
function buildRow(
  c: ConversationSummaryDto,
  myId: string,
  profileMap: Map<string, ChatProfileDto>,
): TargetRow {
  const sortKey = c.lastMessage?.sentAt ?? c.createdAt ?? '';
  const title = (c.title || '').trim();
  if (title) {
    return { conversationId: c.id, name: title, isGroup: true, sortKey };
  }

  const ids = c.memberIds ?? [];
  // A self-conversation (only member is me) is the Saved messages chat.
  if (ids.length <= 1) {
    return { conversationId: c.id, name: t('Saved messages'), isGroup: false, sortKey };
  }

  const otherId = ids.find((mid) => mid !== myId);
  const profile = otherId ? profileMap.get(otherId) : undefined;
  const name = (profile?.displayName || '').trim() || (otherId ? otherId.slice(0, 8) : t('Conversation'));
  return { conversationId: c.id, name, profile, isGroup: false, sortKey };
}

// ---------------------------------------------------------------------------
// Inline SVG icons (no native dep, matching the app's inline-SVG convention)
// ---------------------------------------------------------------------------

function CheckGlyph({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="20 6 9 17 4 12" />
    </Svg>
  );
}

function SearchGlyph({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3" />
    </Svg>
  );
}

function GroupGlyph({ color, size = 12 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <Path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13A4 4 0 0 1 16 11" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  // Modal sheet, mirroring app/group/[id].tsx's add-people picker.
  modalScrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: 16,
    paddingTop: 10,
    maxHeight: '80%',
  },
  sheetHandleWrap: { alignItems: 'center', paddingBottom: 8 },
  sheetHandle: { width: 40, height: 5, borderRadius: 3 },
  sheetTitle: { fontSize: 19, textAlign: 'center', marginBottom: 12 },

  // Search box.
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginBottom: 10,
  },
  searchInput: { flex: 1, fontSize: 14.5, fontFamily: fonts.body, padding: 0 },

  bodyCenter: { paddingVertical: 36, alignItems: 'center', justifyContent: 'center' },
  sheetEmpty: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingVertical: 28 },
  sheetList: { flexGrow: 0 },

  // Selectable rows.
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  pickNameWrap: { flex: 1, minWidth: 0 },
  pickName: { fontSize: 14.5, fontFamily: fonts.bodySemiBold },
  pickMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  pickMetaText: { fontSize: 11.5, fontFamily: fonts.bodyMedium },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },

  inlineError: { fontSize: 12.5, fontFamily: fonts.bodyMedium, textAlign: 'center', marginTop: 12 },

  // Footer actions.
  sheetActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  sheetCancel: {
    flex: 1,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelText: { fontSize: 14.5, fontFamily: fonts.bodyBold },
  sheetForward: {
    flex: 1,
    borderRadius: radii.pill,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetForwardText: { color: '#fff', fontSize: 14.5, fontFamily: fonts.bodyBold },
});
