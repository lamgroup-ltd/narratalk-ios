// Pure date/format and message-shape helpers for the conversation screen, extracted from
// app/conversation/[id].tsx (god-file split, 2026-06-17). No component state, no JSX, no glyphs:
// just Date/string formatting and MessageDto shape checks, so they are trivially unit-testable and
// shared by the screen. Behavior is byte-for-byte identical to the inline versions they replaced.

import { t } from './i18n';
import type { MessageDto } from './api';
import type { Theme } from '../theme';

export function formatHHMM(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours().toString().padStart(2, '0');
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

export function sameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (sameCalendarDay(d, now)) return t('Today');
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameCalendarDay(d, yesterday)) return t('Yesterday');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// A fresh centered time separator (Messenger-style) is inserted whenever messages are more than this
// far apart. The per-message timestamp is hidden, so the time context lives on these separators.
export const TIME_GAP_MS = 60 * 60 * 1000; // 1 hour

/**
 * Centered separator label (Messenger-style). At a day boundary it carries the day + time
 * ("Today 16:28", "Yesterday 16:28", "Jun 12 16:28"); for an intra-day gap it is just the time.
 */
export function dividerLabel(iso: string, isDayBoundary: boolean): string {
  const time = formatHHMM(iso);
  if (!isDayBoundary) return time;
  const d = new Date(iso);
  const now = new Date();
  if (sameCalendarDay(d, now)) return `${t('Today')} ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameCalendarDay(d, yesterday)) return `${t('Yesterday')} ${time}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`;
}

/**
 * Presence label for the 1:1 conversation header. Activity within the last 90s reads as
 * "Active now"; older becomes "last seen today/yesterday/<date> at HH:MM". A missing or invalid
 * timestamp (the backend has not populated last-seen yet) optimistically shows "Active now", so
 * the header never shows a broken or empty state before presence tracking ships.
 */
export function formatPresence(lastSeenAt?: string): string {
  if (!lastSeenAt) return t('Active now');
  const d = new Date(lastSeenAt);
  const then = d.getTime();
  if (!Number.isFinite(then)) return t('Active now');
  const now = new Date();
  if (now.getTime() - then < 90_000) return t('Active now');
  const time = formatHHMM(lastSeenAt);
  if (sameCalendarDay(d, now)) return `${t('last seen today at')} ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameCalendarDay(d, yesterday)) return `${t('last seen yesterday at')} ${time}`;
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${t('last seen')} ${date} ${t('at')} ${time}`;
}

export function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase();
}

export function msgSnippet(m: MessageDto): string {
  if (m.type === 'media') return t('Image');
  if (m.type === 'voice') return t('Voice message');
  if (m.type === 'file_share') return t('File');
  if (m.type === 'sticker') return t('Sticker');
  return (m.body ?? '').trim().slice(0, 60) || t('a message');
}

// A message can be forwarded when it carries content we can re-send: text with a
// body, or a media/voice/file/sticker that already has its uploaded reference in
// payload. System and card messages are not forwardable.
export function isForwardable(m: MessageDto): boolean {
  if (m.type === 'text') return !!(m.body ?? '').trim();
  if (m.type === 'media' || m.type === 'voice' || m.type === 'file_share') {
    return !!(m.payload?.fileUrl as string | undefined);
  }
  if (m.type === 'sticker') return !!(m.payload?.artUrl as string | undefined);
  return false;
}

export function isPhotoMsg(m: MessageDto): boolean {
  if (m.type !== 'media') return false;
  const url = m.payload?.fileUrl as string | undefined;
  const ct = m.payload?.contentType as string | undefined;
  return !!(
    ct?.startsWith('image/') ||
    url?.startsWith('file://') ||
    /\.(jpe?g|png|gif|webp|heic)$/i.test(url ?? '')
  );
}

// ITEM 16 (album): the url of a message that is an ALBUM-eligible photo, or null.
// Stricter than isPhotoMsg on purpose: it must have a real url AND must not look like
// a video (a local file:// video would otherwise sneak past isPhotoMsg). Anything that
// returns null is never folded into an album; it renders as its own bubble.
export function albumPhotoUrlOf(m: MessageDto): string | null {
  if (m.type !== 'media' || m.deleted) return null;
  const url = m.payload?.fileUrl as string | undefined;
  if (!url) return null;
  const ct = (m.payload?.contentType as string | undefined) ?? '';
  const name = (m.payload?.name as string | undefined) ?? '';
  if (ct.startsWith('video/') || /\.(mp4|mov|m4v|webm|qt|3gp)$/i.test(url) || /\.(mp4|mov|m4v|webm|qt|3gp)$/i.test(name)) {
    return null;
  }
  const looksImage =
    ct.startsWith('image/') ||
    url.startsWith('file://') ||
    /\.(jpe?g|png|gif|webp|heic)$/i.test(url) ||
    /\.(jpe?g|png|gif|webp|heic)$/i.test(name);
  return looksImage ? url : null;
}

/** A render run within a group: either an album (>= 2 consecutive photos) or one ordinary
 *  message (carrying its original index in gMsgs so the run-position math stays correct). */
export type AlbumSegment =
  | { kind: 'album'; items: MessageDto[]; start: number; end: number }
  | { kind: 'single'; message: MessageDto; index: number };

/**
 * Split a group's messages (newest-first, as gMsgs is) into render runs. A maximal run of
 * 2+ consecutive album-eligible photos collapses into one 'album' segment; everything else
 * (text, video, file, sticker, a lone photo) stays a 'single'. Order is preserved.
 *
 * Defensive by construction: only photos with a resolvable url group, runs of length 1 stay
 * single, and any non-photo immediately breaks the run. A malformed payload therefore renders
 * as an individual bubble (which has its own loading/broken fallback) rather than crashing or
 * blanking the album.
 */
export function buildAlbumSegments(gMsgs: MessageDto[]): AlbumSegment[] {
  const segments: AlbumSegment[] = [];
  let i = 0;
  while (i < gMsgs.length) {
    const here = gMsgs[i]!;
    if (albumPhotoUrlOf(here)) {
      let j = i;
      while (j < gMsgs.length && albumPhotoUrlOf(gMsgs[j]!)) j++;
      const runLen = j - i;
      if (runLen >= 2) {
        segments.push({ kind: 'album', items: gMsgs.slice(i, j), start: i, end: j - 1 });
        i = j;
        continue;
      }
    }
    segments.push({ kind: 'single', message: here, index: i });
    i++;
  }
  return segments;
}

// --- Bubble run geometry: per-corner radii so a column of same-sender bubbles reads as one shape.

export type RunPos = 'single' | 'first' | 'middle' | 'last';

/**
 * Per-corner radii so a run of same-sender bubbles connects into one column.
 * OUTER corners stay round (RUN_OUTER); INNER corners where bubbles touch
 * collapse (RUN_INNER); the tail pointer (RUN_TAIL) appears only on the bottom
 * (newest) bubble. For 'mine' the tail is bottom-right; for 'theirs' bottom-left.
 */
const RUN_OUTER = 22;
const RUN_INNER = 6;
const RUN_TAIL = 7;
export function bubbleRunRadii(
  mine: boolean,
  pos: RunPos,
): {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomLeftRadius: number;
  borderBottomRightRadius: number;
} {
  // Single bubble: the original full shape (TL/TR round, tail on the sender's
  // bottom corner, the opposite bottom corner round).
  if (pos === 'single') {
    return {
      borderTopLeftRadius: RUN_OUTER,
      borderTopRightRadius: RUN_OUTER,
      borderBottomLeftRadius: mine ? RUN_OUTER : RUN_TAIL,
      borderBottomRightRadius: mine ? RUN_TAIL : RUN_OUTER,
    };
  }
  // The side that hugs the column edge (the sender's side) keeps its inner corners
  // tight all the way down; the outer side stays round except where it touches a
  // neighbor. We collapse the corners that face an adjacent bubble.
  const top = pos === 'first';
  const bottom = pos === 'last';
  if (mine) {
    // Mine sits on the right: the right edge is the "spine".
    return {
      borderTopLeftRadius: top ? RUN_OUTER : RUN_INNER,
      borderTopRightRadius: top ? RUN_OUTER : RUN_INNER,
      borderBottomLeftRadius: bottom ? RUN_OUTER : RUN_INNER,
      borderBottomRightRadius: bottom ? RUN_TAIL : RUN_INNER,
    };
  }
  // Theirs sits on the left: the left edge is the "spine".
  return {
    borderTopLeftRadius: top ? RUN_OUTER : RUN_INNER,
    borderTopRightRadius: top ? RUN_OUTER : RUN_INNER,
    borderBottomLeftRadius: bottom ? RUN_TAIL : RUN_INNER,
    borderBottomRightRadius: bottom ? RUN_OUTER : RUN_INNER,
  };
}

// --- Misc format helpers: media duration (mm:ss), file size, and the content-card color mapping.

export function formatDuration(secs: number): string {
  const m = Math.floor(secs / 60).toString().padStart(2, '0');
  const s = Math.floor(secs % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function contentCardColors(mine: boolean, theme: Theme) {
  return {
    bar: mine ? theme.sunDeep : theme.grape,
    bg: mine ? 'rgba(74,58,85,0.10)' : theme.grapeSoft,
    label: mine ? theme.sunDeep : theme.grapeDeep,
    body: mine ? theme.inkSoft : theme.fg2,
    tile: mine ? 'rgba(74,58,85,0.16)' : theme.surfaceSunken,
  };
}

// Sticker slugs map to a Unicode emoji so the picker and thread render even when artUrl is
// unavailable (free V1 packs are emoji-based). Mirrors emojiFor() in the web MessagesPanel. Shared by
// the sticker message bubble and the StickerPicker.
export function emojiFor(slug: string): string {
  const map: Record<string, string> = {
    cheers: '🥂',
    heart: '💛',
    happy_tears: '🥹',
    clapping: '👏',
    camera_ready: '📸',
    lets_dance: '💃',
    on_my_way: '🏃',
    here_we_go: '🎉',
  };
  return map[slug] ?? '✨';
}
