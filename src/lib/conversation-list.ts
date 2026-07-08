// List model for the conversation screen: the inverted-FlatList item types (message groups, day/time
// dividers, the "unread messages" separator) and buildListItems, which groups consecutive same-sender
// messages and inserts the dividers. Extracted from app/conversation/[id].tsx (god-file split,
// 2026-06-17). Pure: identical grouping behavior to the inline version, now unit-testable in isolation.

import type { MessageDto, ChatProfileDto } from './api';
import { sameCalendarDay, dividerLabel, TIME_GAP_MS } from './conversation-format';

export interface MessageGroup {
  kind: 'group';
  id: string;
  senderId: string;
  senderProfile: ChatProfileDto | null;
  mine: boolean;
  messages: MessageDto[];
}

export interface DayDivider {
  kind: 'divider';
  id: string;
  label: string;
  isDayBoundary: boolean; // true = the day changed (counts toward the floating day header); false = an intra-day time gap
}

/** Telegram-style "Unread messages" separator, inserted just before the first unread message. */
export interface UnreadDivider {
  kind: 'unread';
  id: string;
}

export type ListItem = MessageGroup | DayDivider | UnreadDivider;

/**
 * Group consecutive same-sender messages within 60s into a MessageGroup,
 * and insert DayDividers between calendar-day boundaries.
 * Input: messages in ascending sentAt order.
 * Output: ListItem[] in ascending order (FlatList is inverted so we reverse after).
 *
 * Defensive: a single malformed message (missing sentAt or senderIdentityId) is
 * skipped rather than crashing the entire list.
 */
export function buildListItems(
  messages: MessageDto[],
  myId: string,
  profiles: Map<string, ChatProfileDto>,
  firstUnreadId?: string | null,
): ListItem[] {
  const items: ListItem[] = [];
  let lastDay: Date | null = null;
  let lastTime: number | null = null; // ms of the previous message, for Messenger-style time-gap separators
  const groups: MessageGroup[] = [];

  // We work ascending then the caller will reverse for the inverted FlatList.
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;

    // Guard: skip any message that cannot be safely rendered. A missing sentAt or
    // senderIdentityId would produce NaN dates and corrupt the grouping logic.
    // `!m` also guards a hole in the array (e.g. an undefined server response that
    // momentarily replaced an optimistic row) -- accessing m.sentAt on undefined
    // would throw inside this useMemo and blank the entire thread.
    if (!m || !m.sentAt || !m.senderIdentityId) continue;

    let d: Date;
    try {
      d = new Date(m.sentAt);
      // Invalid Date check (getTime() is NaN for bad ISO strings)
      if (isNaN(d.getTime())) continue;
    } catch {
      continue;
    }

    // Centered time separator (Messenger-style): on a new day OR after a gap of more than an hour.
    // Day-boundary separators carry the day; intra-day ones are just the time. Replaces the
    // per-message timestamp (hidden via the time styles below).
    const dt = d.getTime();
    const dayChanged = !lastDay || !sameCalendarDay(lastDay, d);
    if (dayChanged || (lastTime != null && dt - lastTime > TIME_GAP_MS)) {
      items.push({
        kind: 'divider',
        // Keyed by the adjacent message id, NOT the loop index: paging in an older history page
        // shifts every index, which changed every divider's key and forced the list to unmount
        // and remount all of them (a visible flicker at the moment the page landed).
        id: `div-${m.id}`,
        label: dividerLabel(m.sentAt, dayChanged),
        isDayBoundary: dayChanged,
      });
    }
    lastDay = d;
    lastTime = dt;

    // Telegram "Unread messages" separator, just before the first unread message. Force a fresh group
    // so the divider sits cleanly between groups rather than inside one.
    const isFirstUnread = firstUnreadId != null && m.id === firstUnreadId;
    if (isFirstUnread) {
      items.push({ kind: 'unread', id: 'unread-divider' });
    }

    const last = groups[groups.length - 1];
    const prev = last?.messages[last.messages.length - 1];
    let canGroup = false;
    if (!isFirstUnread && last && last.senderId === m.senderIdentityId && prev && prev.sentAt) {
      try {
        const prevTime = new Date(prev.sentAt).getTime();
        canGroup = !isNaN(prevTime) && d.getTime() - prevTime < 60_000;
      } catch {
        canGroup = false;
      }
    }

    if (canGroup) {
      last!.messages.push(m);
    } else {
      const g: MessageGroup = {
        kind: 'group',
        id: `grp-${m.id}`,
        senderId: m.senderIdentityId,
        senderProfile: profiles.get(m.senderIdentityId) ?? null,
        mine: m.senderIdentityId === myId,
        messages: [m],
      };
      groups.push(g);
      items.push(g);
    }
  }

  return items;
}
