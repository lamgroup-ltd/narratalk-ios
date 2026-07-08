/**
 * ChatRow -- one row in the chat list. Matches the web `.crow` (design.css
 * ~464-483) and `ConversationRow` (apps/narratalk-web/src/panels/
 * ConversationsPanel.tsx ~372-466).
 *
 * Layout: md squircle Avatar (40px) + mid column. Top row = name (Manrope
 * 800/15 ink), optional group-count `.ppl` pill (grape on grapeSoft, 800/10,
 * tracked), and the time (11/600 fg-3) pushed right. Preview row = mint globe
 * icon + preview text (13/fg-2) with a bold "You: " / "Name: " sender prefix,
 * then a coral unread badge (min 22, h 22, r 11, white 800/11). Row padding
 * 11x10, radii.lg corners, gap 12. Pressed state tints surfaceSunken.
 *
 * All the chat-list business logic from the previous ConvoRow is preserved:
 * request rows, saved-messages override, member-name resolution, sticker
 * preview, unread badge, long-press.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useTheme, fonts, radii, warmShadows } from '../theme';
import { listTimestamp } from '../lib/time';
import { t } from '../lib/i18n';
import { Avatar } from './Avatar';
import type { ConversationSummaryDto, ChatProfileDto } from '../lib/api';

interface ChatRowProps {
  item: ConversationSummaryDto;
  myId: string | null;
  profiles: Map<string, ChatProfileDto>;
  isRequest?: boolean;
  isSaved?: boolean;
  onPress: () => void;
  onLongPress: () => void;
}

function ChatRowInner({
  item,
  myId,
  profiles,
  isRequest = false,
  isSaved = false,
  onPress,
  onLongPress,
}: ChatRowProps) {
  const theme = useTheme();

  // Muted when the mute expiry is in the future. Push is suppressed server-side (push.ts); this is the
  // at-a-glance list indicator so a silenced chat is recognizable. 2999 = "Always" from the menu.
  const isMuted = !!(item.mutedUntil && new Date(item.mutedUntil).getTime() > Date.now());

  const otherIds = (item.memberIds ?? []).filter((id) => id !== myId);
  const otherProfile = otherIds.length === 1 ? profiles.get(otherIds[0] ?? '') : undefined;
  // Untitled group: name it from its members (Messenger style), mirroring the web `derivedTitle`:
  // first names, up to 3, with "+N" for the rest. Falls through to the generic word "Conversation"
  // only if no member profile has resolved yet.
  const groupFirstNames = otherIds
    .map((id) => profiles.get(id)?.displayName?.split(' ')[0])
    .filter((n): n is string => !!n && n.trim().length > 0)
    .slice(0, 3);
  const groupName =
    groupFirstNames.length === 0
      ? ''
      : groupFirstNames.length === otherIds.length
        ? groupFirstNames.join(', ')
        : `${groupFirstNames.join(', ')} +${otherIds.length - groupFirstNames.length}`;
  // Last resort before the generic word: if no member profile has resolved (e.g. a group whose
  // members are not in the resolved map), show who last spoke, the same name the preview shows.
  const lastSenderId = item.lastMessage?.senderIdentityId;
  const lastSenderName =
    lastSenderId && lastSenderId !== myId ? (profiles.get(lastSenderId)?.displayName ?? '').trim() : '';

  const name = isSaved
    ? t('Saved messages')
    : item.title || otherProfile?.displayName || groupName || lastSenderName || t('Conversation');

  // Avatar visuals: saved -> star on grape, request -> grape, else the brand
  // color (or the resolved 1:1 partner avatar image when we have one).
  const avatarInitial = isSaved ? '★' : name.trim().slice(0, 1).toUpperCase();
  const avatarColor = isSaved ? theme.grape : isRequest ? theme.grape : theme.primary;
  const avatarUri = !isSaved && !isRequest ? otherProfile?.avatarUrl : undefined;

  const unread = isRequest ? 0 : item.unreadCount ?? 0;
  const isGroup = item.type === 'group' && !isSaved;
  const memberCount = (item.memberIds ?? []).length;

  // Preview text + an optional leading type glyph, WhatsApp/Telegram style.
  // Media / voice / file messages store the raw upload filename as their body, so show a friendly
  // label (and a small glyph) instead of an opaque filename (e.g. a UUID.jpg) in the list.
  // Emoji glyphs keep this dependency-free and match the conversation screen's 📷 / 📎 previews.
  const { previewGlyph, preview } = (() => {
    if (isRequest) return { previewGlyph: '', preview: t('Sent you a message request') };
    const lm = item.lastMessage;
    if (!lm) return { previewGlyph: '', preview: t('No messages yet') };
    if (lm.type === 'media') return { previewGlyph: '📷', preview: t('Photo') };
    if (lm.type === 'voice') return { previewGlyph: '🎤', preview: t('Voice message') };
    if (lm.type === 'file_share') return { previewGlyph: '📎', preview: lm.body || t('File') };
    if (lm.type === 'sticker') return { previewGlyph: '', preview: t('Sticker') };
    return { previewGlyph: '', preview: lm.body || t('No messages yet') };
  })();

  // Bold sender prefix ("You: " / "First: ") like the web. Mine -> "You";
  // someone else -> their first name; requests carry no prefix.
  const lastSender = item.lastMessage?.senderIdentityId;
  const senderName = isRequest
    ? null
    : lastSender && lastSender !== myId
    ? (profiles.get(lastSender)?.displayName ?? '').split(' ')[0] || null
    : item.lastMessage
    ? t('You')
    : null;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? theme.surfaceSunken : theme.surface },
      ]}
    >
      <Avatar color={avatarColor} initial={avatarInitial} uri={avatarUri} size={40} />

      <View style={styles.mid}>
        <View style={styles.topRow}>
          <Text style={[styles.name, { color: theme.ink }]} numberOfLines={1}>
            {name}
          </Text>

          {isRequest ? (
            <View style={[styles.groupPill, { backgroundColor: theme.grapeSoft }]}>
              <Text style={[styles.groupPillText, { color: theme.grape }]}>{t('request')}</Text>
            </View>
          ) : isGroup && memberCount > 0 ? (
            <View style={[styles.groupPill, { backgroundColor: theme.grapeSoft }]}>
              <Text style={[styles.groupPillText, { color: theme.grape }]}>{memberCount}</Text>
            </View>
          ) : null}

          {isMuted ? (
            <Text style={styles.mutedGlyph} accessibilityLabel={t('Muted')}>
              🔕
            </Text>
          ) : null}

          {!isRequest && item.lastMessage?.sentAt ? (
            // Unread rows get an accent-tinted, slightly heavier time; read rows stay fg-3.
            <Text
              style={[
                styles.time,
                unread > 0
                  ? { color: theme.grape, fontFamily: fonts.bodyExtraBold }
                  : { color: theme.fg3 },
              ]}
            >
              {listTimestamp(item.lastMessage.sentAt)}
            </Text>
          ) : null}
        </View>

        <View style={styles.previewRow}>
          {/* Leading 13px slot: the message-type glyph (📷 / 🎤 / 📎). One owner for
              this slot, replacing the old unconditional translation globe. Tinted
              fg-3 for read rows, accent for unread. */}
          {previewGlyph ? (
            <Text style={[styles.previewGlyph, { color: unread > 0 ? theme.grape : theme.fg3 }]}>
              {previewGlyph}
            </Text>
          ) : null}
          {/* Unread preview: bold + high-contrast ink. Read: normal weight, fg-2. */}
          <Text
            style={[
              styles.preview,
              unread > 0
                ? { color: theme.ink, fontFamily: fonts.bodyExtraBold }
                : { color: theme.fg2 },
            ]}
            numberOfLines={1}
          >
            {senderName ? <Text style={styles.senderPrefix}>{senderName}: </Text> : null}
            {preview}
          </Text>
          {unread > 0 && (
            <View style={[styles.badge, { backgroundColor: theme.coral }]}>
              <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

/**
 * Memoized: the chats list re-renders on every realtime notify (an unread patch on ONE row),
 * and rows arrive with identity-stable item/profiles for everything untouched, so memo lets
 * the other N-1 rows (and their date parsing / name derivation) bail out entirely.
 */
export const ChatRow = React.memo(ChatRowInner);

const styles = StyleSheet.create({
  // .crow: padding 11x10 on mobile, gap 12, radii.lg corners. A faint warm
  // contact shadow lifts the row gently off the gradient background (not a
  // heavy card). Surface fill is applied inline so the lift is visible.
  row: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: radii.lg,
    ...warmShadows.lift,
  },
  mid: { flex: 1, minWidth: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // .crow .name: Manrope 800 / 15 / ink.
  name: { fontFamily: fonts.bodyExtraBold, fontSize: 15, flexShrink: 1 },
  // .crow .time: 11 / 600 / fg-3, pushed to the right edge.
  time: { fontFamily: fonts.bodySemiBold, fontSize: 11, marginLeft: 'auto' },
  // .crow .ppl: grape on grape-soft, 800 / 10, tracked, pill.
  groupPill: {
    height: 18,
    minWidth: 18,
    paddingHorizontal: 7,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupPillText: { fontFamily: fonts.bodyExtraBold, fontSize: 10, letterSpacing: 0.4 },
  // Muted bell: small, dimmed, sits just after the name. flexShrink 0 so it is never squeezed.
  mutedGlyph: { fontSize: 12, flexShrink: 0, opacity: 0.6 },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  // Leading message-type glyph (📷 / 🎤 / 📎): ~13px, sits inline before the
  // preview text. flexShrink 0 so it never gets squeezed by a long preview.
  previewGlyph: { fontSize: 13, flexShrink: 0 },
  // .crow .preview .txt: 13 / fg-2.
  preview: { fontFamily: fonts.body, fontSize: 13, flex: 1 },
  // Bold sender prefix (700, fg-2 inherited from .preview color).
  senderPrefix: { fontFamily: fonts.bodyBold },
  // .crow .badge: coral, white 800 / 11, min 22 / h 22 / r 11.
  badge: {
    height: 22,
    minWidth: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  badgeText: { color: '#fff', fontSize: 11, fontFamily: fonts.bodyExtraBold },
});
