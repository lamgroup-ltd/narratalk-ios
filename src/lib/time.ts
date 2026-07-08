export function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Midnight (local) at the start of the given date. */
function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Chat-list timestamp, WhatsApp/Telegram style:
 *  - today      -> clock time, e.g. "3:42 PM"
 *  - yesterday  -> "Yesterday"
 *  - last 7 days-> weekday name, e.g. "Monday"
 *  - older      -> short date, e.g. "Jun 3"
 * `relativeTime` (now / Xm / Xh / Xd) is left untouched for its other callers.
 */
export function listTimestamp(iso: string): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';

  const now = new Date();
  const dayMs = 86400000;
  const daysApart = Math.round((startOfDay(now) - startOfDay(then)) / dayMs);

  if (daysApart <= 0) {
    // Today: clock time like "3:42 PM" (no leading zero on the hour).
    let h = then.getHours();
    const m = then.getMinutes();
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}:${m < 10 ? '0' : ''}${m} ${ampm}`;
  }
  if (daysApart === 1) return 'Yesterday';
  if (daysApart < 7) return WEEKDAYS[then.getDay()] ?? '';
  // Older: "Jun 3".
  return `${MONTHS[then.getMonth()] ?? ''} ${then.getDate()}`;
}
