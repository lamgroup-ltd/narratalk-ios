/**
 * Conversation thread screen -- web parity set.
 *
 * Features shipped in this version:
 *   1. Message reactions (long-press emoji row, reaction chips)
 *   2. Edit message (long-press menu on own messages)
 *   3. Delete message (long-press menu on own messages)
 *   4. Reply-to / quote (long-press menu, chip above composer, quoted bubble)
 *   5. Day-divider headers (Today / Yesterday / date)
 *   6. Consecutive-message grouping (avatar once, tighter spacing)
 *   7. Jump-to-latest button (with unread badge)
 *   8. Auto-translate pill in header (toggle live)
 *   9. Verification badge in header
 *  10. Full-screen image viewer (tap to open, tap to close)
 *  11. Overflow menu (...) in header: Block/Unblock + Report (mirrors web ConversationActionsMenu)
 *  12. Message-request banner: Accept / Decline / Block (mirrors web RequestBanner)
 *  13. WhatsApp-style swipe-to-reply gesture (RNGH Pan + Reanimated)
 */
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  KeyboardAvoidingView,
  Keyboard,
  ActivityIndicator,
  StyleSheet,
  Platform,
  Image,
  Alert,
  Modal,
  Vibration,
  Linking,
  Pressable,
  ScrollView,
  Dimensions,
  Share,
  AppState,
} from 'react-native';
import type { ViewToken, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  interpolate,
  Extrapolation,
  runOnJS,
} from 'react-native-reanimated';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  useAudioRecorder,
  useAudioPlayer,
  useAudioPlayerStatus,
  requestRecordingPermissionsAsync,
  RecordingPresets,
  setAudioModeAsync,
} from 'expo-audio';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import {
  api,
  type MessageDto,
  type ConversationSummaryDto,
  type ChatPreferencesDto,
  type FileRef,
  type ChatProfileDto,
  type ReportReason,
  type Sticker,
  type AddressTerm,
  type StoryReplyRef,
  type SharedMomentRef,
  mediaUrl as abs,
  isRateLimitError,
} from '../../src/lib/api';
import { lookupLocalTelexCorrection, syncTelexPack } from '../../src/lib/translation-packs';
// expo-image for the message-list photo hot path (build 24): decode at rendered size,
// memory-disk cache. Aliased because this file still uses the RN Image elsewhere.
import { Image as ExpoImage } from 'expo-image';
import { ProfileViewModal } from '../../src/components/ProfileViewModal';
import { RelationshipPicker } from '../../src/components/RelationshipPicker';
import { ConversationDeepMindSheet } from '../../src/components/ConversationDeepMindSheet';
import { ConversationMediaSheet } from '../../src/components/ConversationMediaSheet';
import { WallpaperSheet } from '../../src/components/WallpaperSheet';
import { getWallpaper, setWallpaper, wallpaperColor } from '../../src/lib/wallpaper';
import { ReportSheet } from '../../src/components/ReportSheet';
import { StickerPicker } from '../../src/components/StickerPicker';
import {
  formatHHMM,
  sameCalendarDay,
  dayLabel,
  dividerLabel,
  formatPresence,
  initials,
  msgSnippet,
  isForwardable,
  isPhotoMsg,
  albumPhotoUrlOf,
  buildAlbumSegments,
  TIME_GAP_MS,
  bubbleRunRadii,
  formatDuration,
  formatBytes,
  contentCardColors,
  emojiFor,
  type AlbumSegment,
  type RunPos,
} from '../../src/lib/conversation-format';
import {
  buildListItems,
  type MessageGroup,
  type ListItem,
} from '../../src/lib/conversation-list';
import { getCachedChatListSync } from '../../src/lib/convo-cache';
import { NaraFab, NaraSheet } from '../../src/components/NaraSheet';
import { AttentionBarImperative, type AttentionBarHandle } from '../../src/components/AttentionBar';
import { subscribeToConversation, type RealtimeEvent } from '../../src/lib/realtime';
import { playTone } from '../../src/lib/tones';
import { getOutboundPreview, loadOutboundPreview } from '../../src/lib/prefs';
import { translateInbound, recordSignal, prepareCorrectionForSharing, languageLabel, type InboundTranslation } from '../../src/lib/translation';
import { getCachedMessagesSync, getCachedMessagesAsync, setCachedMessages, removeCachedMessages, takeInflightMessages } from '../../src/lib/message-cache';
import {
  languageHasRelationalAddress,
  RELATIONSHIP_PICKER_ENABLED,
  isTranslationDisplayMode,
  translationDisplayKey,
  type TranslationDisplayMode,
} from '@narratalk/domain';
import { useApiToken } from '../../src/lib/auth';
import { useTheme, type Theme, fonts, spacing, radii, shadows } from '../../src/theme';
import { GlobeIcon } from '../../src/components/icons';
import { Avatar } from '../../src/components/Avatar';
import { t } from '../../src/lib/i18n';
import ForwardModal from '../components/ForwardModal';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Pure date/format + message-shape helpers (formatHHMM, dayLabel, dividerLabel, formatPresence,
// msgSnippet, isForwardable, isPhotoMsg, albumPhotoUrlOf, buildAlbumSegments, etc.) moved to
// src/lib/conversation-format.ts (god-file split, 2026-06-17). Imported at the top of this file.

// --- Composer ("type bar") icon glyphs ---
function PlusGlyph({ color }: { color: string }) {
  return (
    <Svg width={23} height={23} viewBox="0 0 24 24" fill="none">
      <Path d="M12 5v14M5 12h14" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}
function CameraGlyph({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Circle cx={12} cy={13} r={3.6} stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}
function ImageGlyph({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={3} width={18} height={18} rx={3} stroke={color} strokeWidth={1.8} />
      <Circle cx={8.5} cy={9} r={1.6} stroke={color} strokeWidth={1.6} />
      <Path d="M21 15.5 16 11l-8 7.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
function SmileyGlyph({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={1.9} />
      <Path d="M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
function MicGlyph({ color }: { color: string }) {
  return (
    <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
      <Path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
function ThumbsUpGlyph({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3Z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M7 11 11.3 2.6a2.1 2.1 0 0 1 2 3l-1 3.4h4.8a2 2 0 0 1 2 2.4l-1.4 6a2 2 0 0 1-2 1.6H7" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
function SendGlyph() {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
      <Path d="m4 11 16-7-7 16-2-6-7-3Z" stroke="#fff" strokeWidth={2.1} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}

/**
 * ITEM 24: tiny delivery-status glyph shown next to the timestamp on OUTGOING bubbles only.
 *   status 'sending' -> a clock (the message is still optimistic, id starts with 'temp-')
 *   status 'sent'    -> a single check (a real server id came back)
 *   status 'read'    -> a double check (the optional readByOther flag is true; backend may light
 *                       this up later, otherwise it stays single-check today)
 * Rendered at ~12px to sit on the 10.5px timestamp baseline without changing the bubble height,
 * tinted to match the timestamp (passed in via `color`). No fill, hairline strokes, so it reads
 * as a subtle meta glyph and never as a heavy icon.
 */
function StatusTick({ status, color }: { status: 'sending' | 'sent' | 'read' | 'failed'; color: string }) {
  if (status === 'failed') {
    // Send failed: a red "!" so the user knows it did not go through. The bubble is tappable to retry.
    return (
      <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
        <Circle cx={12} cy={12} r={9} stroke="#E5484D" strokeWidth={1.8} />
        <Path d="M12 7.5v5" stroke="#E5484D" strokeWidth={1.8} strokeLinecap="round" />
        <Circle cx={12} cy={16} r={1.1} fill="#E5484D" />
      </Svg>
    );
  }
  if (status === 'sending') {
    return (
      <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
        <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={1.8} />
        <Path d="M12 7.5V12l3 2" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    );
  }
  if (status === 'read') {
    return (
      <Svg width={16} height={12} viewBox="0 0 28 24" fill="none">
        <Path d="M2 12.5 7 18l9.5-12" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M11 18l1.5 1.6L22 7.5" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    );
  }
  return (
    <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
      <Path d="M4 12.5 9.5 18 20 5.5" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** ITEM 24: pick the status of an outgoing message from its id + optional read flag. */
function outgoingStatus(m: MessageDto): 'sending' | 'sent' | 'read' | 'failed' {
  if (m.failed) return 'failed';
  if (m.id.startsWith('temp-')) return 'sending';
  if (m.readByOther) return 'read';
  return 'sent';
}

// Emoji set for the long-press reaction row -- mirrors the web REACTION_EMOJIS.
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

// emojiFor moved to src/lib/conversation-format.ts (shared with StickerPicker; god-file split).

// URL detector for in-bubble linkification. http/https only (we never auto-open other
// schemes from message text). Used by linkify() below.
const URL_RE = /(https?:\/\/[^\s]+)/gi;

/**
 * Split a message body into plain text and tappable links. Returns an array of strings and
 * <Text> link nodes suitable for nesting inside the bubble <Text>. A pressed link opens in
 * the system browser; because the link node has its own onPress, the tap is consumed before
 * it can reach the bubble's tap-to-toggle-translation handler. Falls back to the raw string
 * when there is no URL, so normal text is untouched.
 */
function linkify(text: string, linkColor: string): React.ReactNode {
  if (!text || !URL_RE.test(text)) return text;
  // Reset lastIndex: URL_RE is global, so test() above advanced it.
  URL_RE.lastIndex = 0;
  const parts = text.split(URL_RE);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      // Trim a trailing ) . , so "(see https://a.com)." opens the bare URL.
      const trailing = part.match(/[).,!?]+$/)?.[0] ?? '';
      const href = trailing ? part.slice(0, part.length - trailing.length) : part;
      return (
        <React.Fragment key={i}>
          <Text
            style={{ color: linkColor, textDecorationLine: 'underline' }}
            onPress={() => { Linking.openURL(href).catch(() => {}); }}
            suppressHighlighting
          >
            {href}
          </Text>
          {trailing}
        </React.Fragment>
      );
    }
    return part;
  });
}

/** Small circled mark for a "fix translation" result: a green check when NarraLanguage confirmed
 *  the correction was cached, a red X when it did not go through. */
function FixStatusMark({ ok }: { ok: boolean }) {
  const color = ok ? '#2e9e6b' : '#d64545';
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={10} stroke={color} strokeWidth={2} />
      {ok ? (
        <Path d="M7.5 12.5l3 3 6-6.5" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <Path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      )}
    </Svg>
  );
}

// Emoji-only detection for the "jumbo emoji" treatment (Item 19). Matches a body made up of
// only emoji (plus variation selectors, ZWJ, skin-tone modifiers, regional indicators) and
// whitespace. Used to render 1 to 3 emoji large and borderless, like a sticker.
const EMOJI_ONLY_RE =
  /^(?:[‍️⃣\s]|[☀-➿]|[\u{1F000}-\u{1FAFF}]|[\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]|[#*0-9]️⃣)+$/u;
// Count emoji clusters so we only jumbo-ize 1 to 3 of them (a long emoji wall stays normal).
function emojiClusterCount(text: string): number {
  const matches = text.match(/(?:[☀-➿]|[\u{1F000}-\u{1FAFF}]|[\u{1F1E6}-\u{1F1FF}])[️⃣‍\u{1F3FB}-\u{1F3FF}]*/gu);
  return matches ? matches.length : 0;
}
function isJumboEmoji(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (!EMOJI_ONLY_RE.test(trimmed)) return false;
  const n = emojiClusterCount(trimmed);
  return n >= 1 && n <= 3;
}

// Sticker constants (RECENT_STICKERS_KEY, MAX_RECENT_STICKERS), packGlyph, and the grid sizing moved to
// src/components/StickerPicker.tsx (god-file split, 2026-06-17).

// Report reason options -- mirrors web ConversationActionsMenu REPORT_REASONS exactly.
// Languages whose typed input is telex/diacritic-corrected before send so the recipient sees proper
// text, not raw ASCII (Vietnamese at launch; extend as NarraLanguage adds telex languages).
const TELEX_LANGUAGES = new Set(['vi']);

// REPORT_REASONS moved to src/components/ReportSheet.tsx (god-file split, 2026-06-17).

/** Optimistically flip MY reaction for an emoji on a message. */
function applyMyReaction(
  reactions: MessageDto['reactions'],
  emoji: string,
): NonNullable<MessageDto['reactions']> {
  const list = (reactions ?? []).map((r) => ({ ...r }));
  const existing = list.find((r) => r.emoji === emoji);
  if (existing) {
    existing.count += existing.mine ? -1 : 1;
    existing.mine = !existing.mine;
  } else {
    list.push({ emoji, count: 1, mine: true });
  }
  return list.filter((r) => r.count > 0).sort((a, b) => b.count - a.count);
}

/** Apply another member's reaction from realtime without touching my own mine flag. */
function applyOtherReaction(
  reactions: MessageDto['reactions'],
  emoji: string,
  added: boolean,
): NonNullable<MessageDto['reactions']> {
  const list = (reactions ?? []).map((r) => ({ ...r }));
  const existing = list.find((r) => r.emoji === emoji);
  if (added) {
    if (existing) existing.count += 1;
    else list.push({ emoji, count: 1, mine: false });
  } else if (existing) {
    existing.count -= 1;
  }
  return list.filter((r) => r.count > 0).sort((a, b) => b.count - a.count);
}

/** Badge label for a verification tier. Mirrors web VerifiedBadge logic. */
function verificationBadge(tier: string): string {
  switch (tier) {
    case 'official': return '✓';
    case 'business': return '✓';
    case 'vendor': return '✓';
    case 'professional': return '✓';
    case 'individual': return '✓';
    default: return '';
  }
}

// ---------------------------------------------------------------------------
// Swipe gesture constants
// ---------------------------------------------------------------------------

/** How far the user needs to drag to trigger a reply. */
const SWIPE_THRESHOLD = 64;
/** Maximum translation the bubble travels (soft cap with spring). */
const SWIPE_MAX = 80;

// ---------------------------------------------------------------------------
// SwipeableMessage component
// ---------------------------------------------------------------------------

interface SwipeableMessageProps {
  children: React.ReactNode;
  mine: boolean;
  onTrigger: () => void;
  theme: Theme;
}

function SwipeableMessage({ children, mine: _mine, onTrigger, theme }: SwipeableMessageProps) {
  const translateX = useSharedValue(0);
  const arrowOpacity = useSharedValue(0);
  const arrowScale = useSharedValue(0.5);
  // Shared value so the worklet on the UI thread can read/write it without JS bridge calls.
  const triggered = useSharedValue(0);

  function triggerReply() {
    // Taptic-engine tap at the commit point (the WhatsApp feel), not the basic Vibration buzz.
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onTrigger();
  }

  const pan = Gesture.Pan()
    // Activate only for rightward drags (start = 10 = minimum rightward px before activating).
    // failOffsetY prevents activation when the user is clearly scrolling vertically.
    .activeOffsetX([10, Number.MAX_SAFE_INTEGER])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      // Allow rightward drag only (swipe right = reply for both mine and theirs, like WhatsApp)
      const dx = Math.max(0, e.translationX);
      // Soft resistance past threshold: sqrt-based damping
      const clamped = dx < SWIPE_MAX
        ? dx
        : SWIPE_MAX + Math.sqrt(dx - SWIPE_MAX) * 2;
      translateX.value = Math.min(clamped, SWIPE_MAX + 20);

      // Reveal arrow as the bubble moves
      const progress = Math.min(dx / SWIPE_THRESHOLD, 1);
      arrowOpacity.value = progress;
      arrowScale.value = interpolate(progress, [0, 0.6, 1], [0.4, 0.85, 1], Extrapolation.CLAMP);

      // Trigger once when crossing the threshold (shared value safe on UI thread)
      if (dx >= SWIPE_THRESHOLD && triggered.value === 0) {
        triggered.value = 1;
        runOnJS(triggerReply)();
      }
    })
    .onEnd(() => {
      triggered.value = 0;
      translateX.value = withSpring(0, { damping: 20, stiffness: 280, mass: 0.8 });
      arrowOpacity.value = withTiming(0, { duration: 180 });
      arrowScale.value = withTiming(0.4, { duration: 180 });
    });

  const bubbleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const arrowStyle = useAnimatedStyle(() => ({
    opacity: arrowOpacity.value,
    transform: [{ scale: arrowScale.value }],
  }));

  return (
    <View style={swipeableStyles.container}>
      {/* Reply-arrow icon that appears in the gutter while swiping */}
      <Animated.View style={[swipeableStyles.arrowWrap, arrowStyle]}>
        <View style={[swipeableStyles.arrowCircle, { backgroundColor: theme.surfaceSunken }]}>
          <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
            <Path d="M9 14 4 9l5-5" stroke={theme.primary} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
            <Path d="M4 9h10a6 6 0 0 1 6 6v1" stroke={theme.primary} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={bubbleStyle}>
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}


const swipeableStyles = StyleSheet.create({
  container: {
    position: 'relative',
    // Arrow sits behind/left of the bubble
  },
  arrowWrap: {
    position: 'absolute',
    left: -44,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    width: 40,
  },
  arrowCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowIcon: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 20,
  },
});

// ---------------------------------------------------------------------------
// List item types: message group or day divider
// ---------------------------------------------------------------------------

// List item types (MessageGroup / DayDivider / UnreadDivider / ListItem) moved to
// src/lib/conversation-list.ts (god-file split, 2026-06-17). Imported at the top of this file.

/** A photo/video picked into the composer, uploading in the background, not yet sent. */
interface StagedMedia {
  id: string;
  uri: string; // local preview uri (the picked / transcoded file)
  isVideo: boolean;
  filename: string;
  contentType: string;
  status: 'uploading' | 'done' | 'error';
  progress: number; // 0..1
  fileRef?: FileRef; // set once the background upload finishes
}

// RunPos + bubbleRunRadii geometry -> src/lib/conversation-format.ts; the list model (the item types
// above + buildListItems: message grouping, day/time dividers, unread divider) -> conversation-list.ts
// (god-file split, 2026-06-17). Both imported at the top of this file.

// ---------------------------------------------------------------------------
// Per-message translation state
// ---------------------------------------------------------------------------

interface MsgTranslation {
  result: InboundTranslation;
  showingOriginal: boolean;
  signalFired: boolean;
}

// ---------------------------------------------------------------------------
// Long-press menu state
// ---------------------------------------------------------------------------

interface LongPressMenu {
  message: MessageDto;
  mine: boolean;
}

// ---------------------------------------------------------------------------
// Per-cell error boundary
// ---------------------------------------------------------------------------

/**
 * A render error inside a single message bubble (a malformed payload, a missing
 * reply target, a half-written translation entry) must never tear down the whole
 * FlatList. Before this, one throwing cell blanked the entire conversation -- the
 * swipe-reply "all messages disappear" symptom. We isolate the failure to that one
 * row and self-heal the moment its data changes (e.g. an optimistic message is
 * swapped for the confirmed one).
 */
class CellErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    if (__DEV__) console.warn('[conversation] isolated cell render error:', err);
  }
  componentDidUpdate(prev: { children: React.ReactNode }) {
    if (this.state.hasError && prev.children !== this.props.children) {
      this.setState({ hasError: false });
    }
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

// Memoized cell wrapper (perf, Tan 2026-06-16: chat got laggy as the conversation grew). renderListItem
// stays the actual cell markup; React.memo here skips re-rendering a cell unless ITS OWN inputs change.
// Without it, each streamed translation changed `extraData` and repainted EVERY visible cell. The
// `render` prop is intentionally NOT compared: when a real dep changes the cell re-renders with that
// pass's latest renderListItem (never stale); when nothing changed it keeps the prior output. `messages`
// (and so the item refs) is stable across translation updates, and translations / outboundTranslations
// keep their per-id refs across updates (immutable spread), so only the one affected cell repaints.
// Register changes flow through those translation entries, so they need no separate signal.
const MessageCellMemo = React.memo(
  function MessageCellMemo(props: {
    item: ListItem;
    render: (info: { item: ListItem }) => React.ReactElement | null;
    translations: Record<string, MsgTranslation>;
    outboundTranslations: Record<string, { text: string; key?: string }>;
    translationDisplay: TranslationDisplayMode;
    outboundOn: boolean;
    counterpartLang: string;
    theme: Theme;
  }): React.ReactElement | null {
    return props.render({ item: props.item });
  },
  (prev, next) => {
    if (prev.item !== next.item) return false;
    if (prev.translationDisplay !== next.translationDisplay) return false;
    if (prev.outboundOn !== next.outboundOn) return false;
    if (prev.counterpartLang !== next.counterpartLang) return false;
    if (prev.theme !== next.theme) return false;
    if (next.item.kind !== 'group') return true; // dividers depend only on their item ref
    for (const m of next.item.messages) {
      if (prev.translations[m.id] !== next.translations[m.id]) return false;
      if (prev.outboundTranslations[m.id] !== next.outboundTranslations[m.id]) return false;
    }
    return true;
  },
);

export default function ConversationScreen() {
  const { id, unread } = useLocalSearchParams<{ id: string; unread?: string }>();
  const router = useRouter();
  const getToken = useApiToken();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const [convo, setConvo] = useState<ConversationSummaryDto | null>(null);
  // Seed from cache so the first paint knows which side each bubble is on (no left-then-right flash).
  const [myId, setMyId] = useState<string | null>(() => getCachedChatListSync()?.myId ?? null);
  // headerName + otherProfile are DERIVED (useMemo) from otherIdentityId + profiles + convo, just
  // below where otherIdentityId is computed. They were one-shot state set in boot, which left the
  // header stuck on a generic "Conversation" when getConversation returned incomplete memberIds.
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  // Instant open: paint the last-cached messages on the very first frame (synchronous, in-memory), so
  // the screen never flashes empty while the live fetch runs in the background (see message-cache).
  const [messages, setMessages] = useState<MessageDto[]>(() => getCachedMessagesSync(id) ?? []);
  const [loading, setLoading] = useState(() => getCachedMessagesSync(id) === undefined);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Staged media: photos/videos picked but NOT yet sent. Each begins uploading in the background
  // the moment it is staged, so it is ready by the time the user hits Send. The user can remove one
  // with its X before sending. Send commits them as media messages (awaiting any in-flight upload).
  const [staged, setStaged] = useState<StagedMedia[]>([]);
  const stagedRef = useRef<StagedMedia[]>([]);
  stagedRef.current = staged; // mirror for the commit path (avoids a stale closure on send)
  const stagedUploads = useRef<Map<string, Promise<FileRef>>>(new Map());
  const stagedSeq = useRef(0); // monotonic id source for staged items
  const [startingCall, setStartingCall] = useState<'voice' | 'video' | null>(null);

  // Nara proofread bar
  const [suggestion, setSuggestion] = useState<{ input: string; corrected: string } | null>(null);
  const proofreadCacheRef = useRef<Map<string, { corrected: string; changed: boolean }>>(new Map());
  const dismissedSuggestionRef = useRef<string>('');

  // Translation
  const [prefs, setPrefs] = useState<ChatPreferencesDto | null>(null);
  const [translations, setTranslations] = useState<Record<string, MsgTranslation>>({});
  // Outbound translation preview: my own text message id -> how it reads in the counterpart's
  // language (shown muted under my bubble, "Sent in <lang>"). Display-only; the recipient still
  // translates on their end. Computed lazily by an effect below, cache-first via NarraLanguage.
  // We keep the translationKey alongside the text so I can fix my own outbound translation too
  // (the correction teaches NarraLanguage, same as fixing a received one).
  const [outboundTranslations, setOutboundTranslations] = useState<Record<string, { text: string; key?: string }>>({});
  // ONE global "show the second language" switch for the whole thread: tapping any bubble flips it,
  // and every bubble shows/hides its muted second line together (the received original AND my own
  // outbound preview). Default on (both languages visible, matching the design). This is a pure view
  // preference, so it never fires a per-message "confusion" signal (that comes from real behavior).
  // Per-conversation translation display (Tan, 2026-06-17). 'translated' shows just the translation
  // (the default), 'both' shows the translation with the original underneath, 'original' shows the
  // original message only with no translation. Set from the conversation's NarraDeepMind sheet or by
  // tapping a bubble (which flips translated<->both). Persisted per conversation, so it is the chat's
  // sticky preference and survives reopen.
  const [translationDisplay, setTranslationDisplayState] = useState<TranslationDisplayMode>('translated');
  const setTranslationDisplay = useCallback(
    (v: TranslationDisplayMode) => {
      setTranslationDisplayState(v);
      void AsyncStorage.setItem(translationDisplayKey(id), v);
    },
    [id],
  );
  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(translationDisplayKey(id)).then((v) => {
      if (alive && isTranslationDisplayMode(v)) setTranslationDisplayState(v);
    });
    return () => {
      alive = false;
    };
  }, [id]);
  // "See what the other person sees" (Settings, default on): show my own sent messages in the
  // recipient's language under my original. Refreshed on focus so a Settings change takes effect.
  const [outboundOn, setOutboundOn] = useState(getOutboundPreview());
  // Bump the FlatList's extraData when translations arrive/toggle OR the global show-original switch
  // flips, so visible bubbles repaint at once (an unchanged extraData ref leaves a cell showing stale
  // text until it recycles, per the extraData note on the list).
  const listExtraData = useMemo(() => ({ translations, translationDisplay, outboundOn }), [translations, translationDisplay, outboundOn]);
  // Per-message "fix translation" save state: 'saving' while the correction is in flight, 'saved'
  // once NarraLanguage confirms it cached (green check), 'failed' if it did not go through (red X).
  const [fixStatus, setFixStatus] = useState<Record<string, 'saving' | 'saved' | 'failed'>>({});
  // The themed "fix translation" editor (a NarraTalk-styled modal, not the native alert).
  // `original` is the source text shown for context; `kind` says whether we are fixing a received
  // translation (inbound) or my own outbound preview, so the save applies to the right state.
  const [fixTarget, setFixTarget] = useState<{ msgId: string; key?: string; original: string; kind: 'inbound' | 'outbound' } | null>(null);
  const [fixDraft, setFixDraft] = useState('');
  const bearerRef = useRef<string>('');
  const messagesRef = useRef<MessageDto[]>([]);
  messagesRef.current = messages;
  const prefsRef = useRef<ChatPreferencesDto | null>(null);
  prefsRef.current = prefs;
  const myIdRef = useRef<string | null>(null);
  myIdRef.current = myId;
  // True while this screen is the focused route (set by the focus effect below). The realtime
  // mark-read must not fire for a conversation buried under another pushed screen.
  const screenFocusedRef = useRef(false);
  // Throttle for the mark-read call as messages stream in while reading.
  const lastReadMarkRef = useRef(0);
  // True when a load failed AND we hold nothing to show. Drives an honest "Couldn't load"
  // + retry instead of the first-run "No messages yet. Say hi." over a thread that actually
  // has history (offline boot, or a push deep link into a conversation we can't read).
  const [bootError, setBootError] = useState(false);

  // ITEM 25: load-older pagination. messages is kept newest-first, so older pages append at the
  // TAIL. loadingOlder drives the top spinner (the footer on an inverted list). hasMoreOlder goes
  // false once a page returns fewer rows than asked for (we have reached the start of the thread).
  // loadingOlderRef guards against onEndReached firing repeatedly before state settles.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(true);
  const loadingOlderRef = useRef(false);
  const OLDER_PAGE_SIZE = 50;

  // ITEM 23: typing indicator.
  // RECEIVE: typingMembers maps an identityId -> the ms timestamp of its last 'typing:true' event.
  // A member auto-expires ~5s after its last event (a sweeper prunes stale entries). My own
  // identityId is never added.
  const [typingMembers, setTypingMembers] = useState<Record<string, number>>({});
  const typingMembersRef = useRef<Record<string, number>>({});
  typingMembersRef.current = typingMembers;
  const TYPING_EXPIRY_MS = 5000;
  // EMIT: debounce my own typing pings. typingActiveRef tracks whether we have already sent
  // 'true' for the current burst (so we send 'true' at most once per idle->typing transition).
  // typingStopTimerRef fires ~3s after the last keystroke to send 'false'. Both are cleaned up on
  // unmount, on send, and on blur.
  const typingActiveRef = useRef(false);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const TYPING_IDLE_MS = 3000;

  // Address register (relationship-aware translation). Mirrors MessagesPanel.tsx in the web.
  // Keyed by language so we can serve both outbound lang and target lang from one map.
  const [addressByLang, setAddressByLang] = useState<Record<string, AddressTerm | null>>({});
  // Ref so async callbacks always read the latest register without stale closures.
  const addressByLangRef = useRef<Record<string, AddressTerm | null>>({});
  addressByLangRef.current = addressByLang;
  // AttentionBar imperative ref: conversation screen calls raiseRelationshipAsk when
  // auto-detect cannot infer the register from the messages.
  const attentionBarRef = useRef<AttentionBarHandle>(null);

  // Reply-to
  const [replyingTo, setReplyingTo] = useState<MessageDto | null>(null);

  // Edit mode
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  // Long-press menu
  const [longPressMenu, setLongPressMenu] = useState<LongPressMenu | null>(null);

  // Forward: the message being forwarded (modal is open while this is non-null) and a
  // brief confirmation note shown after a successful forward.
  const [forwardSource, setForwardSource] = useState<MessageDto | null>(null);
  const [forwardNote, setForwardNote] = useState<string | null>(null);

  // Reaction menu (emoji row, shown after long-press)
  const [reactionTarget, setReactionTarget] = useState<MessageDto | null>(null);

  // Jump-to-latest
  const flatListRef = useRef<FlatList<ListItem> | null>(null);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const nearBottomRef = useRef(true);
  // Snap to the newest message (offset 0 on the inverted list). Used after the user sends, so
  // their own message is never left under the fold (Telegram/WhatsApp glue-to-bottom on send).
  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => flatListRef.current?.scrollToOffset({ offset: 0, animated: true }));
  }, []);
  // Telegram "Unread messages" divider: the id of the first unread message at open time (the divider is
  // pinned just before it). didUnreadScrollRef ensures we only auto-scroll to it once per open.
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);
  const didUnreadScrollRef = useRef(false);

  // ITEM 22: floating (sticky) day divider. We track the topmost visible message group and
  // show its day label in an always-visible pill overlaid at the top of the list. Because the
  // list is inverted, sticky section headers are unreliable, so we use this overlay instead.
  // floatingDayLabel is the label to show; floatingDayVisible hides it when the user is at the
  // very bottom (newest) so it does not double up with the freshest inline divider.
  const [floatingDayLabel, setFloatingDayLabel] = useState<string>('');
  const [floatingDayVisible, setFloatingDayVisible] = useState(false);
  // The callback and config MUST be stable refs: React Native throws "Changing
  // onViewableItemsChanged on the fly is not supported" if a new function/array is passed on
  // a re-render. We read live data through refs so the stable callback never goes stale.
  const listItemsRef = useRef<ListItem[]>([]);
  // Scroll offset + content height, captured on a show/hide-original toggle so the view can be re-pinned
  // by the content-height delta after every bubble resizes. This is deterministic: it can never jump to
  // a RANDOM place the way scrollToIndex's failed-estimate did. Exact at the top/bottom of the thread,
  // within a bubble or two mid-thread.
  const scrollYRef = useRef(0);
  const contentHeightRef = useRef(0);
  // Holds the show/hide-original toggle in place by shifting the scroll by the content-height delta in
  // onContentSizeChange. Deterministic, exact at the top/bottom of the thread, bounded drift mid-thread.
  // (scrollToIndex re-pinning was tried and is unreliable on this inverted, variable-height list with no
  // getItemLayout: it lands on the wrong content. A per-cell measure was avoided because wrapping every
  // cell risks the documented zero-height-cell defect.)
  const pendingToggleRef = useRef<{ y: number; h: number } | null>(null);
  const onViewableItemsChangedRef = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[]; changed: ViewToken[] }) => {
      // Inverted list: data[0] is the newest (visual bottom), higher index = older = higher on
      // screen. The topmost visible message is the viewable group with the LARGEST index.
      let topGroup: MessageGroup | null = null;
      let topIndex = -1;
      for (const vt of viewableItems) {
        if (vt.index == null) continue;
        const it = vt.item as ListItem;
        if (it.kind !== 'group') continue;
        if (vt.index > topIndex) {
          topIndex = vt.index;
          topGroup = it;
        }
      }
      if (!topGroup || topGroup.messages.length === 0) return;
      // Use the OLDEST message in the topmost group (its visual top), matching the inline day
      // divider that sits just above it.
      const top = topGroup.messages[topGroup.messages.length - 1];
      if (!top || !top.sentAt) return;
      const label = dayLabel(top.sentAt);
      setFloatingDayLabel((prev) => (prev === label ? prev : label));
      // Hide the pill when the very newest group (data index 0) is fully on screen, i.e. the
      // user is at the bottom of the thread, so it does not overlap the freshest inline divider.
      // Also stays hidden when there is only one day in view (single divider in listItems).
      const onlyOneDay = listItemsRef.current.filter((x) => x.kind === 'divider' && x.isDayBoundary).length <= 1;
      const atBottom = viewableItems.some((vt) => vt.index === 0);
      setFloatingDayVisible(!onlyOneDay && !atBottom);
    },
  );
  const viewabilityConfigRef = useRef({
    // A group counts as "visible" once ~1% of it is on screen. Low threshold so the topmost
    // partially-scrolled group is captured promptly as the user scrolls.
    itemVisiblePercentThreshold: 1,
    minimumViewTime: 0,
  });

  // Keyboard handling (Telegram-style): track when the keyboard is up so the composer drops its
  // home-indicator inset (no dead gap), and keep the latest message pinned above the keyboard when the
  // user is already at the bottom -- so focusing the input never hides the message they were reading.
  const [kbVisible, setKbVisible] = useState(false);
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvt, () => {
      setKbVisible(true);
      // Inverted list: offset 0 is the newest. If we were already near the bottom, stay pinned so the
      // latest stays visible right above the keyboard (not covered by it).
      if (nearBottomRef.current) {
        requestAnimationFrame(() => flatListRef.current?.scrollToOffset({ offset: 0, animated: true }));
      }
    });
    const onHide = Keyboard.addListener(hideEvt, () => setKbVisible(false));
    return () => { onShow.remove(); onHide.remove(); };
  }, []);

  // Full-screen image viewer (ITEM 17). Carries the whole set of photo URIs in the
  // tapped context (an album, or just the one photo) plus the start index, so the
  // viewer can swipe between them. null = closed.
  const [lightbox, setLightbox] = useState<{ uris: string[]; index: number } | null>(null);
  // Open the viewer on a single photo (used by the lone-photo bubble path).
  const openLightbox = useCallback((uri: string) => setLightbox({ uris: [uri], index: 0 }), []);

  // Overflow menu (block / report)
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [relationshipOpen, setRelationshipOpen] = useState(false);
  const [deepmindOpen, setDeepmindOpen] = useState(false);
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false);
  // Per-chat wallpaper (settings slice 3c): client-local tint behind the message list.
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [wallpaper, setWallpaperKey] = useState<string | null>(null);
  useEffect(() => {
    void getWallpaper(id).then(setWallpaperKey);
  }, [id]);
  const [blocked, setBlocked] = useState<boolean | null>(null);
  // Friend status with the 1:1 counterpart, drives Add friend / Unfriend in the overflow
  // (mirrors web ConversationActionsMenu). null = not a direct chat or not resolved yet.
  const [friend, setFriend] = useState<{ status: 'friend' | 'pending' | 'incoming' | 'none'; relId?: string } | null>(null);
  const [overflowBusy, setOverflowBusy] = useState(false);

  // Report sheet
  const [reportOpen, setReportOpen] = useState(false);
  // reportReason / reportDetail / reportDone / reportBusy now live inside ReportSheet (god-file split).
  // Brief, non-blocking caution shown when the server rate-limits a send (429).
  const [rateLimited, setRateLimited] = useState(false);
  // When set, the report sheet targets a single message instead of the whole conversation.
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  // Request banner: pending membership state
  const [requestPending, setRequestPending] = useState<boolean | null>(null);
  const [requesterId, setRequesterId] = useState<string | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);

  // Sticker picker
  const [stickerPanelOpen, setStickerPanelOpen] = useState(false);
  // The sticker packs/list/active/loading/recents now live inside StickerPicker (god-file split).

  // Saved-messages: the id of my self-conversation (from /v1/saved-messages)
  const [savedConvId, setSavedConvId] = useState<string | null>(null);

  // Profile view modal: open when the user taps the other person's name/avatar in the header.
  const [profileViewId, setProfileViewId] = useState<string | null>(null);

  // Nara sheet: floating butterfly FAB opens it; sheet drives the three recall modes.
  const [naraOpen, setNaraOpen] = useState(false);

  // Voice recording state. Hold-to-record mic button.
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  // Uploading file state (separate from uploading image to keep UI distinct).
  const [uploadingFile, setUploadingFile] = useState(false);

  // ---------------------------------------------------------------------------
  // Nara proofread debounce
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const text = inputText.trim();
    setSuggestion(null);
    if (text.length < 4) return;
    if (text === dismissedSuggestionRef.current) return;

    const cache = proofreadCacheRef.current;
    const cached = cache.get(text);
    if (cached !== undefined) {
      if (cached.changed && cached.corrected && cached.corrected !== text) {
        setSuggestion({ input: text, corrected: cached.corrected });
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const bearer = bearerRef.current;
        if (!bearer) return;
        const lang = prefsRef.current?.preferredLanguage;
        // Local telex pack first (P0.1): a phrase the network already learned suggests
        // instantly with no round trip, and works offline. Miss falls to the server.
        if (lang === 'vi') {
          syncTelexPack(bearer, 'vi');
          const local = await lookupLocalTelexCorrection(text, 'vi');
          if (local) {
            const corrected = local.correctedText.trim();
            if (cache.size >= 500) {
              const firstKey = cache.keys().next().value;
              if (firstKey !== undefined) cache.delete(firstKey);
            }
            cache.set(text, { corrected, changed: corrected !== text });
            if (!cancelled && corrected && corrected !== text) {
              setSuggestion({ input: text, corrected });
            }
            return;
          }
        }
        const res = lang === 'vi'
          ? await api.telex(bearer, text, 'vi')
          : await api.proofread(bearer, text, lang);
        const corrected = res.correctedText.trim();
        if (cache.size >= 500) {
          const firstKey = cache.keys().next().value;
          if (firstKey !== undefined) cache.delete(firstKey);
        }
        cache.set(text, { corrected, changed: res.changed });
        if (!cancelled && res.changed && corrected && corrected !== text) {
          setSuggestion({ input: text, corrected });
        }
      } catch {
        // substrate down or cache miss -- no suggestion, silent
      }
    }, 700);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [inputText]);

  // ---------------------------------------------------------------------------
  // Boot: load conversation, identity, preferences, profiles
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const bearer = await getToken();
        bearerRef.current = bearer;
        const [me, conv, fetchedPrefs] = await Promise.all([
          api.whoami(bearer),
          api.getConversation(bearer, id),
          api.getPreferences(bearer).catch(() => null),
        ]);
        if (cancelled) return;
        setMyId(me.identityId);
        setConvo(conv);
        if (fetchedPrefs) setPrefs(fetchedPrefs);

        // Resolve member profiles
        const memberIds = conv.memberIds ?? [];
        let resolvedProfiles: ChatProfileDto[] = [];
        if (memberIds.length > 0) {
          try {
            resolvedProfiles = await api.resolveChatProfiles(bearer, memberIds);
          } catch {
            // fall through
          }
        }
        if (!cancelled) {
          const map = new Map<string, ChatProfileDto>();
          for (const p of resolvedProfiles) map.set(p.identityId, p);
          setProfiles(map);

          // Header name + avatar + verification badge are DERIVED below (from convo + the resolved
          // profiles + the loaded messages), so they self-correct when profiles resolve and never
          // depend on getConversation returning complete memberIds. See the headerName / otherProfile
          // useMemos and the resolve-missing-profile effect.
        }

        // Check block state (direct conversations only) and request-pending membership
        const otherId = memberIds.find((mid) => mid !== me.identityId);
        if (otherId) {
          api.isBlocked(bearer, otherId).then(setBlocked).catch(() => {});
        }
        // Detect request_pending membership to show the banner
        api.listConversationMembers(bearer, id).then((members) => {
          if (cancelled) return;
          const myMembership = members.find((m) => m.identityId === me.identityId);
          const isPending = myMembership?.state === 'request_pending';
          setRequestPending(isPending);
          if (isPending) {
            // requester = who created the conversation (RLS hides other members while pending)
            setRequesterId(conv.createdByIdentityId ?? otherId ?? null);
          }
        }).catch(() => {});

        // Cold open after an app restart: the in-memory cache missed, so paint the persisted view
        // (one async tick, far faster than a network round-trip) before the live fetch lands. Only when
        // there is nothing on screen yet, so a within-session re-open (already painted) is untouched.
        if (messages.length === 0) {
          const cold = await getCachedMessagesAsync(id);
          if (cold && cold.length > 0 && !cancelled) {
            setMessages(cold);
            setLoading(false);
          }
        }

        // Load initial messages. Reuse the prefetch the chat list started on row press when present,
        // so the open does not wait on a fresh round-trip. Fall back to a direct fetch if the prefetch
        // failed (returned empty) so the thread is never left blank.
        const prefetched = takeInflightMessages(id);
        let msgs = prefetched ? await prefetched : await api.listMessages(bearer, id);
        if (prefetched && msgs.length === 0) msgs = await api.listMessages(bearer, id);
        if (cancelled) return;
        const reversed = [...msgs].reverse();
        setMessages(reversed);

        // Telegram "Unread messages" divider. Prefer the count from the fetched conversation (once the
        // backend's getConversation returns unread_count this works from ANY entry point); fall back to
        // the count passed as a route param from the chats list. The newest `initialUnread` messages are
        // the unread ones, so the first (oldest) unread is at ascending index (len - initialUnread).
        didUnreadScrollRef.current = false;
        const paramUnread = Math.max(0, Number.parseInt(unread ?? '0', 10) || 0);
        const initialUnread = Math.max(paramUnread, conv.unreadCount ?? 0);
        if (initialUnread > 0 && initialUnread < msgs.length) {
          const fu = msgs[msgs.length - initialUnread];
          setFirstUnreadId(fu ? fu.id : null);
        } else {
          setFirstUnreadId(null);
        }

        api.markConversationRead(bearer, id).catch(() => {});

        if (fetchedPrefs?.autoTranslate && fetchedPrefs.preferredLanguage) {
          void translateBatch(bearer, reversed, me.identityId, fetchedPrefs.preferredLanguage, id);
        }
      } catch {
        // Only an ERROR state when there is truly nothing to show (a cache seed still paints).
        if (!cancelled && messagesRef.current.filter((m) => !m.id.startsWith('temp-')).length === 0) {
          setBootError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void boot();
    return () => { cancelled = true; };
  }, [id, getToken]);

  // ---------------------------------------------------------------------------
  // Address register load (mirrors MessagesPanel.tsx in web)
  //
  // Resolves the address term for the counterpart in both the outbound language
  // (my preferred language) and the target language (their language I am reading in).
  // We use these two potential languages because:
  //   - inboundRegister = target language, SWAPPED (their voice)
  //   - outboundRegister = outbound language, direct (my voice)
  // For V1 the target language is prefs.preferredLanguage. The outbound language is also
  // prefs.preferredLanguage for now (same value in most cases). The important path
  // is inboundRegister so that incoming messages from the counterpart use the right
  // honorifics in my language.
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const cpId = (convo?.memberIds ?? []).find((mid) => mid !== myId) ?? null;
    if (!cpId || !bearerRef.current) {
      setAddressByLang({});
      return;
    }
    const targetLang = prefs?.preferredLanguage ?? null;
    if (!targetLang || !languageHasRelationalAddress(targetLang)) {
      setAddressByLang({});
      return;
    }
    let cancelled = false;
    const loadAddress = async (): Promise<void> => {
      const b = bearerRef.current;
      if (!b) return;
      const entry = await api.getAddress(b, cpId, targetLang);
      if (!cancelled) {
        setAddressByLang({ [targetLang]: entry });
      }
    };
    void loadAddress();
    return () => { cancelled = true; };
  }, [convo, myId, prefs?.preferredLanguage]);

  // ---------------------------------------------------------------------------
  // Translation helpers
  // ---------------------------------------------------------------------------

  async function translateBatch(
    bearer: string,
    msgs: MessageDto[],
    selfId: string,
    targetLanguage: string,
    conversationId: string,
  ) {
    const foreign = msgs.filter(
      (m) => m.senderIdentityId !== selfId && m.type === 'text' && m.body,
    );
    // Read the latest inbound register from the ref so batch translations use the
    // relationship-correct honorifics even when called from a useEffect closure.
    const register = inboundRegisterRef.current;
    // Run translateInbound through a small concurrency pool instead of Promise.all over EVERY foreign
    // message at once (one HTTP request per message fired simultaneously, which saturated the iOS
    // connection on a long thread and made the first open janky). Each pool round flushes its results
    // in a SINGLE setTranslations call, so a 40-message thread does ~7 batched state updates instead of
    // 40, each of which used to re-render the whole list.
    const POOL = 6;
    for (let i = 0; i < foreign.length; i += POOL) {
      const got = (
        await Promise.all(
          foreign.slice(i, i + POOL).map(async (msg) => {
            const result = await translateInbound(
              bearer,
              msg.body!,
              targetLanguage,
              msg.senderIdentityId,
              register,
              conversationId,
            );
            return result ? { id: msg.id, result } : null;
          }),
        )
      ).filter((r): r is { id: string; result: InboundTranslation } => r !== null);
      if (got.length === 0) continue;
      setTranslations((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const { id, result } of got) {
          if (next[id]) continue;
          next[id] = { result, showingOriginal: false, signalFired: false };
          changed = true;
        }
        return changed ? next : prev;
      });
    }
  }

  const handleToggleOriginal = useCallback((msgId: string) => {
    setTranslations((prev) => {
      const entry = prev[msgId];
      if (!entry) return prev;
      const nowShowing = !entry.showingOriginal;
      if (nowShowing && !entry.signalFired && entry.result.translationKey) {
        const bearer = bearerRef.current;
        if (bearer) recordSignal(bearer, entry.result.translationKey, 'receiver_expressed_confusion');
      }
      return {
        ...prev,
        [msgId]: {
          ...entry,
          showingOriginal: nowShowing,
          signalFired: entry.signalFired || (nowShowing && !!entry.result.translationKey),
        },
      };
    });
  }, []);

  // "fix translation": the receiver corrects an off translation. Matches the web (a passive
  // correction, never a forced "is this right?"). The corrected text is applied locally at once
  // and sent to NarraLanguage so the shared cache learns it for everyone. Best-effort.
  // Open the themed fix-translation editor (a NarraTalk-styled modal, see the render below).
  // `original` is the source text we show for context; `kind` is inbound (a received translation)
  // or outbound (my own message previewed in the counterpart's language).
  const handleFixTranslation = useCallback(
    (msgId: string, current: string, key: string | undefined, original: string, kind: 'inbound' | 'outbound') => {
      setFixTarget({ msgId, key, original, kind });
      setFixDraft(current);
    },
    [],
  );

  // Commit the fix from the modal: apply it locally at once, then send it and surface whether
  // NarraLanguage actually recorded it ('saving' -> 'saved' green check / 'failed' red X), so the
  // user knows it landed in the system (not just that they typed it).
  const doSaveFix = useCallback(() => {
    const target = fixTarget;
    if (!target) return;
    const corrected = fixDraft.trim();
    setFixTarget(null);
    if (!corrected) return;
    const { msgId, key, kind } = target;
    // Apply the fix locally to the right state at once: a received translation lives in
    // `translations`, my own outbound preview in `outboundTranslations`.
    if (kind === 'inbound') {
      setTranslations((prev) => {
        const e = prev[msgId];
        if (!e) return prev;
        return { ...prev, [msgId]: { ...e, result: { ...e.result, translatedText: corrected }, showingOriginal: false } };
      });
    } else {
      setOutboundTranslations((prev) => {
        const e = prev[msgId];
        if (!e) return prev;
        return { ...prev, [msgId]: { ...e, text: corrected } };
      });
    }
    const bearer = bearerRef.current;
    if (!bearer || !key) {
      setFixStatus((p) => ({ ...p, [msgId]: 'failed' }));
      return;
    }
    setFixStatus((p) => ({ ...p, [msgId]: 'saving' }));
    // Inbound: a reader correcting what they read (confusion -> correction). Outbound: I edited my
    // own translation before it stands as canonical. Both send correctedText so NarraLanguage caches it.
    const signal = kind === 'inbound' ? 'receiver_expressed_confusion' : 'edited_and_sent';
    // P0.4: the fix text crosses only after the on-device anonymization filter and the
    // translation_improvement consent row allow it; otherwise the signal goes text-free
    // (my own view keeps the fix either way).
    prepareCorrectionForSharing(bearer, corrected)
      .then((shared) =>
        api.signal(bearer, {
          translationKey: key,
          signal,
          ...(shared ? { correctedText: shared } : {}),
        }),
      )
      .then(() => setFixStatus((p) => ({ ...p, [msgId]: 'saved' })))
      .catch(() => setFixStatus((p) => ({ ...p, [msgId]: 'failed' })));
  }, [fixTarget, fixDraft]);

  // ---------------------------------------------------------------------------
  // Address register derivation (mirrors MessagesPanel inboundRegister logic)
  //
  // inboundRegister: their message in my language uses THEIR voice, so we swap
  //   selfTerm and addresseeTerm relative to how I stored them.
  //   - firstPerson = addresseeTerm (how I address them = how THEY refer to themselves)
  //   - secondPerson = selfTerm (how I refer to myself = how THEY address me)
  // This is exactly what the web does:
  //   inboundRegister = { firstPerson: a.addresseeTerm, secondPerson: a.selfTerm }
  // ---------------------------------------------------------------------------

  const inboundRegister = useMemo<{ firstPerson: string; secondPerson: string } | undefined>(() => {
    const targetLang = prefs?.preferredLanguage ?? null;
    if (!targetLang) return undefined;
    const a = addressByLang[targetLang];
    if (!a) return undefined;
    return { firstPerson: a.addresseeTerm, secondPerson: a.selfTerm };
  }, [addressByLang, prefs?.preferredLanguage]);

  // Keep a stable ref so the async translateInbound calls always see the latest register.
  const inboundRegisterRef = useRef(inboundRegister);
  inboundRegisterRef.current = inboundRegister;

  // Callback for AttentionBar: re-load the address register after approve/pick.
  const handleAddressUpdated = useCallback(() => {
    // Re-trigger the address loading effect by updating a dep. We do this by setting
    // a dummy state toggle that the effect ignores (it reads convo/myId/prefs directly).
    // The cleanest way is to just re-read the address directly here.
    const cpId = (convo?.memberIds ?? []).find((mid) => mid !== myId) ?? null;
    const targetLang = prefs?.preferredLanguage ?? null;
    if (!cpId || !targetLang || !bearerRef.current) return;
    if (!languageHasRelationalAddress(targetLang)) return;
    const b = bearerRef.current;
    void api.getAddress(b, cpId, targetLang).then((entry) => {
      setAddressByLang({ [targetLang]: entry });
    }).catch(() => {});
  }, [convo, myId, prefs?.preferredLanguage]);

  // ---------------------------------------------------------------------------
  // Refetch + realtime
  // ---------------------------------------------------------------------------

  // Keep the local cache current so the NEXT open of this chat paints instantly. Fires on any message
  // change (initial load, refetch, realtime, optimistic send, load-older); the cache debounces writes.
  useEffect(() => {
    if (messages.length > 0) setCachedMessages(id, messages);
  }, [messages, id]);

  const refetchMessages = useCallback(async () => {
    try {
      const bearer = await getToken();
      bearerRef.current = bearer;
      const fresh = [...(await api.listMessages(bearer, id))].reverse();
      setBootError(false);
      setMessages((prev) => {
        // A transient empty response (a brief backend/replica blip, a token hiccup that
        // returns [] instead of throwing) must NEVER wipe a populated thread. This was the
        // real "all messages disappear" bug: the 20s poll / resync replaced the loaded list
        // with []. If the server returns nothing but we already hold real (non-optimistic)
        // messages, keep what we have and wait for the next poll.
        const prevReal = prev.filter((m) => !m.id.startsWith('temp-'));
        if (fresh.length === 0 && prevReal.length > 0) return prev;

        // ITEM 25: MERGE the fresh latest page with what we already hold instead of REPLACING.
        // The poll only fetches the latest ~100, so a plain replace would discard any OLDER pages
        // the user paged in via onEndReached. We union fresh + the already-loaded real messages,
        // dedupe by id (fresh wins, so server-side edits / reactions / read-state from the poll
        // take precedence over the stale local copy), and keep the list newest-first. Optimistic
        // (temp-) rows that fresh has not yet confirmed are re-pinned at the head.
        const prevById = new Map(prevReal.map((m) => [m.id, m] as const));
        const freshIds = new Set(fresh.map((m) => m.id));
        // Oldest timestamp this page covers (fresh is newest-first). A previously-loaded message
        // NEWER than this boundary that the server now omits was deleted while we were away (the
        // list filters deleted rows), so drop it; otherwise a message deleted while the socket was
        // down survives on-device forever. Strictly-older rows are just beyond the page cut: keep.
        const oldestFresh = fresh.length > 0 ? fresh[fresh.length - 1].sentAt : '';

        // The drop rule applies only INSIDE the fetched window [oldestFresh, newestFresh]:
        // anything NEWER than the newest fresh row arrived via realtime while the fetch was in
        // flight and must be kept (dropping it deleted live messages until the next poll).
        const newestFresh = fresh.length > 0 ? fresh[0].sentAt : '';
        const byId = new Map<string, MessageDto>();
        for (const m of prevReal) {
          if (
            oldestFresh &&
            m.sentAt > oldestFresh &&
            m.sentAt <= newestFresh &&
            !freshIds.has(m.id)
          ) continue;
          byId.set(m.id, m);
        }
        for (const f of fresh) {
          // Identity-preserving: when nothing changed server-side, KEEP the previous object so
          // memoized cells bail out. Before this, every 60s poll / foreground refetch minted 100
          // fresh identities and repainted every mounted bubble (a visible hitch mid-scroll).
          const p = prevById.get(f.id);
          byId.set(f.id, p && JSON.stringify(p) === JSON.stringify(f) ? p : f);
        }
        const mergedReal = Array.from(byId.values()).sort((a, b) => b.sentAt.localeCompare(a.sentAt));

        const optimistic = prev.filter((m) => m.id.startsWith('temp-') && !freshIds.has(m.id));
        const next = [...optimistic, ...mergedReal];
        // Full no-op bailout: same rows in the same order means no re-render at all.
        if (next.length === prev.length && next.every((m, i) => m === prev[i])) return prev;
        return next;
      });
      const currentPrefs = prefsRef.current;
      const currentMyId = myIdRef.current;
      if (currentPrefs?.autoTranslate && currentPrefs.preferredLanguage && currentMyId) {
        void translateBatch(bearer, fresh, currentMyId, currentPrefs.preferredLanguage, id);
      }
    } catch {
      // keep whatever we have; if that is NOTHING, surface the honest error state
      if (messagesRef.current.filter((m) => !m.id.startsWith('temp-')).length === 0) {
        setBootError(true);
      }
    }
  }, [id, getToken]);

  // ITEM 25: fetch the next OLDER page. Fired by the inverted list's onEndReached (which, on an
  // inverted list, triggers at the visual TOP = the OLDEST loaded message). Guarded so a spurious
  // or repeated onEndReached never stacks duplicate requests, and a no-op once we have reached the
  // start of the thread (hasMoreOlder === false).
  const loadOlderMessages = useCallback(async () => {
    if (loadingOlderRef.current || !hasMoreOlder) return;
    // The oldest loaded message is at the TAIL (messages is newest-first). Page before its sentAt.
    const current = messagesRef.current.filter((m) => !m.id.startsWith('temp-'));
    const oldest = current[current.length - 1];
    if (!oldest) return; // nothing real loaded yet; the initial load will populate first
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const bearer = await getToken();
      bearerRef.current = bearer;
      // Ascending page of messages strictly older than the oldest we hold.
      const olderAsc = await api.listMessages(bearer, id, OLDER_PAGE_SIZE, oldest.sentAt);
      if (olderAsc.length < OLDER_PAGE_SIZE) setHasMoreOlder(false);
      if (olderAsc.length > 0) {
        // newest-first for our state, so reverse the ascending page, then dedupe by id and append
        // at the TAIL (older history lives at the end of a newest-first list).
        const olderNewestFirst = [...olderAsc].reverse();
        setMessages((prev) => {
          const have = new Set(prev.map((m) => m.id));
          const additions = olderNewestFirst.filter((m) => !have.has(m.id));
          if (additions.length === 0) return prev;
          return [...prev, ...additions];
        });
        const currentPrefs = prefsRef.current;
        const currentMyId = myIdRef.current;
        if (currentPrefs?.autoTranslate && currentPrefs.preferredLanguage && currentMyId) {
          void translateBatch(bearer, olderNewestFirst, currentMyId, currentPrefs.preferredLanguage, id);
        }
      }
    } catch {
      // leave hasMoreOlder as-is so a later scroll can retry the same page.
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [id, getToken, hasMoreOlder]);

  // ITEM 23 (EMIT): debounced typing pings. Called on every keystroke. Sends 'true' once on the
  // idle->typing transition, (re)arms a ~3s timer that sends 'false' after the last keystroke.
  const sendTypingSafe = useCallback(
    (isTyping: boolean) => {
      const bearer = bearerRef.current;
      if (!bearer || !id) return;
      // api.sendTyping already swallows failures (404 until the backend ships, offline, etc.).
      void api.sendTyping(bearer, id, isTyping);
    },
    [id],
  );
  const stopTyping = useCallback(() => {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      sendTypingSafe(false);
    }
  }, [sendTypingSafe]);
  const notifyTyping = useCallback(() => {
    if (!typingActiveRef.current) {
      typingActiveRef.current = true;
      sendTypingSafe(true);
    }
    if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = setTimeout(() => {
      typingStopTimerRef.current = null;
      typingActiveRef.current = false;
      sendTypingSafe(false);
    }, TYPING_IDLE_MS);
  }, [sendTypingSafe]);
  // Composer change handler: keep the text in state AND emit a typing ping.
  const handleInputChange = useCallback(
    (text: string) => {
      setInputText(text);
      notifyTyping();
    },
    [notifyTyping],
  );
  // Clean up the emit timer on unmount (and tell the other side we stopped).
  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        // Best-effort final 'false' so the other side does not see a stuck indicator.
        const bearer = bearerRef.current;
        if (bearer && id) void api.sendTyping(bearer, id, false);
      }
    };
  }, [id]);

  // ITEM 23 (RECEIVE): expire stale typing members. Each tick drops anyone whose last 'typing'
  // event is older than TYPING_EXPIRY_MS (the sender may have closed the app without a final
  // 'false'). Only runs while someone is typing, so it idles to nothing in a quiet thread.
  useEffect(() => {
    if (Object.keys(typingMembers).length === 0) return;
    const sweep = setInterval(() => {
      const cutoff = Date.now() - TYPING_EXPIRY_MS;
      setTypingMembers((prev) => {
        let changed = false;
        const next: Record<string, number> = {};
        for (const [pid, ts] of Object.entries(prev)) {
          if (ts >= cutoff) next[pid] = ts;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(sweep);
  }, [typingMembers]);

  // Foreground recovery (iOS): the OS tears down the WebSocket when the app is backgrounded, and
  // useFocusEffect does NOT fire on app background->foreground (only on navigation focus). So on
  // returning to the foreground we force a fresh realtime resubscribe (bump fgTick, a dep of the
  // subscription effect below) and refetch to close the gap. Without this the thread sits on stale
  // messages until the 60s safety poll, which reads as "very laggy". Mirrors the web visibilitychange.
  const [fgTick, setFgTick] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        setFgTick((t) => t + 1);
        void refetchMessages();
      }
    });
    return () => sub.remove();
  }, [refetchMessages]);

  useEffect(() => {
    if (!id) return;
    let teardown: (() => void) | null = null;
    let cancelled = false;

    async function connect() {
      try {
        const bearer = await getToken();
        if (cancelled) return;
        bearerRef.current = bearer;
        teardown = subscribeToConversation(getToken, id, {
          onEvent: (event: RealtimeEvent) => {
            if (event.kind === 'message.new') {
              const { message, payload } = event;
              // Wire events are a blind cast (realtime.ts casts ctx.data). A malformed or
              // newer-shape event must never throw inside the socket handler, that would
              // crash every open conversation at once on contract drift.
              if (!message || !payload) return;
              // Build the full MessageDto from both halves of the realtime event.
              // replyToMessageId may live on the message envelope or in the payload
              // depending on which version of the transport broadcasts it. Check both.
              const replyId =
                (message as unknown as { replyToMessageId?: string }).replyToMessageId ??
                (payload as unknown as { replyToMessageId?: string }).replyToMessageId;
              const newMsg: MessageDto = {
                id: message.id,
                conversationId: message.conversationId,
                senderIdentityId: message.senderIdentityId,
                sentAt: message.sentAt,
                type: (payload.type as MessageDto['type']) ?? 'text',
                body: payload.body,
                payload: payload.payload,
                ...(replyId ? { replyToMessageId: replyId } : {}),
              };
              setMessages((prev) => {
                if (prev.some((m) => m.id === newMsg.id)) return prev;
                const withoutOptimistic = prev.filter(
                  (m) =>
                    !(
                      m.id.startsWith('temp-') &&
                      m.senderIdentityId === newMsg.senderIdentityId &&
                      m.body === newMsg.body
                    ),
                );
                return [newMsg, ...withoutOptimistic];
              });
              // Notification tone for an inbound message (skip my own realtime echo), chosen by type:
              // a photo, a voice note, a group/system event, or the signature receive sound.
              if (newMsg.senderIdentityId !== myIdRef.current) {
                playTone(
                  newMsg.type === 'media' || newMsg.type === 'file_share'
                    ? 'photo_shared'
                    : newMsg.type === 'voice'
                      ? 'voice_message'
                      : newMsg.type === 'system'
                        ? 'group_event'
                        : 'new_message',
                );
              }
              // If scrolled up, count it as unread and show the jump button. If already at the
              // bottom, glue to the newest message so it never lands under the fold (Telegram/WhatsApp).
              if (!nearBottomRef.current) {
                setUnreadCount((n) => n + 1);
                setShowJumpBtn(true);
              } else {
                requestAnimationFrame(() => flatListRef.current?.scrollToOffset({ offset: 0, animated: true }));
              }
              // Mark read as messages arrive while the thread is FOCUSED (throttled). The thread
              // used to mark read only once at boot, so the server unread count kept growing
              // while reading and backing out showed a badge on the chat just finished. Gated on
              // focus because a conversation buried under another screen keeps this subscription
              // alive and must not eat the unread signal.
              if (newMsg.senderIdentityId !== myIdRef.current && screenFocusedRef.current) {
                const now = Date.now();
                if (now - lastReadMarkRef.current > 4000) {
                  lastReadMarkRef.current = now;
                  const b = bearerRef.current;
                  if (b) api.markConversationRead(b, id).catch(() => {});
                }
              }
              // Auto-translate inbound
              const currentPrefs = prefsRef.current;
              const currentMyId = myIdRef.current;
              if (
                currentPrefs?.autoTranslate &&
                currentPrefs.preferredLanguage &&
                currentMyId &&
                newMsg.senderIdentityId !== currentMyId &&
                newMsg.type === 'text' &&
                newMsg.body
              ) {
                const b = bearerRef.current;
                if (b) {
                  // Use the latest register from the ref so real-time messages also get
                  // relationship-correct honorifics without waiting for a re-render.
                  const register = inboundRegisterRef.current;
                  void translateInbound(
                    b,
                    newMsg.body,
                    currentPrefs.preferredLanguage,
                    newMsg.senderIdentityId,
                    register,
                    newMsg.conversationId,
                  ).then((result) => {
                    if (!result) return;
                    setTranslations((prev) => {
                      if (prev[newMsg.id]) return prev;
                      return { ...prev, [newMsg.id]: { result, showingOriginal: false, signalFired: false } };
                    });
                  });
                }
              }
            } else if (event.kind === 'message.deleted') {
              // Do not drop the row (a silently vanishing message looks like a bug). Mark it
              // deleted and let renderBubble paint a muted tombstone. Strip reactions so the
              // tombstone is bare.
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === event.messageId
                    ? { ...m, deleted: true, reactions: [], scamRisk: undefined }
                    : m,
                ),
              );
            } else if (event.kind === 'message.edited') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === event.messageId
                    ? { ...m, body: event.payload?.body ?? m.body, editedAt: event.editedAt }
                    : m,
                ),
              );
            } else if (event.kind === 'reaction.added' || event.kind === 'reaction.removed') {
              const myCurrentId = myIdRef.current;
              if (event.reactorIdentityId === myCurrentId) return; // own echo; already applied optimistically
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === event.messageId
                    ? {
                        ...m,
                        reactions: applyOtherReaction(
                          m.reactions,
                          event.reaction,
                          event.kind === 'reaction.added',
                        ),
                      }
                    : m,
                ),
              );
            } else if (event.kind === 'typing') {
              // ITEM 23 (RECEIVE): ignore my own echo. typing:true (re)stamps the member with now
              // (the sweeper expires it after ~5s of silence); typing:false drops them immediately.
              const myCurrentId = myIdRef.current;
              if (event.identityId === myCurrentId) return;
              setTypingMembers((prev) => {
                if (event.isTyping) {
                  return { ...prev, [event.identityId]: Date.now() };
                }
                if (!(event.identityId in prev)) return prev;
                const next = { ...prev };
                delete next[event.identityId];
                return next;
              });
            }
          },
          onResync: () => void refetchMessages(),
        });
      } catch {
        // realtime unavailable; slow poll covers it
      }
    }

    void connect();
    return () => {
      cancelled = true;
      teardown?.();
    };
  }, [id, getToken, refetchMessages, fgTick]);

  const initialFocusDoneRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      // Pick up a "See what the other person sees" toggle made in Settings while we were away.
      void loadOutboundPreview().then(setOutboundOn);
      // The boot effect already fetched on mount, so skip the redundant immediate refetch on the FIRST
      // focus (it re-ran listMessages + re-translated the whole page a beat after boot did). On every
      // later focus (returning to the screen) we do refetch, to catch anything missed while away.
      if (initialFocusDoneRef.current) void refetchMessages();
      else initialFocusDoneRef.current = true;
      // Safety-net poll for events missed while backgrounded. Realtime + onResync are the primary live
      // path, so 60s is plenty (was 20s, which re-fetched and re-translated the whole thread 3x as often).
      const interval = setInterval(() => void refetchMessages(), 60000);
      return () => {
        screenFocusedRef.current = false;
        clearInterval(interval);
      };
    }, [refetchMessages]),
  );

  // Sticker preload moved into StickerPicker (god-file split, 2026-06-17).

  // Load the saved-messages conversation id once so we can show "Saved messages" in the header.
  useEffect(() => {
    let cancelled = false;
    async function loadSavedId() {
      try {
        const bearer = bearerRef.current;
        if (!bearer) return;
        const cid = await api.savedConversationId(bearer);
        if (!cancelled) setSavedConvId(cid);
      } catch {
        // non-fatal; header falls back to normal name
      }
    }
    const timer = setTimeout(() => void loadSavedId(), 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Send
  // ---------------------------------------------------------------------------

  // Deliver an optimistic text message (used by handleSend AND the tap-to-retry path). Reconciles
  // the temp row with the server row on success. On a genuine failure (timeout / offline / server
  // error) it flags the row `failed` so the bubble shows a red "!" + tap-to-retry, instead of a clock
  // that spins forever with no feedback (the old behavior, which read as "I can't send"). Rate limits
  // drop the bubble with a brief caution, since an immediate retry would just 429 again.
  const deliverText = useCallback(
    async (p: { tempId: string; idemKey: string; body: string; replyId?: string }): Promise<void> => {
      setMessages((prev) => prev.map((m) => (m.id === p.tempId ? { ...m, failed: false } : m)));
      const onRateLimited = (): void => {
        setMessages((prev) => prev.filter((m) => m.id !== p.tempId));
        setRateLimited(true);
        setTimeout(() => setRateLimited(false), 3500);
      };
      try {
        const bearer = await getToken();
        // `confirmed ?? m` guards a null response (an undefined list entry blanks the whole thread).
        const confirmed = await api.sendMessage(bearer, id, p.body, p.replyId, p.idemKey);
        setMessages((prev) => prev.map((m) => (m.id === p.tempId ? (confirmed ?? m) : m)));
      } catch (err) {
        if (isRateLimitError(err)) return onRateLimited();
        // A 401 cleared the stale token (api.ts req). Retry once with a fresh token. Same
        // idempotencyKey, so if the first POST actually persisted before its response was lost,
        // the server dedupes (ON CONFLICT idempotency_key) instead of inserting a duplicate.
        try {
          const bearer2 = await getToken();
          const confirmed2 = await api.sendMessage(bearer2, id, p.body, p.replyId, p.idemKey);
          setMessages((prev) => prev.map((m) => (m.id === p.tempId ? (confirmed2 ?? m) : m)));
        } catch (err2) {
          if (isRateLimitError(err2)) return onRateLimited();
          setMessages((prev) => prev.map((m) => (m.id === p.tempId ? { ...m, failed: true } : m)));
        }
      }
    },
    [id, getToken],
  );

  // Diacritic auto-correction applied to the body we SEND, so the recipient sees proper Vietnamese, not
  // raw ASCII telex, and my pronouns are preserved (Tan, 2026-06-16/17). Uses NarraLanguage's
  // prepare_message: it DETECTS the language from the conversation's languages (mine + the recipient's),
  // so it fires for Vietnamese I type even though I READ English, then restores diacritics in-language
  // without rewording (the old path keyed on my reading language and skipped my Vietnamese entirely).
  // Best-effort + time-boxed (1.5s): a slow/down substrate just sends the raw text. Gated to chats that
  // involve a telex language so an English-only chat pays no extra call.
  const telexCorrectForSend = useCallback(async (text: string): Promise<string> => {
    const candidates = [prefsRef.current?.preferredLanguage, counterpartLangRef.current].filter(
      (l): l is string => !!l,
    );
    const telexLangs = candidates.filter((l) => TELEX_LANGUAGES.has(l));
    if (telexLangs.length === 0) return text;
    const bearer = bearerRef.current;
    if (!bearer) return text;
    // Local telex pack first (P0.1): learned phrases correct instantly and offline,
    // no text leaves the device. Miss falls through to the server as before.
    for (const lang of telexLangs) {
      syncTelexPack(bearer, lang);
      const local = await lookupLocalTelexCorrection(text, lang);
      if (local && local.correctedText.trim()) return local.correctedText.trim();
    }
    try {
      const res = await Promise.race([
        api.prepareMessage(bearer, text, candidates),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (res && res.changed && res.text.trim()) return res.text.trim();
      return text;
    } catch {
      return text;
    }
  }, []);

  const handleSend = useCallback(async () => {
    if (editingId) return; // editing mode uses its own save path
    const raw = inputText.trim();
    if (!raw || sending) return;
    setSending(true);
    setInputText('');
    setSuggestion(null);
    stopTyping(); // ITEM 23: a send ends the typing burst immediately (no lingering indicator).

    // Unique per send (the random suffix avoids a same-millisecond collision); doubles as the
    // server idempotency key so a retry never double-posts.
    const tempId = `temp-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const replyId = replyingTo?.id;
    const optimistic: MessageDto = {
      id: tempId,
      conversationId: id,
      senderIdentityId: myId ?? '',
      body: raw,
      type: 'text',
      sentAt: new Date().toISOString(),
      replyToMessageId: replyId,
      idempotencyKey: tempId,
    };
    setMessages((prev) => [optimistic, ...prev]);
    scrollToBottom();
    setReplyingTo(null);
    try {
      // Send proper Vietnamese (diacritics), not raw ASCII telex. Correct the body we send and update
      // the optimistic bubble in place so the sender sees the same thing the recipient gets.
      const body = await telexCorrectForSend(raw);
      if (body !== raw) {
        setMessages((prev) => prev.map((mm) => (mm.id === tempId ? { ...mm, body } : mm)));
      }
      await deliverText({ tempId, idemKey: tempId, body, replyId });
    } finally {
      setSending(false);
    }
  }, [inputText, sending, id, myId, replyingTo, editingId, stopTyping, deliverText, scrollToBottom, telexCorrectForSend]);

  // Tap a failed outgoing bubble to resend it (same idempotency key, so no duplicate).
  const handleResend = useCallback(
    (m: MessageDto): void => {
      if (!m.failed || !m.id.startsWith('temp-') || !m.body) return;
      void deliverText({
        tempId: m.id,
        idemKey: m.idempotencyKey ?? m.id,
        body: m.body,
        replyId: m.replyToMessageId,
      });
    },
    [deliverText],
  );

  // Quick thumbs-up: the composer's rightmost button when the input is empty (Messenger-style) sends a
  // single 👍 as a text message. Kept separate from handleSend to leave the main text-send path untouched.
  const sendThumbsUp = useCallback(async () => {
    if (sending || uploading || voiceRecording) return;
    setSending(true);
    const tempId = `temp-${Date.now()}`;
    const optimistic: MessageDto = {
      id: tempId,
      conversationId: id,
      senderIdentityId: myId ?? '',
      body: '👍',
      type: 'text',
      sentAt: new Date().toISOString(),
    };
    setMessages((prev) => [optimistic, ...prev]);
    scrollToBottom();
    try {
      const bearer = await getToken();
      const confirmed = await api.sendMessage(bearer, id, '👍');
      setMessages((prev) => prev.map((m) => (m.id === tempId ? confirmed : m)));
    } catch {
      // Mark failed (red "!", tap to retry) like the main text path. Leaving it "sending"
      // forever lied about delivery and even survived restarts via the message cache.
      setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, failed: true } : m)));
    } finally {
      setSending(false);
    }
  }, [sending, uploading, voiceRecording, id, myId, getToken]);

  // ---------------------------------------------------------------------------
  // Edit save
  // ---------------------------------------------------------------------------

  const handleSaveEdit = useCallback(async () => {
    if (!editingId) return;
    const body = editDraft.trim();
    if (!body) return;
    try {
      const bearer = await getToken();
      const updated = await api.editMessage(bearer, editingId, body);
      setMessages((prev) => prev.map((m) => (m.id === editingId ? updated : m)));
    } catch {
      // Keep edit mode open with the draft intact: clearing it here silently threw away the
      // user's typed correction (nothing was changed optimistically, so there is nothing to
      // "self-heal"). Say it and let them retry or cancel.
      Alert.alert(t('Could not save the edit'), t('Check your connection and try again.'));
      return;
    }
    setEditingId(null);
    setEditDraft('');
    setInputText('');
  }, [editingId, editDraft, getToken]);

  // ---------------------------------------------------------------------------
  // Delete
  // ---------------------------------------------------------------------------

  const handleDelete = useCallback(async (messageId: string) => {
    // Tombstone the row (muted "This message was deleted") instead of removing it, matching
    // the realtime path. A vanishing message reads as a bug; a tombstone reads as intent.
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, deleted: true, reactions: [], scamRisk: undefined } : m,
      ),
    );
    try {
      const bearer = await getToken();
      await api.deleteMessage(bearer, messageId);
    } catch {
      // The refetch restores the real message (the tombstone was optimistic). Without this
      // alert the message silently "resurrected", which read as haunted, and worse, the user
      // walked away believing the other person could no longer see it.
      Alert.alert(t('Could not delete'), t('The message was not deleted. Check your connection and try again.'));
      void refetchMessages();
    }
  }, [getToken, refetchMessages]);

  // ---------------------------------------------------------------------------
  // Reactions
  // ---------------------------------------------------------------------------

  const handleReact = useCallback(async (messageId: string, emoji: string) => {
    setReactionTarget(null);
    setLongPressMenu(null);
    // Optimistic flip
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, reactions: applyMyReaction(m.reactions, emoji) } : m,
      ),
    );
    try {
      const bearer = await getToken();
      await api.toggleReaction(bearer, messageId, emoji);
    } catch {
      // Revert optimistic on error by flipping back
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, reactions: applyMyReaction(m.reactions, emoji) } : m,
        ),
      );
    }
  }, [getToken]);

  // ---------------------------------------------------------------------------
  // Auto-translate toggle
  // ---------------------------------------------------------------------------

  const handleToggleAutoTranslate = useCallback(async () => {
    const next = !prefs?.autoTranslate;
    setPrefs((p) => (p ? { ...p, autoTranslate: next } : { autoTranslate: next }));
    try {
      const bearer = await getToken();
      await api.setPreferences(bearer, { autoTranslate: next });
    } catch {
      // revert
      setPrefs((p) => (p ? { ...p, autoTranslate: !next } : { autoTranslate: !next }));
    }
  }, [prefs, getToken]);

  // ---------------------------------------------------------------------------
  // Attach image
  // ---------------------------------------------------------------------------

  // Upload one picked/captured asset and send it as a media message. Shared by the photo-library and
  // camera buttons. Optimistically shows the local image, then swaps in the confirmed server message.
  // Stage a picked photo/video in the composer and START its upload in the background. It is NOT
  // sent yet: the user can remove it (its X), add more, or type a caption. Send commits the staged
  // items as media messages. Uploading up front means the send is instant once the user is ready.
  const stageMediaAsset = useCallback((asset: ImagePicker.ImagePickerAsset) => {
    const isVideo = asset.type === 'video';
    const uriParts = asset.uri.split('/');
    let filename = uriParts[uriParts.length - 1] || '';
    // Preserve the real extension (the server keys video content-type off it; renaming .mov -> .mp4
    // would make it unplayable). Only synthesize a name when the uri carries none.
    if (!filename || !filename.includes('.')) {
      filename = isVideo ? `video-${Date.now()}.mov` : `photo-${Date.now()}.jpg`;
    }
    const contentType = asset.mimeType ?? (isVideo ? 'video/quicktime' : 'image/jpeg');
    const sid = `staged-${Date.now()}-${stagedSeq.current++}`;

    setStaged((prev) => [
      ...prev,
      { id: sid, uri: asset.uri, isVideo, filename, contentType, status: 'uploading', progress: 0 },
    ]);

    // Background upload; progress drives the thumbnail overlay. Keep the promise so Send can await an
    // upload still in flight rather than dropping it.
    const p = (async () => {
      const bearer = await getToken();
      const ref = await api.uploadFile(bearer, asset.uri, filename, contentType, id, (frac) => {
        setStaged((prev) => prev.map((s) => (s.id === sid ? { ...s, progress: frac } : s)));
      });
      setStaged((prev) => prev.map((s) => (s.id === sid ? { ...s, status: 'done', fileRef: ref, progress: 1 } : s)));
      return ref;
    })();
    p.catch(() => setStaged((prev) => prev.map((s) => (s.id === sid ? { ...s, status: 'error' } : s))));
    stagedUploads.current.set(sid, p);
  }, [id, getToken]);

  // Remove a staged item before it is sent (the X on its thumbnail).
  const removeStaged = useCallback((sid: string) => {
    setStaged((prev) => prev.filter((s) => s.id !== sid));
    stagedUploads.current.delete(sid);
  }, []);

  // Commit the staged media as message(s): await any upload still in flight, send each with an
  // optimistic bubble, then clear the tray. The ref is cleared synchronously so a double-tap on Send
  // cannot commit the same items twice.
  const commitStagedMedia = useCallback(async () => {
    const items = stagedRef.current;
    if (items.length === 0) return;
    stagedRef.current = [];
    setStaged([]);
    for (const s of items) {
      const tempId = `temp-upload-${s.id}`;
      const optimistic: MessageDto = {
        id: tempId,
        conversationId: id,
        senderIdentityId: myId ?? '',
        type: 'media',
        body: s.filename,
        payload: { fileUrl: s.uri, name: s.filename, contentType: s.contentType, size: 0 },
        sentAt: new Date().toISOString(),
      };
      setMessages((prev) => [optimistic, ...prev]);
      scrollToBottom();
      try {
        const ref = s.fileRef ?? (await stagedUploads.current.get(s.id));
        if (!ref) throw new Error('upload did not finish');
        const bearer = await getToken();
        const confirmed = await api.sendMediaMessage(bearer, id, ref);
        setMessages((prev) => prev.map((m) => (m.id === tempId ? confirmed : m)));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        const tooLarge = /\b413\b|too large/i.test(msg);
        Alert.alert(
          s.isVideo ? t('Could not send video') : t('Could not send photo'),
          tooLarge
            ? t('That video is too large to send. Try a shorter clip.')
            : t('The upload did not go through. Check your connection and try again.'),
        );
      } finally {
        stagedUploads.current.delete(s.id);
      }
    }
  }, [id, myId, getToken]);

  // Send button: commit any staged media first, then the typed text (handleSend no-ops on empty).
  // Whole-send busy guard: while staged media commits, the caption text visibly stays in the
  // composer, so a second Send tap used to fire handleSend again from a stale closure and post
  // the caption TWICE. The ref (not state) blocks re-entry synchronously.
  const sendingAllRef = useRef(false);
  const handleSendAll = useCallback(async () => {
    if (sendingAllRef.current) return;
    sendingAllRef.current = true;
    try {
      await commitStagedMedia();
      if (inputText.trim()) await handleSend();
    } finally {
      sendingAllRef.current = false;
    }
  }, [commitStagedMedia, inputText, handleSend]);

  // Photo library. iOS PHPicker needs no permission / no NSPhotoLibraryUsageDescription (requesting it
  // crashed the app on builds missing that key), so we launch it directly.
  const handleAttach = useCallback(async () => {
    if (uploading || sending) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.85,
        allowsEditing: false,
        // Transcode a picked video to 720p H.264 on the way out. expo-image-picker runs its own
        // AVAssetExportSession for any non-passthrough preset (MediaHandler.swift), so a full-size
        // phone clip (often 200 MB+) lands as a chat-friendly mp4 that fits under the 99 MB upload
        // cap. Photos ignore this (they use `quality`). OTA-safe: a JS option on the built module.
        videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      });
      if (result.canceled || result.assets.length === 0) return;
      stageMediaAsset(result.assets[0]);
    } catch {
      // The pick + on-device transcode can fail (e.g. an exotic codec the exporter cannot read).
      // Surface it instead of leaving an unhandled rejection; upload errors are handled separately
      // in the staged-upload path.
      Alert.alert(t('Could not attach that'), t('Please try a different photo or video.'));
    }
  }, [uploading, sending, stageMediaAsset]);

  // Camera capture. Camera DOES require permission; NSCameraUsageDescription is present (expo-camera /
  // the QR scanner use it), so requesting here is safe. A denied permission shows an alert, not a crash.
  const handleCamera = useCallback(async () => {
    if (uploading || sending || voiceRecording) return;
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t('Camera access needed'), t('Allow camera access in Settings to take a photo.'));
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.85,
        // Same 720p H.264 transcode as the library path, so a recorded clip fits the 99 MB cap.
        videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      });
      if (result.canceled || !result.assets[0]) return;
      stageMediaAsset(result.assets[0]);
    } catch {
      Alert.alert(t('Could not open camera'), t('Please try again.'));
    }
  }, [uploading, sending, voiceRecording, stageMediaAsset]);

  // ---------------------------------------------------------------------------
  // Hold-to-record voice note (mirrors web startRecording / stopRecording)
  // ---------------------------------------------------------------------------

  // True from finger-down to finger-up on the mic button. The press-in path below is async
  // (permission + audio mode + prepare), so a quick tap used to LIFT before recording started:
  // press-out saw voiceRecording=false and dropped the stop, then the recorder started with
  // nobody holding it, the mic kept recording until the user found the pill's controls. A
  // ghost recording is a mic-trust violation, so the start now aborts if the finger is gone.
  const voicePressActiveRef = useRef(false);
  const handleVoicePressIn = useCallback(async () => {
    if (voiceRecording || uploading || sending) return;
    voicePressActiveRef.current = true;
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t('Microphone access needed'),
        t('Allow NarraTalk to access your microphone in Settings to record voice messages.'),
      );
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!voicePressActiveRef.current) return; // finger already lifted: do not start
      recorder.record();
      setVoiceRecording(true);
      setRecordSecs(0);
      recordTimerRef.current = setInterval(() => setRecordSecs((s) => s + 1), 1000);
    } catch {
      // mic error -- silent
    }
  }, [voiceRecording, uploading, sending, recorder]);

  // Clear the recording timer if the screen unmounts mid-record (otherwise the
  // 1s interval leaks and keeps firing after the conversation is gone).
  useEffect(() => () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  }, []);

  const handleVoicePressOut = useCallback(async (send: boolean) => {
    voicePressActiveRef.current = false;
    if (!voiceRecording) return;
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setVoiceRecording(false);
    setRecordSecs(0);
    try {
      await recorder.stop();
    } catch {
      return;
    }
    if (!send) return;
    const uri = recorder.uri;
    if (!uri) return;

    setUploading(true);
    const filename = `voice-message-${Date.now()}.m4a`;
    const contentType = 'audio/mp4';
    const tempId = `temp-voice-${Date.now()}`;
    const optimistic: MessageDto = {
      id: tempId,
      conversationId: id,
      senderIdentityId: myId ?? '',
      type: 'voice',
      body: filename,
      payload: { fileUrl: uri, name: filename, contentType, size: 0 },
      sentAt: new Date().toISOString(),
      ...(replyingTo ? { replyToMessageId: replyingTo.id } : {}),
    };
    setMessages((prev) => [optimistic, ...prev]);
    scrollToBottom();
    const replyId = replyingTo?.id;
    setReplyingTo(null);

    try {
      const bearer = await getToken();
      const fileRef = await api.uploadFile(bearer, uri, filename, contentType, id);
      const confirmed = await api.sendVoiceMessage(bearer, id, fileRef, replyId);
      setMessages((prev) => prev.map((m) => (m.id === tempId ? confirmed : m)));
    } catch {
      // Mirror the photo/video path: the bubble silently vanishing after a recording made the
      // send read as delivered-then-lost. Say so immediately so the user can re-record now.
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      Alert.alert(t('Could not send voice message'), t('The upload did not go through. Check your connection and try again.'));
    } finally {
      setUploading(false);
    }
  }, [voiceRecording, recorder, id, myId, getToken, replyingTo]);

  // ---------------------------------------------------------------------------
  // Attach generic file (expo-document-picker, mirrors web file_share path)
  // ---------------------------------------------------------------------------

  const handleAttachFile = useCallback(async () => {
    if (uploadingFile || uploading || sending) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || result.assets.length === 0) return;
      const asset = result.assets[0];
      if (!asset) return;
      const uri = asset.uri;
      const filename = asset.name ?? `file-${Date.now()}`;
      const contentType = asset.mimeType ?? 'application/octet-stream';
      const size = asset.size ?? 0;

      if (size > 99 * 1024 * 1024) {
        Alert.alert(t('File too large'), t('Files are limited to 99 MB.'));
        return;
      }

      setUploadingFile(true);
      const tempId = `temp-file-${Date.now()}`;
      const optimistic: MessageDto = {
        id: tempId,
        conversationId: id,
        senderIdentityId: myId ?? '',
        type: 'file_share',
        body: filename,
        payload: { fileUrl: uri, name: filename, contentType, size },
        sentAt: new Date().toISOString(),
        ...(replyingTo ? { replyToMessageId: replyingTo.id } : {}),
      };
      setMessages((prev) => [optimistic, ...prev]);
      scrollToBottom();
      const replyId = replyingTo?.id;
      setReplyingTo(null);

      try {
        const bearer = await getToken();
        const fileRef = await api.uploadFile(bearer, uri, filename, contentType, id);
        const confirmed = await api.sendFileShareMessage(bearer, id, fileRef, replyId);
        setMessages((prev) => prev.map((m) => (m.id === tempId ? confirmed : m)));
      } catch {
        // Mirror the photo/video path: never let a failed share silently vanish.
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        Alert.alert(t('Could not send file'), t('The upload did not go through. Check your connection and try again.'));
      } finally {
        setUploadingFile(false);
      }
    } catch {
      setUploadingFile(false);
    }
  }, [uploadingFile, uploading, sending, id, myId, getToken, replyingTo]);

  // Sticker pack switching + recents (handleSelectPack, recents load/save) moved into StickerPicker.

  // ---------------------------------------------------------------------------
  // Send sticker
  // ---------------------------------------------------------------------------

  const handleSendSticker = useCallback(async (sticker: Sticker) => {
    if (sending) return;
    setSending(true);

    const tempId = `temp-sticker-${Date.now()}`;
    const optimistic: MessageDto = {
      id: tempId,
      conversationId: id,
      senderIdentityId: myId ?? '',
      type: 'sticker',
      body: '',
      payload: { stickerId: sticker.id, stickerSlug: sticker.slug, artUrl: sticker.artUrl },
      sentAt: new Date().toISOString(),
    };
    setMessages((prev) => [optimistic, ...prev]);
    scrollToBottom();

    try {
      const bearer = await getToken();
      const confirmed = await api.sendSticker(bearer, id, sticker);
      setMessages((prev) => prev.map((m) => (m.id === tempId ? confirmed : m)));
    } catch {
      // Remove the optimistic row and SAY SO (a sticker is one tap to redo; a bubble stuck on
      // "sending" forever lied about delivery). Text-style tap-to-retry cannot replay a sticker.
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      Alert.alert(t('Could not send sticker'), t('Check your connection and try again.'));
    } finally {
      setSending(false);
    }
  }, [sending, id, myId, getToken]);

  // ---------------------------------------------------------------------------
  // Call
  // ---------------------------------------------------------------------------

  const handleCall = useCallback(async (kind: 'voice' | 'video') => {
    if (startingCall) return;
    setStartingCall(kind);
    try {
      const bearer = await getToken();
      const inviteIds = (convo?.memberIds ?? []).filter((mid) => mid !== myId);
      const session = await api.startCall(bearer, { conversationId: id, kind, inviteIdentityIds: inviteIds });
      router.push({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        pathname: '/call/[id]' as any,
        params: {
          id: session.id,
          kind,
          url: session.livekit?.url ?? '',
          token: session.livekit?.token ?? '',
        },
      });
    } catch {
      // A silently-dead call button reads as broken and invites rage-taps. Say it plainly.
      Alert.alert(t('Could not start the call'), t('Check your connection and try again.'));
    } finally {
      setStartingCall(null);
    }
  }, [startingCall, convo, myId, id, getToken, router]);

  // ---------------------------------------------------------------------------
  // Overflow menu: block / unblock / report
  // ---------------------------------------------------------------------------

  const otherIdentityId = useMemo(() => {
    const mIds = convo?.memberIds ?? [];
    const fromMembers = mIds.find((mid) => mid !== myId);
    if (fromMembers) return fromMembers;
    // Fallback: the sender of the most recent inbound (not-mine, confirmed) message. getConversation
    // can return incomplete memberIds, which would otherwise leave the header generic even though the
    // thread clearly has another person in it.
    const inbound = messages.find(
      (m) => m.senderIdentityId && m.senderIdentityId !== myId && !m.id.startsWith('temp-'),
    );
    return inbound?.senderIdentityId ?? null;
  }, [convo, myId, messages]);

  // A group conversation opens the group-info screen on header tap (native pattern,
  // like WhatsApp/Signal). A 1:1 opens the other person's profile instead. The tap
  // handler lives just after isSavedMessages is declared (below), since it reads it.
  const isGroup = convo?.type === 'group';

  // Header name + avatar, DERIVED so they self-correct as profiles resolve (never stuck on a generic
  // "Conversation"). A group uses its title; a 1:1 always prefers the other person's name over any
  // defaulted title getConversation might return.
  const otherProfile = useMemo<ChatProfileDto | null>(
    () => (otherIdentityId ? (profiles.get(otherIdentityId) ?? null) : null),
    [otherIdentityId, profiles],
  );
  const headerName = useMemo(() => {
    // A group with a real title wins.
    if (isGroup && convo?.title) return convo.title;
    // A 1:1 prefers the other person's name over any defaulted title.
    if (otherProfile?.displayName) return otherProfile.displayName;
    // Untitled group: name it from its members (Messenger style: "Alice, Bob, Carol") instead of the
    // generic word "Conversation".
    if (isGroup) {
      const names = (convo?.memberIds ?? [])
        .filter((mid) => mid !== myId)
        .map((mid) => profiles.get(mid)?.displayName)
        .filter((n): n is string => !!n && n.trim().length > 0);
      if (names.length > 0) return names.join(', ');
    }
    if (convo?.title) return convo.title;
    return 'Conversation';
  }, [isGroup, convo, otherProfile, profiles, myId]);

  // If the other person's profile is not in the resolved map yet (e.g. getConversation returned
  // incomplete memberIds so boot never resolved them), fetch it once and merge it in. The guard on
  // profiles.has prevents a resolve loop.
  useEffect(() => {
    if (!otherIdentityId || profiles.has(otherIdentityId)) return;
    let cancelled = false;
    (async () => {
      try {
        const bearer = await getToken();
        const [p] = await api.resolveChatProfiles(bearer, [otherIdentityId]);
        if (!cancelled && p) {
          setProfiles((prev) => {
            const next = new Map(prev);
            next.set(p.identityId, p);
            return next;
          });
        }
      } catch {
        /* ignore; the header falls back to a generic label */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [otherIdentityId, profiles, getToken]);

  // ITEM 23 (RECEIVE): the text for the typing row pinned above the composer, or '' when nobody is
  // typing. 1:1 stays a bare "typing..."; a group names who (up to two), then falls back to a count.
  const typingLabel = useMemo(() => {
    const ids = Object.keys(typingMembers).filter((pid) => pid !== myId);
    if (ids.length === 0) return '';
    if (!isGroup) return t('typing...');
    const names = ids.map((pid) => profiles.get(pid)?.displayName).filter((n): n is string => !!n);
    if (names.length === 0) return t('typing...');
    if (names.length === 1) return `${names[0]} ${t('is typing...')}`;
    if (names.length === 2) return `${names[0]} ${t('and')} ${names[1]} ${t('are typing...')}`;
    return t('Several people are typing...');
  }, [typingMembers, myId, isGroup, profiles]);

  // Display name of the other person in a 1:1, used by the AttentionBar.
  const counterpartDisplayName = otherProfile?.displayName ?? '';

  // The relational language in play (Vietnamese at launch, more to come). Non-empty when EITHER
  // side of the conversation uses relational address. Mirrors the web, which considers both the
  // outbound and target languages: my reading language if it is relational, else the source
  // language of any inbound message we have translated (the other person writes Vietnamese while
  // I read English, so the anh/em register still matters for what I send back).
  const relationalLang = useMemo(() => {
    const pref = prefs?.preferredLanguage ?? '';
    if (languageHasRelationalAddress(pref)) return pref;
    for (const key of Object.keys(translations)) {
      const src = translations[key]?.result.sourceLanguage;
      if (src && languageHasRelationalAddress(src)) return src;
    }
    return '';
  }, [prefs?.preferredLanguage, translations]);

  // The language the counterpart reads/writes in, used as the target for the outbound preview
  // ("Sent in <lang>"). It is the source language of any inbound message we have translated (they
  // write Vietnamese -> the preview shows my message in Vietnamese). Empty until we have seen one.
  // The counterpart's primary language, fetched from their profile so the OUTBOUND preview ("see what
  // they see") works even before they reply. A one-sided chat has no inbound message to infer it from,
  // which is why the chat showed an untranslated outbound bubble (and, via the same missing-counterpart
  // root, a generic "Conversation" title). Needs the resolved counterpart id, which the getConversation
  // member_ids fix now provides.
  const [counterpartProfileLang, setCounterpartProfileLang] = useState('');
  useEffect(() => {
    if (!otherIdentityId) return;
    const b = bearerRef.current;
    if (!b) return;
    let cancelled = false;
    void api
      .profileLanguage(b, otherIdentityId)
      .then((lang) => {
        if (!cancelled && lang) setCounterpartProfileLang(lang);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [otherIdentityId]);

  const counterpartLang = useMemo(() => {
    // Prefer the observed source language of an inbound message (most reliable once they have written).
    for (const key of Object.keys(translations)) {
      const src = translations[key]?.result.sourceLanguage;
      if (src) return src;
    }
    // One-sided chat (they have not replied yet): fall back to their profile language.
    return counterpartProfileLang;
  }, [translations, counterpartProfileLang]);
  // Mirror counterpartLang into a ref so the stable send-path callback (telexCorrectForSend) can read
  // the recipient's language without being recreated. This is what lets telex fire for Vietnamese I
  // type to a Vietnamese reader even though I myself READ English.
  const counterpartLangRef = useRef<string>('');
  counterpartLangRef.current = counterpartLang;

  // The DIRECT address register in the COUNTERPART's language (e.g. anh/em), so my OUTBOUND preview is
  // translated with the SAME honorifics the recipient's own client applies to my message. Without it the
  // preview omitted the register and rendered differently from what they actually receive (the bug Tan
  // reported). It is fetched separately from inboundRegister, which is in MY language (empty for English).
  const [outboundAddress, setOutboundAddress] = useState<AddressTerm | null>(null);
  // True once the register lookup has SETTLED (resolved to a term OR definitively absent / failed).
  // The outbound preview waits on THIS, not on a non-null register, so a counterpart with no
  // established anh/em term still gets a best-effort (unregistered) preview instead of no preview at
  // all. Without it the effect below bailed forever and you could not tap your own message to see its
  // translation for some conversations (Tan, 2026-06-15).
  const [outboundAddrSettled, setOutboundAddrSettled] = useState(false);
  useEffect(() => {
    setOutboundAddress(null);
    setOutboundAddrSettled(false);
    const cpId = (convo?.memberIds ?? []).find((mid) => mid !== myId) ?? null;
    if (!cpId || !counterpartLang || !languageHasRelationalAddress(counterpartLang) || !bearerRef.current) {
      // Nothing to resolve (non-relational language, or counterpart/lang not known yet): settle so the
      // preview proceeds. The preview effect itself still skips when there is no target language.
      setOutboundAddrSettled(true);
      return;
    }
    let cancelled = false;
    void api
      .getAddress(bearerRef.current, cpId, counterpartLang)
      .then((entry) => { if (!cancelled) { setOutboundAddress(entry); setOutboundAddrSettled(true); } })
      .catch(() => { if (!cancelled) setOutboundAddrSettled(true); });
    return () => { cancelled = true; };
  }, [convo, myId, counterpartLang]);
  // DIRECT register (my voice): firstPerson = how I refer to myself, secondPerson = how I address them. This
  // equals the SWAPPED register the recipient derives reading my message, so both hit the same cache entry.
  const outboundRegister = useMemo<{ firstPerson: string; secondPerson: string } | undefined>(() => {
    if (!outboundAddress) return undefined;
    return { firstPerson: outboundAddress.selfTerm, secondPerson: outboundAddress.addresseeTerm };
  }, [outboundAddress]);
  const outboundRegisterRef = useRef(outboundRegister);
  outboundRegisterRef.current = outboundRegister;
  // Latest previews for the effect below (read via ref so the effect does not depend on, and
  // therefore re-run for, its own writes).
  const outboundTranslationsRef = useRef(outboundTranslations);
  outboundTranslationsRef.current = outboundTranslations;

  // Outbound preview: translate each of MY text messages into the counterpart's language so the
  // bubble can show how it reads for them. Cache-first (cheap on repeat), best-effort, skips a
  // message whose translation equals the original (already in their language) and ones already done.
  useEffect(() => {
    const target = counterpartLang;
    if (!target) return;
    // Wait only until the register lookup SETTLES when this language uses honorifics (anh/em): use the
    // register when one resolves (so the preview matches what the recipient sees), but once the lookup
    // settles with no established term, fall through and translate without it (best-effort) rather than
    // showing no preview at all.
    if (languageHasRelationalAddress(target) && !outboundRegisterRef.current && !outboundAddrSettled) return;
    const bearer = bearerRef.current;
    if (!bearer) return;
    // Read the done-set via a ref, NOT a dep: depending on outboundTranslations made every
    // setState below re-run this effect (cancel + restart), N full runs for N pending messages,
    // a render cascade in the first seconds after opening a translated thread.
    const done = outboundTranslationsRef.current;
    const pending = messages.filter(
      (m) =>
        m.senderIdentityId === myIdRef.current &&
        m.type === 'text' &&
        !!(m.body ?? '').trim() &&
        !m.id.startsWith('temp-') &&
        done[m.id] === undefined,
    );
    if (pending.length === 0) return;
    let alive = true;
    void (async () => {
      // Batch the results (flushed in chunks) instead of one setState per message.
      let batch: Record<string, { text: string; key?: string }> = {};
      const flush = (): void => {
        const entries = batch;
        batch = {};
        if (Object.keys(entries).length === 0) return;
        setOutboundTranslations((prev) => {
          const next = { ...prev };
          for (const [mid, v] of Object.entries(entries)) {
            if (next[mid] === undefined) next[mid] = v;
          }
          return next;
        });
      };
      for (const m of pending) {
        // Route through the shared translation cache (1e) so an outbound preview de-dupes with inbound
        // and with itself across re-renders, instead of calling /v1/translate directly each time. It is
        // best-effort and never throws: null means a transient failure or cooldown, so leave the id
        // undefined for a later pass to retry. Empty string means "no preview" (same language).
        const res = await translateInbound(bearer, m.body ?? '', target, myIdRef.current ?? undefined, outboundRegisterRef.current, id);
        if (!alive) return;
        if (res === null) continue;
        const preview = res.sameLanguage ? '' : res.translatedText;
        batch[m.id] = { text: preview, ...(res.translationKey ? { key: res.translationKey } : {}) };
        if (Object.keys(batch).length >= 6) flush();
      }
      if (alive) flush();
    })();
    return () => {
      alive = false;
    };
  }, [messages, counterpartLang, id, outboundRegister, outboundAddrSettled]);


  // Clear chat FOR ME (settings slice 3): server hides my history (cleared_before),
  // local caches purge (message cache eviction also purges the sqlite search corpus),
  // and the visible list empties. The other members see nothing change.
  const handleClearChat = useCallback(async () => {
    try {
      const bearer = bearerRef.current;
      if (!bearer) return;
      await api.clearConversation(bearer, id);
      removeCachedMessages(id);
      setMessages([]);
    } catch {
      Alert.alert(t('Clear chat'), t('Could not clear this chat. Try again.'));
    }
  }, [id]);

  const handleToggleBlock = useCallback(async () => {
    if (!otherIdentityId) return;
    setOverflowBusy(true);
    try {
      const bearer = await getToken();
      if (blocked) {
        await api.unblockIdentity(bearer, otherIdentityId);
        setBlocked(false);
      } else {
        await api.blockIdentity(bearer, otherIdentityId);
        setBlocked(true);
        // After blocking from the thread, go back to the list
        router.back();
      }
      setOverflowOpen(false);
    } catch {
      // Leave state unchanged but SAY it failed: the menu already closed, so silence here read
      // as success (for Block, a safety-critical lie: the user walks away believing it stuck).
      Alert.alert(t('That did not go through'), t('Check your connection and try again.'));
    } finally {
      setOverflowBusy(false);
    }
  }, [otherIdentityId, blocked, getToken, router]);

  // Resolve friend status with the 1:1 counterpart so the overflow shows Add friend vs Unfriend.
  // Mirrors web ConversationActionsMenu.refreshFriend exactly.
  const refreshFriend = useCallback(async () => {
    if (!otherIdentityId || !myId) {
      setFriend(null);
      return;
    }
    try {
      const bearer = bearerRef.current || (await getToken());
      const conns = await api.listConnections(bearer, true);
      const c = conns.find((x) => x.identityA === otherIdentityId || x.identityB === otherIdentityId);
      if (!c) {
        setFriend({ status: 'none' });
        return;
      }
      const iAmA = c.identityA === myId;
      const mine = iAmA ? c.confirmedByA : c.confirmedByB;
      const theirs = iAmA ? c.confirmedByB : c.confirmedByA;
      setFriend({ status: mine && theirs ? 'friend' : theirs && !mine ? 'incoming' : 'pending', relId: c.id });
    } catch {
      setFriend(null);
    }
  }, [otherIdentityId, myId, getToken]);

  useEffect(() => {
    void refreshFriend();
  }, [refreshFriend]);

  // Add friend (also completes an incoming request to mutual, same as web). 1:1 only.
  const handleAddFriend = useCallback(async () => {
    if (!otherIdentityId) return;
    setOverflowBusy(true);
    try {
      const bearer = await getToken();
      await api.connect(bearer, otherIdentityId);
      await refreshFriend();
    } catch {
      // Leave state unchanged but SAY it failed: the menu already closed, so silence here read
      // as success (for Block, a safety-critical lie: the user walks away believing it stuck).
      Alert.alert(t('That did not go through'), t('Check your connection and try again.'));
    } finally {
      setOverflowBusy(false);
    }
  }, [otherIdentityId, getToken, refreshFriend]);

  // Unfriend: end a confirmed connection. 1:1 only.
  const handleUnfriend = useCallback(async () => {
    if (!friend?.relId) return;
    setOverflowBusy(true);
    try {
      const bearer = await getToken();
      await api.unfriend(bearer, friend.relId);
      await refreshFriend();
    } catch {
      // Leave state unchanged but SAY it failed: the menu already closed, so silence here read
      // as success (for Block, a safety-critical lie: the user walks away believing it stuck).
      Alert.alert(t('That did not go through'), t('Check your connection and try again.'));
    } finally {
      setOverflowBusy(false);
    }
  }, [friend, getToken, refreshFriend]);

  // Per-conversation mute (Messenger/WhatsApp): silence this chat's push for a duration. next is an ISO
  // expiry (8h / 1 week from now, or 2999 for "always") or null to unmute. Optimistic, rolls back on error.
  const handleSetMute = useCallback(
    async (next: string | null) => {
      setOverflowOpen(false);
      const prevVal = convo?.mutedUntil;
      setConvo((p) => (p ? { ...p, mutedUntil: next ?? undefined } : p));
      try {
        const bearer = await getToken();
        await api.muteConversation(bearer, id, next);
      } catch {
        setConvo((p) => (p ? { ...p, mutedUntil: prevVal } : p));
      }
    },
    [convo?.mutedUntil, id, getToken],
  );

  // handleSubmitReport moved into ReportSheet (god-file split, 2026-06-17).

  // ---------------------------------------------------------------------------
  // Request banner handlers
  // ---------------------------------------------------------------------------

  const handleAcceptRequest = useCallback(async () => {
    setRequestBusy(true);
    try {
      const bearer = await getToken();
      await api.acceptConversation(bearer, id);
      setRequestPending(false);
    } catch {
      // Leave pending but say so; a mute Accept tap reads as a broken button.
      Alert.alert(t('That did not go through'), t('Check your connection and try again.'));
    } finally {
      setRequestBusy(false);
    }
  }, [getToken, id]);

  const handleDeclineRequest = useCallback(async () => {
    setRequestBusy(true);
    try {
      const bearer = await getToken();
      await api.declineConversation(bearer, id);
      setRequestPending(false);
      router.back();
    } catch {
      setRequestBusy(false);
    }
  }, [getToken, id, router]);

  const handleBlockAndDeclineRequest = useCallback(async () => {
    setRequestBusy(true);
    try {
      const bearer = await getToken();
      if (requesterId) await api.blockIdentity(bearer, requesterId);
      await api.declineConversation(bearer, id);
      setRequestPending(false);
      router.back();
    } catch {
      setRequestBusy(false);
    }
  }, [getToken, id, requesterId, router]);

  // ---------------------------------------------------------------------------
  // Build list items (memoized)
  // ---------------------------------------------------------------------------

  // messages is stored newest-first (inverted FlatList). Build items from ascending order.
  // Wait for myId — otherwise every group renders mine=false then flips sides once it lands.
  const listItems = useMemo<ListItem[]>(() => {
    if (!myId) return [];
    const ascending = [...messages].reverse();
    const items = buildListItems(ascending, myId, profiles, firstUnreadId);
    // Reverse for the inverted FlatList (newest item at data[0]).
    return items.reverse();
  }, [messages, myId, profiles, firstUnreadId]);

  // ITEM 22: mirror listItems into a ref so the stable onViewableItemsChanged callback can read
  // the current item set (e.g. to decide if there is only one day) without being recreated.
  useEffect(() => {
    listItemsRef.current = listItems;
  }, [listItems]);

  // Telegram: on open, scroll so the "Unread messages" divider sits near the top with the unread
  // messages below it (the list otherwise opens at the newest). Runs once per open; onScrollToIndexFailed
  // handles the not-yet-measured case. For a small unread block the scroll clamps to the bottom anyway.
  useEffect(() => {
    if (didUnreadScrollRef.current || !firstUnreadId) return;
    const idx = listItems.findIndex((it) => it.kind === 'unread');
    if (idx < 0) return;
    didUnreadScrollRef.current = true;
    requestAnimationFrame(() => {
      try {
        flatListRef.current?.scrollToIndex({ index: idx, viewPosition: 1, animated: false });
      } catch { /* onScrollToIndexFailed will recover */ }
    });
  }, [listItems, firstUnreadId]);

  // ---------------------------------------------------------------------------
  // Styles
  // ---------------------------------------------------------------------------

  // Memoized so the (large) StyleSheet is built once per theme, not on every render. This screen
  // re-renders constantly (every keystroke, every translation arrival, every typing/scroll event)
  // and nearly every child reads `styles`, so rebuilding it each render was a real per-render cost.
  const styles = useMemo(() => makeStyles(theme), [theme]);

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  const renderReactionChips = (m: MessageDto) => {
    if (!m.reactions || m.reactions.length === 0) return null;
    return (
      <View style={styles.reactionChips}>
        {m.reactions.map((r) => (
          <TouchableOpacity
            key={r.emoji}
            onPress={() => void handleReact(m.id, r.emoji)}
            style={[
              styles.reactionChip,
              r.mine
                ? { backgroundColor: theme.grapeSoft, borderColor: theme.grapeSoft }
                : { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
            activeOpacity={0.75}
          >
            <Text style={styles.reactionEmoji}>{r.emoji}</Text>
            {r.count > 1 ? (
              <Text style={[styles.reactionCount, { color: r.mine ? theme.grape : theme.fg2 }]}>{r.count}</Text>
            ) : null}
          </TouchableOpacity>
        ))}
      </View>
    );
  };

  /**
   * WhatsApp-style in-bubble quoted reply block.
   * Rendered inside the bubble, above the message text.
   * Tapping scrolls to the original message (best-effort).
   */
  const renderInBubbleQuote = (replyId: string, mine: boolean) => {
    const original = messages.find((m) => m.id === replyId);
    if (!original) return null;

    const senderName =
      profiles.get(original.senderIdentityId)?.displayName ??
      (original.senderIdentityId === myId ? t('You') : t('Unknown'));

    const isPhoto = isPhotoMsg(original);
    const snippet = msgSnippet(original);
    const photoUrl = isPhoto
      ? (original.payload?.fileUrl as string | undefined)
      : undefined;

    // Outgoing bubbles are now light (sun), so the quote uses dark-ink tones on
    // mine as well as theirs (white-on-color would vanish on the pink fill).
    const barColor = mine ? theme.sunDeep : theme.grape;
    const quoteBg = mine ? 'rgba(74,58,85,0.10)' : theme.grapeSoft;
    const nameColor = mine ? theme.sunDeep : theme.grapeDeep;
    const snippetColor = mine ? theme.inkSoft : theme.fg2;

    const handleTapQuote = () => {
      // Scroll to the original if it is in the loaded list.
      // listItems is newest-first (inverted). Find by message id.
      const idx = listItems.findIndex(
        (item) => item.kind === 'group' && (item as MessageGroup).messages.some((mm) => mm.id === replyId),
      );
      if (idx >= 0) {
        flatListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
      }
    };

    return (
      <TouchableOpacity
        onPress={handleTapQuote}
        activeOpacity={0.7}
        style={[styles.inBubbleQuote, { backgroundColor: quoteBg, borderLeftColor: barColor }]}
        accessibilityLabel={t('Jump to original message')}
      >
        <View style={styles.inBubbleQuoteContent}>
          <Text
            style={[styles.inBubbleQuoteName, { color: nameColor }]}
            numberOfLines={1}
          >
            {senderName}
          </Text>
          <View style={styles.inBubbleQuoteRow}>
            {isPhoto && photoUrl ? (
              <>
                {/* The thumbnail is wrapped in a FIXED, overflow-hidden box. On the new
                    architecture (Fabric) a bare remote <Image> leaks its intrinsic pixel
                    height into the parent's measurement, which blew a photo-reply bubble up
                    to thousands of points tall (an iPhone photo is ~5376px) and blanked the
                    thread. The clamped wrapper stops the intrinsic size from propagating. */}
                <View style={styles.inBubbleQuoteThumbWrap}>
                  <Image
                    source={{ uri: abs(photoUrl) }}
                    style={StyleSheet.absoluteFill}
                    resizeMode="cover"
                    accessibilityLabel="photo"
                  />
                </View>
                <Text
                  style={[styles.inBubbleQuoteSnippet, { color: snippetColor }]}
                  numberOfLines={1}
                >
                  {t('Image')}
                </Text>
              </>
            ) : (
              <Text
                style={[styles.inBubbleQuoteSnippet, { color: snippetColor }]}
                numberOfLines={1}
              >
                {snippet}
              </Text>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const renderBubble = (
    m: MessageDto,
    mine: boolean,
    group: MessageGroup,
    isLast: boolean,
    onSwipeReply: (msg: MessageDto) => void,
    runPos: RunPos = 'single',
  ) => {
    // ITEM 18: per-bubble corner radii so a same-sender run reads as one connected
    // column (WhatsApp/Telegram). The OUTER corners of the run stay round (22); the
    // INNER corners where two bubbles touch collapse to a small radius (6). The tail
    // (the 7px pointer: bottom-right for mine, bottom-left for theirs) shows only on the
    // visually-last (newest, bottom) bubble of the run. A single-message run keeps the
    // full shape with tail. Returned as a style object that overrides the static
    // bubbleMine/bubbleTheirs radii for text + image bubbles (stickers/voice/video/
    // tombstone keep their own branches untouched).
    const runRadii = bubbleRunRadii(mine, runPos);
    // ROBUST RENDER (temporary): a component inside the rich bubble (inline image / translation
    // toggle / file card) collapses to zero height inside the inverted FlatList on the new
    // architecture, which blanks the entire thread. Until that one cell is isolated, render a
    // bubble that always measures correctly so conversations are visible and usable. Flip
    // useRobustRender to false to fall through to the rich render below.
    const useRobustRender: boolean = true;
    if (useRobustRender) {
      // Deleted tombstone: a deleted message becomes a muted, italic "This message was
      // deleted" pill instead of vanishing (a silent disappearance looks like a bug). No
      // reactions, no tail emphasis, no long-press menu. The text + timestamp guarantee a
      // non-zero height so the cell never collapses the thread.
      if (m.deleted) {
        return (
          <View key={m.id} style={[styles.bubble, styles.tombstoneBubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
            <Text style={[styles.tombstoneText, { color: theme.fg3 }]}>{t('This message was deleted')}</Text>
            <Text style={[styles.bubbleTime, { color: theme.fg3 }]}>{formatHHMM(m.sentAt)}</Text>
          </View>
        );
      }

      // Stickers render large and borderless (lifted from the dead rich branch): the art
      // image at ~100px, or the mapped emoji at ~64px when there is no artUrl. No bubble
      // background, no border, no shadow, no translation tag. The glyph/image plus the small
      // timestamp guarantee a non-zero height. emojiFor() always returns a glyph (✨ fallback),
      // so the emoji path is always safe; the bubble fallback below is unreachable in practice
      // but kept so a future empty-glyph state degrades to a text bubble rather than a blank.
      if (m.type === 'sticker') {
        const slug = (m.payload?.stickerSlug as string | undefined) ?? '';
        const artUrl = (m.payload?.artUrl as string | undefined) ?? '';
        const glyph = emojiFor(slug);
        if (artUrl || glyph) {
          return (
            <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
              <TouchableWithoutFeedback
                delayLongPress={400}
                onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
              >
                <View style={[styles.stickerWrap, mine ? styles.stickerWrapMine : styles.stickerWrapTheirs]}>
                  {artUrl ? (
                    <Image
                      source={{ uri: abs(artUrl) ?? '' }}
                      style={styles.stickerImage}
                      resizeMode="contain"
                      accessibilityLabel={slug || 'sticker'}
                    />
                  ) : (
                    <Text style={styles.stickerEmoji}>{glyph}</Text>
                  )}
                  <View style={styles.stickerMetaRow}>
                    <Text style={[styles.bubbleTime, styles.stickerTime, { color: theme.fg3 }]}>
                      {formatHHMM(m.sentAt)}
                    </Text>
                    {/* ITEM 24: outgoing status tick on a sticker. */}
                    {mine ? (
                      <View style={styles.statusTick}>
                        <StatusTick status={outgoingStatus(m)} color={theme.fg3} />
                      </View>
                    ) : null}
                  </View>
                  {renderReactionChips(m)}
                </View>
              </TouchableWithoutFeedback>
            </SwipeableMessage>
          );
        }
        // Fall through to the text bubble below (no art, no glyph): keeps a non-zero height.
      }

      // Voice notes use the self-contained player (it always measures a non-zero height, so it is
      // safe inside the inverted list). Tap to play/pause; long-press for the menu.
      if (m.type === 'voice') {
        return (
          <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
            <TouchableWithoutFeedback
              delayLongPress={400}
              onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
            >
              <View>
                <VoiceBubble audioUrl={(m.payload?.fileUrl as string | undefined) ?? ''} mine={mine} sentAt={m.sentAt} theme={theme} />
                {renderReactionChips(m)}
              </View>
            </TouchableWithoutFeedback>
          </SwipeableMessage>
        );
      }

      const trR = !mine ? translations[m.id] : undefined;
      // A message is translatable when it has a real translation in a different language, AND the
      // conversation is not set to "original only" (in which case we show the original as the primary
      // text with no translation and no TRANSLATED tag).
      const canToggle = !!trR?.result && !trR.result.sameLanguage && translationDisplay !== 'original';

      // Photos arrive as either 'media' or 'file_share'; both render inline.
      const hasFile = m.type === 'media' || m.type === 'file_share';
      const mUrl = hasFile ? (m.payload?.fileUrl as string | undefined) : undefined;
      const mCT = hasFile ? ((m.payload?.contentType as string | undefined) ?? '') : '';
      const fileName = (m.payload?.name as string | undefined) ?? m.body ?? '';
      const fileSize = (m.payload?.size as number | undefined) ?? 0;
      // Video detection mirrors the dead rich branch: a video/* content type or a known
      // video extension on either the url or the original file name. Checked before isImg so
      // a video never falls through to the "📷 file" text row.
      const isVid =
        !!mUrl &&
        (mCT.startsWith('video/') ||
          /\.(mp4|mov|m4v|webm|qt|3gp)$/i.test(mUrl) ||
          /\.(mp4|mov|m4v|webm|qt|3gp)$/i.test(fileName));
      const isImg =
        !isVid &&
        !!mUrl &&
        (mCT.startsWith('image/') ||
          mUrl.startsWith('file://') ||
          /\.(jpe?g|png|gif|webp|heic)$/i.test(mUrl) ||
          /\.(jpe?g|png|gif|webp|heic)$/i.test(fileName));

      // Tag text mirrors the web .xltag (TRANSLATED <lang> / ORIGINAL). No "see original" link:
      // tapping the bubble toggles between translated and original (handled in onPress below).

      // Stickers (borderless) and videos (inline player) are rendered separately below; they
      // never use this text content. Files/photos/text do.
      let content: string;
      if (m.type === 'file_share' && !isImg && !isVid) content = '📎  ' + (fileName || t('File')) + (fileSize > 0 ? '   ·   ' + formatBytes(fileSize) : '');
      else if (m.type === 'media' && !isImg && !isVid) content = '📷 ' + (fileName || t('Image'));
      // Translatable inbound message: always show the translation as the primary text; the
      // original now sits muted underneath (the design's bilingual layout), not behind a toggle.
      else content = (canToggle ? trR!.result.translatedText : (m.body ?? '')) || (isImg || isVid ? '' : '…');
      // The muted secondary line under the bubble text: the ORIGINAL for an inbound translation,
      // or the outbound-preview translation for my own message. Empty = no second line.
      const outboundEntry = mine && m.type === 'text' ? outboundTranslations[m.id] : undefined;
      const outboundPreview = outboundEntry?.text ?? '';
      const secondaryLine = canToggle ? (m.body ?? '') : outboundPreview;
      const sparkleTagText = canToggle
        ? `✦ ${t('Translated').toUpperCase()}`
        : outboundPreview
          ? `✦ ${t('Sent in')} ${languageLabel(counterpartLang)}`.toUpperCase()
          : '';

      // ITEM 4: content-to-messaging bridge cards. A story-reply or shared-moment rides inside a
      // normal text message's payload (no backend change). Read the hints defensively; when one
      // is present the bubble renders a tappable card ABOVE the normal text. Both cards have a
      // fixed-size thumbnail or real text content, so the cell always measures a non-zero height.
      const storyReplyRef =
        m.payload && (m.payload.storyReply as StoryReplyRef | undefined)?.kind === 'story_reply'
          ? (m.payload.storyReply as StoryReplyRef)
          : undefined;
      const sharedMomentRef =
        m.payload && (m.payload.sharedMoment as SharedMomentRef | undefined)?.kind === 'shared_moment'
          ? (m.payload.sharedMoment as SharedMomentRef)
          : undefined;
      const hasContentRefCard = !!storyReplyRef || !!sharedMomentRef;

      // Jumbo emoji: a text body that is only 1 to 3 emoji renders large and borderless (like a
      // sticker), with no bubble background or border. Skipped when there is a translation to
      // toggle (so that UX is never lost), a quoted reply (so the quote context is kept), or a
      // content-ref card (so the card is never dropped). The glyphs plus the small timestamp
      // guarantee a non-zero height.
      if (m.type === 'text' && !canToggle && !m.replyToMessageId && !hasContentRefCard && isJumboEmoji(m.body ?? '')) {
        return (
          <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
            <TouchableWithoutFeedback
              delayLongPress={400}
              onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
            >
              <View style={[styles.stickerWrap, mine ? styles.stickerWrapMine : styles.stickerWrapTheirs]}>
                <Text style={styles.jumboEmoji}>{(m.body ?? '').trim()}</Text>
                <View style={styles.metaRow}>
                  {m.editedAt ? (
                    <Text style={[styles.editedMarker, { color: theme.fg3 }]}>{t('edited')}</Text>
                  ) : null}
                  <Text style={[styles.bubbleTime, styles.stickerTime, { color: theme.fg3 }]}>
                    {formatHHMM(m.sentAt)}
                  </Text>
                  {/* ITEM 24: outgoing status tick on a jumbo-emoji bubble. */}
                  {mine ? (
                    <View style={styles.statusTick}>
                      <StatusTick status={outgoingStatus(m)} color={theme.fg3} />
                    </View>
                  ) : null}
                </View>
                {renderReactionChips(m)}
              </View>
            </TouchableWithoutFeedback>
          </SwipeableMessage>
        );
      }

      return (
        <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
          <TouchableWithoutFeedback
            delayLongPress={400}
            onPress={() => {
              // Tap a photo to open it full screen; tap a file to open it; a video uses its own
              // native controls. Tapping any other bubble (text/translation) reveals/hides the muted
              // ORIGINAL second line for THAT message ONLY (per-message, see setShownOriginals below).
              // My own sent bubbles show their translation by default ("See what the other person sees").
              if (isVid) return;
              if (isImg && mUrl) { openLightbox(mUrl); return; }
              if (m.type === 'file_share' && mUrl) {
                const href = abs(mUrl);
                if (href) Linking.openURL(href).catch(() => {});
                return;
              }
              // Tapping a bubble flips the whole conversation between showing just the translation and
              // showing the original underneath it; it stays until tapped again or changed in the
              // conversation's NarraDeepMind sheet (Tan, 2026-06-16/17). "Original only" is chosen from
              // the sheet; a tap from there reveals the translation alongside ('both'). The content-height
              // re-pin below keeps the inverted thread from jumping when all bubbles resize together.
              setTranslationDisplay(translationDisplay === 'both' ? 'translated' : 'both');
            }}
            onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
          >
            <View>
              <View
                style={[
                  styles.bubble,
                  mine ? styles.bubbleMine : styles.bubbleTheirs,
                  mine
                    ? { backgroundColor: theme.sun, borderColor: theme.sunDeep }
                    : { backgroundColor: theme.surface, borderColor: theme.border },
                  // ITEM 18: connect the run (overrides the static tail/full radii above).
                  runRadii,
                  // ITEM 20 (text only): reserve trailing space at the bottom-right so the
                  // absolutely-positioned time never overlaps the last line of text. Images
                  // and videos keep their own meta row below, so no reserve there.
                  !isImg && !isVid ? styles.bubbleTextWithCornerTime : null,
                ]}
              >
                {/* Reply context: the quoted message, tappable to scroll to the original. */}
                {m.replyToMessageId ? renderInBubbleQuote(m.replyToMessageId, mine) : null}
                {/* ITEM 4: content-to-messaging bridge cards, rendered above the reply text.
                    A story-reply card opens that author's story; a shared-moment card opens the
                    moment. Both measure a non-zero height (thumbnail or text content). */}
                {storyReplyRef ? (
                  <StoryReplyCard
                    refData={storyReplyRef}
                    mine={mine}
                    theme={theme}
                    onPress={() => router.push(`/story/${storyReplyRef.authorIdentityId}` as never)}
                  />
                ) : null}
                {sharedMomentRef ? (
                  <SharedMomentCard
                    refData={sharedMomentRef}
                    mine={mine}
                    theme={theme}
                    onPress={() => router.push(`/moment/${sharedMomentRef.momentId}` as never)}
                  />
                ) : null}
                {sparkleTagText ? (
                  // Design's ✦ tag (.tag): green "TRANSLATED" inbound, mauve "SENT IN <lang>" outbound.
                  <Text
                    style={{
                      fontSize: 9,
                      fontFamily: fonts.bodyExtraBold,
                      letterSpacing: 0.36,
                      marginBottom: 3,
                      color: mine ? '#9c5e78' : '#7bae93',
                    }}
                    numberOfLines={1}
                  >
                    {sparkleTagText}
                  </Text>
                ) : null}
                {isImg ? (
                  // ITEM 15: single inline-photo renderer. Real aspect ratio inside a capped
                  // box, space reserved before decode (no inverted-list jump), rounded to match
                  // the bubble, spinner while loading, labeled fallback on a broken url. Tap opens
                  // the lightbox; long-press still raises the reaction/menu (handled here since the
                  // photo swallows the bubble's own TouchableWithoutFeedback press).
                  <View style={{ marginBottom: 4 }}>
                    <PhotoBubble
                      url={mUrl ?? ''}
                      name={fileName}
                      mine={mine}
                      radii={bubbleRunRadii(mine, runPos)}
                      serverW={typeof m.payload?.width === 'number' ? (m.payload.width as number) : undefined}
                      serverH={typeof m.payload?.height === 'number' ? (m.payload.height as number) : undefined}
                      onPress={() => { if (mUrl) openLightbox(mUrl); }}
                      onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
                      theme={theme}
                    />
                  </View>
                ) : isVid ? (
                  // Video: a real playable poster (first frame) with native play + fullscreen
                  // controls, lifted from the dead rich branch. expo-video never autoplays and
                  // only mounts on-screen, and the fixed 220x280 frame always measures non-zero
                  // height (so the cell never collapses the thread). A duration badge overlays
                  // the corner when the payload carries one.
                  <View style={styles.videoWrap}>
                    <InlineVideoBubble url={mUrl ?? ''} />
                    {typeof m.payload?.durationSec === 'number' && (m.payload.durationSec as number) > 0 ? (
                      <View style={styles.videoDurationBadge} pointerEvents="none">
                        <Text style={styles.videoDurationText}>{formatDuration(m.payload.durationSec as number)}</Text>
                      </View>
                    ) : null}
                  </View>
                ) : hasContentRefCard && !(m.body ?? '').trim() ? (
                  // A bare share (a moment shared with no typed caption, or a story-reply that is
                  // somehow empty): the card carries the meaning, so skip the "…" placeholder text.
                  // The card itself guarantees the bubble's non-zero height.
                  null
                ) : (
                  <Text
                    selectable
                    style={[styles.bubbleText, { color: mine ? theme.onSun : theme.ink }]}
                  >
                    {linkify(content, mine ? theme.onSun : theme.grapeDeep)}
                  </Text>
                )}
                {/* The muted second language under a hairline (the design's .og): the ORIGINAL for an
                    inbound translation, or my message in the counterpart's language for an outbound one.
                    My outbound preview shows when "See what the other person sees" is on (Settings), except
                    in "original only" mode; a received original shows when this chat is set to "both". */}
                {((mine && outboundOn && translationDisplay !== 'original') || (!mine && translationDisplay === 'both')) && secondaryLine ? (
                  <Text selectable style={[styles.ogLine, { color: mine ? theme.onSun : theme.ink }]}>
                    {secondaryLine}
                  </Text>
                ) : null}
                {/* "fix translation" link: under a received translation (inbound) AND under my own
                    outbound preview (so I can correct how my message reads for them). A passive
                    correction that teaches NarraLanguage. After a fix it shows whether the system
                    recorded it: a spinner while saving, a green check once cached, a red X if not. */}
                {(canToggle && trR?.result.translationKey) || (outboundEntry?.key && outboundPreview) ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
                    <TouchableOpacity
                      onPress={() =>
                        canToggle && trR?.result.translationKey
                          ? handleFixTranslation(m.id, trR!.result.translatedText, trR!.result.translationKey, m.body ?? '', 'inbound')
                          : handleFixTranslation(m.id, outboundEntry!.text, outboundEntry!.key, m.body ?? '', 'outbound')
                      }
                      hitSlop={{ top: 4, bottom: 4, left: 6, right: 6 }}
                      accessibilityRole="button"
                      accessibilityLabel={t('fix translation')}
                    >
                      <Text style={{ fontSize: 10, textDecorationLine: 'underline', color: mine ? theme.sunDeep : theme.fg3, opacity: 0.7 }}>
                        {fixStatus[m.id] === 'saved' ? t('fixed') : t('fix translation')}
                      </Text>
                    </TouchableOpacity>
                    {fixStatus[m.id] === 'saving' ? (
                      <View style={{ transform: [{ scale: 0.7 }] }}>
                        <ActivityIndicator size="small" color={mine ? theme.sunDeep : theme.fg3} />
                      </View>
                    ) : fixStatus[m.id] === 'saved' ? (
                      <FixStatusMark ok />
                    ) : fixStatus[m.id] === 'failed' ? (
                      <FixStatusMark ok={false} />
                    ) : null}
                  </View>
                ) : null}
                {/* ITEM 20: for a plain TEXT bubble, tuck the time (+ optional "edited") into
                    the bottom-right corner (WhatsApp/Telegram). The bubble reserves trailing
                    space via bubbleTextWithCornerTime, so the absolute corner never overlaps
                    the last line. Images and videos keep the normal meta row below the media,
                    where there is no overlap risk. */}
                {!isImg && !isVid ? (
                  <View style={styles.cornerMeta} pointerEvents="none">
                    {m.editedAt ? (
                      <Text style={[styles.editedMarkerInline, { color: mine ? theme.sunDeep : theme.fg3 }]}>
                        {t('edited')}
                      </Text>
                    ) : null}
                    <Text style={[styles.bubbleTime, styles.cornerMetaTime, { color: mine ? theme.sunDeep : theme.fg3 }]}>
                      {formatHHMM(m.sentAt)}
                    </Text>
                    {/* ITEM 24: outgoing status tick (clock -> single -> double), tinted to the time. */}
                    {mine ? (
                      <View style={styles.statusTick}>
                        <StatusTick status={outgoingStatus(m)} color={theme.sunDeep} />
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <View style={styles.metaRow}>
                    {m.editedAt ? (
                      <Text style={[styles.editedMarker, { color: mine ? theme.sunDeep : theme.fg3 }]}>
                        {t('edited')}
                      </Text>
                    ) : null}
                    <Text style={[styles.bubbleTime, { color: mine ? theme.sunDeep : theme.fg3 }]}>
                      {formatHHMM(m.sentAt)}
                    </Text>
                    {/* ITEM 24: outgoing status tick on image/video bubbles. */}
                    {mine ? (
                      <View style={styles.statusTick}>
                        <StatusTick status={outgoingStatus(m)} color={theme.sunDeep} />
                      </View>
                    ) : null}
                  </View>
                )}
              </View>
              {!mine && (m.scamRisk?.score ?? 0) > 0 ? (
                <View
                  style={{
                    maxWidth: '80%',
                    alignSelf: 'flex-start',
                    marginTop: 3,
                    backgroundColor: theme.coralSoft,
                    borderRadius: 8,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                  }}
                >
                  <Text style={{ fontSize: 10.5, fontFamily: fonts.bodySemiBold, color: theme.coral, lineHeight: 14 }}>
                    {t('Possible scam: be careful with links or requests for money.')}
                  </Text>
                </View>
              ) : null}
              {renderReactionChips(m)}
            </View>
          </TouchableWithoutFeedback>
        </SwipeableMessage>
      );
    }

    const tr = !mine ? translations[m.id] : undefined;
    const hasTranslation = !!tr?.result && !tr.result.sameLanguage;
    const displayText = hasTranslation && !tr!.showingOriginal
      ? tr!.result.translatedText
      : (m.body ?? '');

    // Sticker: large emoji (or image), no bubble background. No translation on stickers.
    if (m.type === 'sticker') {
      const slug = (m.payload?.stickerSlug as string | undefined) ?? '';
      const artUrl = (m.payload?.artUrl as string | undefined) ?? '';
      const stickerContent = artUrl ? (
        <Image
          source={{ uri: abs(artUrl) }}
          style={styles.stickerImage}
          resizeMode="contain"
          accessibilityLabel={slug || 'sticker'}
        />
      ) : (
        <Text style={styles.stickerEmoji}>{emojiFor(slug)}</Text>
      );
      return (
        <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
          <TouchableWithoutFeedback
            delayLongPress={400}
            onLongPress={() => {
              setLongPressMenu({ message: m, mine });
              setReactionTarget(m);
            }}
          >
            <View style={[styles.stickerWrap, mine ? styles.stickerWrapMine : styles.stickerWrapTheirs]}>
              {stickerContent}
              {renderReactionChips(m)}
            </View>
          </TouchableWithoutFeedback>
        </SwipeableMessage>
      );
    }

    // Voice message: render as audio player bubble.
    if (m.type === 'voice') {
      return (
        <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
          <TouchableWithoutFeedback
            delayLongPress={400}
            onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
          >
            <View>
              <VoiceBubble
                audioUrl={(m.payload?.fileUrl as string | undefined) ?? ''}
                mine={mine}
                sentAt={m.sentAt}
                theme={theme}
              />
              {renderReactionChips(m)}
            </View>
          </TouchableWithoutFeedback>
        </SwipeableMessage>
      );
    }

    // File share: render as a tappable file card (icon + name + size).
    if (m.type === 'file_share') {
      const fileUrl = (m.payload?.fileUrl as string | undefined) ?? '';
      const fileName = (m.payload?.name as string | undefined) ?? m.body ?? 'File';
      const fileSize = (m.payload?.size as number | undefined) ?? 0;
      const contentType = (m.payload?.contentType as string | undefined) ?? '';
      // Images delivered as file_share still render inline.
      const isImageFile =
        contentType.startsWith('image/') ||
        /\.(jpe?g|png|gif|webp|heic)$/i.test(fileName);
      if (isImageFile && fileUrl) {
        return (
          <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
            <TouchableWithoutFeedback
              delayLongPress={400}
              onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
            >
              <View>
                <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, mine ? { backgroundColor: theme.sun, borderColor: theme.sunDeep } : { backgroundColor: theme.surface, borderColor: theme.border }, styles.bubbleImage]}>
                  {m.replyToMessageId ? renderInBubbleQuote(m.replyToMessageId, mine) : null}
                  <PhotoBubble
                    url={fileUrl}
                    name={fileName}
                    mine={mine}
                    radii={bubbleRunRadii(mine, 'single')}
                    onPress={() => openLightbox(fileUrl)}
                    theme={theme}
                  />
                  <Text style={[styles.bubbleTime, { color: mine ? theme.sunDeep : theme.fg3 }]}>{formatHHMM(m.sentAt)}</Text>
                </View>
                {renderReactionChips(m)}
              </View>
            </TouchableWithoutFeedback>
          </SwipeableMessage>
        );
      }
      return (
        <SwipeableMessage key={m.id} mine={mine} onTrigger={() => onSwipeReply(m)} theme={theme}>
          <TouchableWithoutFeedback
            delayLongPress={400}
            onLongPress={() => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
          >
            <View>
              <FileBubble
                fileUrl={fileUrl}
                fileName={fileName}
                fileSize={fileSize}
                mine={mine}
                sentAt={m.sentAt}
                replyQuote={m.replyToMessageId ? renderInBubbleQuote(m.replyToMessageId, mine) : null}
                theme={theme}
              />
              {renderReactionChips(m)}
            </View>
          </TouchableWithoutFeedback>
        </SwipeableMessage>
      );
    }

    const isMedia = m.type === 'media';
    const mediaUrl = isMedia ? (m.payload?.fileUrl as string | undefined) : undefined;
    const mediaContentType = isMedia ? (m.payload?.contentType as string | undefined) ?? '' : '';
    const isVideo = isMedia && (
      mediaContentType.startsWith('video/') ||
      /\.(mp4|mov|m4v|webm|qt)$/i.test(mediaUrl ?? '')
    );
    const isImage = isMedia && !isVideo && (
      mediaUrl?.startsWith('file://') ||
      mediaContentType.startsWith('image/') ||
      /\.(jpe?g|png|gif|webp|heic)$/i.test(mediaUrl ?? '')
    );

    // The full-bleed (zero-padding) image style only applies when we will actually show
    // a photo. A missing url renders a padded fallback card instead, which needs the
    // normal bubble padding so it does not sit flush to the edge.
    const showsInlineImage = isImage && !!mediaUrl;
    const showsInlineVideo = isVideo && !!mediaUrl;

    // Whether the text branch has anything to render. Without this guard, a text message
    // with an empty/whitespace body (and no translation), or an unknown message type that
    // falls through to here, paints a bare bubble with only a timestamp. Web parity:
    // MessagesPanel never renders an empty text bubble. We show a subtle placeholder.
    const trimmedDisplay = (displayText ?? '').trim();
    const hasTextContent = hasTranslation || trimmedDisplay.length > 0;

    // Per-corner radii + 1.5px border tokens from the handoff.
    //   them: TL18 TR18 BL5  BR18, surface bg, theme.border
    //   me:   TL18 TR18 BL18 BR5,  sun bg,     sunDeep border
    const bubbleStyle = [
      styles.bubble,
      mine ? styles.bubbleMine : styles.bubbleTheirs,
      mine
        ? { backgroundColor: theme.sun, borderColor: theme.sunDeep }
        : { backgroundColor: theme.surface, borderColor: theme.border },
      (showsInlineImage || showsInlineVideo) && styles.bubbleImage,
    ];

    const textColor = mine ? theme.onSun : theme.ink;
    const subColor = mine ? theme.sunDeep : theme.fg3;
    // Translation tag above the message: mint #7bae93 incoming, mauve #b07595 outgoing (web .xltag).
    const tagColor = mine ? '#b07595' : '#7bae93';
    const dividerColor = mine ? 'rgba(74,58,85,0.18)' : 'rgba(74,58,85,0.14)';
    const showTag = hasTranslation;
    const tagLabel = hasTranslation
      ? (tr!.showingOriginal
          ? t('original').toUpperCase()
          : `${t('translated')}${tr!.result.sourceLanguage ? ` ${languageLabel(tr!.result.sourceLanguage)}` : ''}`.toUpperCase())
      : '';

    const bubbleContent = (
      <TouchableWithoutFeedback
        key={m.id}
        delayLongPress={400}
        onLongPress={() => {
          setLongPressMenu({ message: m, mine });
          setReactionTarget(m);
        }}
      >
        <View>
          <View style={bubbleStyle}>
            {/* WhatsApp in-bubble quoted reply block */}
            {m.replyToMessageId ? renderInBubbleQuote(m.replyToMessageId, mine) : null}

            {isImage ? (
              // Image media (dead rich branch: useRobustRender is always true, so this debug
              // placeholder never mounts; the live path uses PhotoBubble above).
              <View style={{ width: 200, height: 100, backgroundColor: '#cdd6ee', borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 10, color: '#334' }}>[IMG] {(m.payload?.name as string | undefined) ?? m.body ?? 'photo'}</Text>
              </View>
            ) : showsInlineVideo ? (
              // Video media -- inline player: first frame + native controls, no autoplay.
              <InlineVideoBubble url={mediaUrl ?? ''} />
            ) : isMedia ? (
              // Other media (a file with no inline preview) -- link-style attachment.
              <Text style={[styles.bubbleText, { color: textColor }]}>
                {'📎 '}{(m.payload?.name as string | undefined) ?? m.body ?? 'Attachment'}
              </Text>
            ) : !hasTextContent ? (
              // Empty/whitespace text, or an unknown message type that fell through to here.
              // Render a subtle placeholder instead of a bare bubble with only a timestamp.
              <Text style={[styles.bubbleText, { color: subColor, fontStyle: 'italic' }]}>
                {m.type === 'text' ? t('(empty message)') : t('Unsupported message')}
              </Text>
            ) : (
              <>
                {/* Translation tag above the text: globe + uppercase label (web .xltag) */}
                {showTag ? (
                  <View style={styles.xlTagRow}>
                    <Text style={{ fontSize: 9, color: tagColor }}>{'🌐'}</Text>
                    <Text style={[styles.xlTag, { color: tagColor }]} numberOfLines={1}>
                      {tagLabel}
                    </Text>
                  </View>
                ) : null}
                <Text style={[styles.bubbleText, mine && styles.bubbleTextMine, { color: textColor }]}>
                  {displayText}
                  {m.editedAt ? (
                    <Text style={[styles.editedMarker, { color: subColor }]}>
                      {' '}{t('edited')}
                    </Text>
                  ) : null}
                </Text>

                {/* Original text below a thin divider, with the see-original toggle preserved. */}
                {hasTranslation ? (
                  <>
                    <View style={[styles.bubbleDivider, { backgroundColor: dividerColor }]} />
                    <Text style={[styles.bubbleOriginal, { color: textColor }]}>
                      {tr!.showingOriginal ? tr!.result.translatedText : (m.body ?? '')}
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleToggleOriginal(m.id)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    >
                      <Text style={[styles.translationToggle, { color: mine ? theme.sunDeep : theme.grapeDeep }]}>
                        {tr!.showingOriginal ? t('see translation') : t('see original')}
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </>
            )}

            <Text style={[styles.bubbleTime, { color: subColor }]}>
              {formatHHMM(m.sentAt)}
            </Text>
          </View>
          {renderReactionChips(m)}
        </View>
      </TouchableWithoutFeedback>
    );

    return (
      <SwipeableMessage
        key={m.id}
        mine={mine}
        onTrigger={() => onSwipeReply(m)}
        theme={theme}
      >
        {bubbleContent}
      </SwipeableMessage>
    );
  };

  const renderListItem = ({ item }: { item: ListItem }) => {
    if (item.kind === 'divider') {
      return (
        <View style={styles.dayDividerWrap}>
          <View style={styles.dayDividerPill}>
            <Text style={[styles.dayDividerLabel, { color: theme.fg3 }]}>
              {item.label}
            </Text>
          </View>
        </View>
      );
    }

    if (item.kind === 'unread') {
      return (
        <View style={styles.unreadDividerWrap}>
          <View style={[styles.unreadDividerLine, { backgroundColor: theme.grapeSoft }]} />
          <Text style={[styles.unreadDividerLabel, { color: theme.grape }]}>{t('Unread messages')}</Text>
          <View style={[styles.unreadDividerLine, { backgroundColor: theme.grapeSoft }]} />
        </View>
      );
    }

    // MessageGroup
    const group = item as MessageGroup;
    const { mine, senderProfile, messages: gMsgs } = group;

    const handleSwipeReply = (msg: MessageDto) => setReplyingTo(msg);

    // In the inverted FlatList, gMsgs[0] is the newest in the group.
    // For grouping display, the "first" visually (bottom of group in chat) is gMsgs[0].
    return (
      <View style={[styles.groupRow, mine ? styles.groupRowMine : styles.groupRowTheirs]}>
        {/* Avatar (theirs only, shown once per group at the bottom = first item in inverted list).
            Received messages keep the profile picture and the indent that makes room for it, in
            1:1 and groups alike. Outgoing (mine) bubbles still hug the right edge. */}
        {!mine ? (
          <View style={styles.avatarWrap}>
            <Avatar
              color={theme.primary}
              initial={initials(senderProfile?.displayName ?? '?')}
              uri={senderProfile?.avatarUrl}
              size={36}
            />
          </View>
        ) : null}

        {/* Bubbles column */}
        <View style={[styles.bubblesCol, mine ? styles.bubblesColMine : styles.bubblesColTheirs]}>
          {/* Sender name (theirs, only at the top of the group = last item in reversed array) */}
          {!mine && senderProfile ? (
            <Text style={[styles.senderName, { color: theme.fg2 }]} numberOfLines={1}>
              {senderProfile.displayName}
            </Text>
          ) : null}
          {/* ITEM 16: segment the group into render runs. A maximal run of >= 2 consecutive
              photo messages becomes ONE album mosaic; everything else stays a normal bubble.
              gMsgs is newest-first (inverted list); buildAlbumSegments preserves that order, so
              the run-position math below is unchanged. Defensive: a length-1 photo run, or a
              photo with no resolvable url, is emitted as a single bubble (never an album), so a
              weird payload degrades to individual images rather than blanking. */}
          {buildAlbumSegments(gMsgs).map((seg) => {
            if (seg.kind === 'album') {
              // The album spans the index range [seg.start, seg.end] of gMsgs. Replying swipes to
              // the newest photo in the run (gMsgs[seg.start]). The mosaic always measures a
              // non-zero height (fixed tile rows), so the cell can never collapse the thread.
              return (
                <AlbumBubble
                  key={`album-${seg.items[0]!.id}`}
                  messages={seg.items}
                  mine={mine}
                  onSwipeReply={handleSwipeReply}
                  onLongPress={(m) => { setLongPressMenu({ message: m, mine }); setReactionTarget(m); }}
                  onOpen={(startIndex, uris) => setLightbox({ uris, index: startIndex })}
                  theme={theme}
                />
              );
            }
            const i = seg.index;
            // ITEM 18: run position. gMsgs is in inverted (newest-first) order, so index 0
            // is the visual BOTTOM (newest) and the last index is the visual TOP (oldest).
            // A length-1 group is a single bubble (keeps the full shape + tail).
            const runPos: RunPos =
              gMsgs.length === 1
                ? 'single'
                : i === 0
                  ? 'last' // newest = visual bottom of the run (carries the tail)
                  : i === gMsgs.length - 1
                    ? 'first' // oldest = visual top of the run
                    : 'middle';
            const bubble = renderBubble(seg.message, mine, group, i === 0, handleSwipeReply, runPos);
            // A failed outgoing send gets a tappable "Tap to retry" under the bubble (the red "!"
            // tick already marks it). Tapping resends with the same idempotency key, so no duplicate.
            if (mine && seg.message.failed) {
              return (
                <View key={`retry-${seg.message.id}`}>
                  {bubble}
                  <Pressable
                    onPress={() => handleResend(seg.message)}
                    hitSlop={8}
                    style={{ alignSelf: 'flex-end', paddingRight: 6, paddingTop: 1 }}
                  >
                    <Text style={{ color: '#E5484D', fontSize: 11, fontWeight: '600' }}>
                      {t('Not delivered. Tap to retry')}
                    </Text>
                  </Pressable>
                </View>
              );
            }
            return bubble;
          })}
        </View>

        {/* Spacer on mine side so avatar doesn't need to be there */}
        {mine ? <View style={styles.avatarSpacer} /> : null}
      </View>
    );
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  // Show "Saved messages" when this is the user's self-conversation (mirrors the web).
  // Detection: the conversation id matches savedConvId, OR it has only one member (myself).
  const isSavedMessages =
    (savedConvId !== null && id === savedConvId) ||
    ((convo?.memberIds ?? []).length === 1 && (convo?.memberIds ?? [])[0] === myId);

  // Header tap target: a group opens group-info (members, add/remove, leave); a 1:1
  // opens the other person's profile. Plain function (not a hook) so it is safe in
  // this render-prep region regardless of any early returns above.
  const headerTappable = !isSavedMessages && (isGroup || !!otherIdentityId);
  const openHeaderTarget = () => {
    if (isSavedMessages) return;
    if (isGroup) {
      router.push(`/group/${id}` as never);
      return;
    }
    if (otherIdentityId) setProfileViewId(otherIdentityId);
  };

  const displayHeaderName = isSavedMessages ? t('Saved messages') : headerName;
  const headerInitials = isSavedMessages ? '★' : initials(displayHeaderName);
  const verBadge = !isSavedMessages && otherProfile ? verificationBadge(otherProfile.verificationTier) : '';
  const autoTranslateOn = !!prefs?.autoTranslate;

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <ActivityIndicator color={theme.primary} size="large" />
      </View>
    );
  }

  // WhatsApp composer reply preview: resolve sender name for the staged reply.
  const replyingToSenderName = replyingTo
    ? (profiles.get(replyingTo.senderIdentityId)?.displayName ??
      (replyingTo.senderIdentityId === myId ? t('You') : t('Unknown')))
    : null;
  const replyingToIsPhoto = replyingTo ? isPhotoMsg(replyingTo) : false;
  const replyingToPhotoUrl = replyingToIsPhoto
    ? (replyingTo?.payload?.fileUrl as string | undefined)
    : undefined;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: wallpaperColor(wallpaper) ?? theme.chatBg }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        {/* Header */}
        <View
          style={[
            styles.header,
            { backgroundColor: theme.bg, borderBottomColor: theme.border, paddingTop: insets.top + 12 },
          ]}
        >
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.back()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel={t('Back')}
          >
            <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
              <Path
                d="M15 18l-6-6 6-6"
                stroke={theme.ink}
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </TouchableOpacity>
          {/* Tapping the avatar or name opens the other person's profile. */}
          <TouchableOpacity
            onPress={openHeaderTarget}
            activeOpacity={headerTappable ? 0.75 : 1}
            accessibilityLabel={isGroup ? t('Group info') : (!isSavedMessages && otherIdentityId ? t('View profile') : undefined)}
            style={styles.headerAvWrap}
          >
            <Avatar
              color={theme.lilac}
              initial={headerInitials}
              uri={!isSavedMessages ? otherProfile?.avatarUrl : undefined}
              size={46}
            />
          </TouchableOpacity>
          <View style={styles.headerNameCol}>
            <TouchableOpacity
              onPress={openHeaderTarget}
              activeOpacity={headerTappable ? 0.75 : 1}
              accessibilityLabel={isGroup ? t('Group info') : (!isSavedMessages && otherIdentityId ? t('View profile') : undefined)}
            >
              <View style={styles.headerNameRow}>
                <Text style={[styles.headerName, { color: theme.ink }]} numberOfLines={1}>
                  {displayHeaderName}
                </Text>
                {verBadge ? (
                  <View style={[styles.verBadge, { backgroundColor: theme.grape }]}>
                    <Text style={styles.verBadgeText}>{verBadge}</Text>
                  </View>
                ) : null}
              </View>
            </TouchableOpacity>
            {/* Sub row: status text + the AUTO xl-chip (mirrors web .convo-top .sub). */}
            <View style={styles.headerSubRow}>
              <Text style={[styles.headerSub, { color: theme.fg3 }]} numberOfLines={1}>
                {isSavedMessages
                  ? t('Only you')
                  : isGroup
                    ? t('Active now')
                    : formatPresence(otherProfile?.lastSeenAt)}
              </Text>
              <TouchableOpacity
                onPress={() => void handleToggleAutoTranslate()}
                style={[styles.xlChip, { backgroundColor: theme.mintSoft, opacity: autoTranslateOn ? 1 : 0.5 }]}
                activeOpacity={0.8}
                accessibilityLabel={autoTranslateOn ? t('Auto-translate on') : t('Auto-translate off')}
              >
                <GlobeIcon size={11} color="#137a5c" strokeWidth={2.2} />
                <Text style={styles.xlChipText}>{t('Auto')}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Header actions (.acts): call buttons + overflow, tightly clustered. */}
          <View style={styles.acts}>
          {/* Voice call */}
          <TouchableOpacity
            style={[styles.callBtn, { opacity: startingCall ? 0.5 : 1 }]}
            onPress={() => handleCall('voice')}
            disabled={!!startingCall}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            accessibilityLabel="Voice call"
            activeOpacity={0.7}
          >
            {startingCall === 'voice' ? (
              <ActivityIndicator size="small" color={theme.grape} />
            ) : (
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.58a1 1 0 01-.24 1.01l-2.21 2.2z"
                  fill={theme.grape}
                />
              </Svg>
            )}
          </TouchableOpacity>
          {/* Video call */}
          <TouchableOpacity
            style={[styles.callBtn, { opacity: startingCall ? 0.5 : 1 }]}
            onPress={() => handleCall('video')}
            disabled={!!startingCall}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            accessibilityLabel="Video call"
            activeOpacity={0.7}
          >
            {startingCall === 'video' ? (
              <ActivityIndicator size="small" color={theme.grape} />
            ) : (
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M15 10.5V7a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1v-3.5l4 3.5V7l-4 3.5z"
                  fill={theme.grape}
                />
              </Svg>
            )}
          </TouchableOpacity>

          {/* Overflow menu trigger */}
          <TouchableOpacity
            style={styles.overflowBtn}
            onPress={() => setOverflowOpen(true)}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            accessibilityLabel={t('Conversation options')}
            activeOpacity={0.7}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
              <Path
                d="M12 13a1 1 0 100-2 1 1 0 000 2zM19 13a1 1 0 100-2 1 1 0 000 2zM5 13a1 1 0 100-2 1 1 0 000 2z"
                fill={theme.grape}
                stroke={theme.grape}
                strokeWidth={1.4}
              />
            </Svg>
          </TouchableOpacity>
          </View>
        </View>

        {/* Rate-limit caution (429): brief, non-blocking, auto-clears. */}
        {rateLimited ? (
          <View style={[styles.requestBanner, { backgroundColor: theme.coralSoft, borderBottomColor: theme.border }]}>
            <Text style={[styles.requestBannerText, { color: theme.ink }]}>
              {t('You are sending too fast. Give it a few seconds.')}
            </Text>
          </View>
        ) : null}

        {/* Forward confirmation: brief, non-blocking, auto-clears. */}
        {forwardNote ? (
          <View style={[styles.requestBanner, { backgroundColor: theme.mintSoft, borderBottomColor: theme.border }]}>
            <Text style={[styles.requestBannerText, { color: theme.ink }]}>
              {forwardNote}
            </Text>
          </View>
        ) : null}

        {/* Message request banner (mirrors web RequestBanner) */}
        {requestPending ? (
          <View style={[styles.requestBanner, { backgroundColor: theme.grapeSoft, borderBottomColor: theme.border }]}>
            <Text style={[styles.requestBannerText, { color: theme.ink }]}>
              {requesterId ? (
                <Text style={{ fontWeight: '600' }}>{profiles.get(requesterId)?.displayName ?? t('Someone')}</Text>
              ) : (
                t('Someone')
              )}
              {t(' wants to message you. Accept to reply, or decline. They will not be told either way.')}
            </Text>
            <Text style={[styles.requestBannerText, { color: theme.fg2, marginTop: 4, fontSize: 12 }]}>
              {t('Be cautious of links or requests for money from people you have not connected with.')}
            </Text>
            <View style={styles.requestBannerActions}>
              <View style={styles.requestBannerLeft}>
                <TouchableOpacity
                  style={[styles.requestAcceptBtn, { backgroundColor: theme.primary }]}
                  onPress={() => void handleAcceptRequest()}
                  disabled={requestBusy}
                  activeOpacity={0.8}
                  accessibilityLabel={t('Accept')}
                >
                  <Text style={styles.requestBtnText}>{t('Accept')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.requestDeclineBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
                  onPress={() => void handleDeclineRequest()}
                  disabled={requestBusy}
                  activeOpacity={0.8}
                  accessibilityLabel={t('Decline')}
                >
                  <Text style={[styles.requestDeclineBtnText, { color: theme.ink }]}>{t('Decline')}</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.requestBlockBtn}
                onPress={() => {
                  Alert.alert(
                    t('Block and decline'),
                    t('Block this person and decline their message request? They will not be notified.'),
                    [
                      { text: t('Cancel'), style: 'cancel' },
                      { text: t('Block'), style: 'destructive', onPress: () => void handleBlockAndDeclineRequest() },
                    ],
                  );
                }}
                disabled={requestBusy}
                activeOpacity={0.8}
                accessibilityLabel={t('Block')}
              >
                <Text style={[styles.requestBlockBtnText, { color: '#D94040' }]}>{t('Block')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* Attention bar: address proposals + relationship question.
            Shown above the message thread (mirrors web placement: top of conversation).
            Renders null automatically when there is nothing pending. */}
        {otherIdentityId && !isSavedMessages ? (
          <AttentionBarImperative
            ref={attentionBarRef}
            bearer={bearerRef.current}
            counterpartId={otherIdentityId}
            counterpartName={counterpartDisplayName}
            relationalLang={relationalLang}
            onAddressUpdated={handleAddressUpdated}
          />
        ) : null}

        {/* Message list */}
        <View style={{ flex: 1 }}>
          <FlatList
            ref={flatListRef}
            inverted
            // NOTE: maintainVisibleContentPosition is intentionally NOT used. On this inverted list it
            // does not hold position when EVERY bubble resizes at once (the show/hide-original toggle):
            // the newer messages below the viewport shrink and the view jumps toward older content. The
            // toggle is kept in place by a deterministic scroll-offset delta instead (onContentSizeChange).
            data={listItems}
            keyExtractor={(item) => item.id}
            // Virtualization budget: render a screenful first, then small batches, and keep a modest
            // window of cells mounted. Message cells are heavy (bubbles, albums, video/audio players),
            // so the RN defaults (windowSize 21, large batches) made first paint and scroll janky.
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={11}
            updateCellsBatchingPeriod={50}
            contentContainerStyle={[styles.listContent, { paddingBottom: 8 }]}
            renderItem={(info) => (
              <CellErrorBoundary>
                <MessageCellMemo
                  item={info.item}
                  render={renderListItem}
                  translations={translations}
                  outboundTranslations={outboundTranslations}
                  translationDisplay={translationDisplay}
                  outboundOn={outboundOn}
                  counterpartLang={counterpartLang}
                  theme={theme}
                />
              </CellErrorBoundary>
            )}
            // Repaint cells when a translation toggles/arrives OR the global show-original switch
            // flips (otherwise a visible bubble can keep showing stale text until it recycles).
            extraData={listExtraData}
            onContentSizeChange={(_w, h) => {
              // On a show/hide-original toggle (pendingToggleRef set in the bubble onPress) every bubble has
              // just resized. Re-pin the item that was at the TOP of the viewport: it is still rendered, so
              // scrollToIndex resolves its EXACT measured offset and the reading position holds precisely.
              // (A total-height delta over-corrects for bubbles that resized ABOVE the viewport, which left a
              // visible mid-thread jump.) If the anchor is somehow not measurable, onScrollToIndexFailed uses
              // the deterministic height-delta fallback below, never a random averageItemLength estimate.
              // Other size changes (a new message, an image finishing load) find no pending toggle.
              const pending = pendingToggleRef.current;
              contentHeightRef.current = h;
              if (!pending) return;
              pendingToggleRef.current = null;
              const target = pending.y + (h - pending.h);
              flatListRef.current?.scrollToOffset({ offset: Math.max(0, target), animated: false });
            }}
            // ITEM 25: load-older pagination. On an INVERTED list, onEndReached fires at the visual
            // TOP (the oldest loaded message), so this is where we pull the next older page. The
            // guard lives in loadOlderMessages (loadingOlderRef + hasMoreOlder) because onEndReached
            // can fire repeatedly.
            // HISTORY: maintainVisibleContentPosition was tried here to hold the toggle/prepend in place,
            // but on this inverted list it does NOT compensate the newer-below resize, so the toggle still
            // jumped (and an older RN even rendered the thread blank with it). It stays OFF; the toggle is
            // held by the deterministic offset delta in onContentSizeChange above.
            onEndReached={() => void loadOlderMessages()}
            onEndReachedThreshold={0.5}
            // The "loading older" spinner. On an inverted list the footer renders at the visual TOP,
            // which is exactly where older history streams in.
            ListFooterComponent={
              loadingOlder ? (
                <View style={styles.loadOlderWrap}>
                  <ActivityIndicator size="small" color={theme.grape} />
                </View>
              ) : null
            }
            // ITEM 22: track the topmost visible group to drive the floating day pill. Both props
            // are stable refs (RN throws if onViewableItemsChanged identity changes between renders).
            onViewableItemsChanged={onViewableItemsChangedRef.current}
            viewabilityConfig={viewabilityConfigRef.current}
            // Drag the thread down to dismiss the keyboard (Telegram/WhatsApp), and let taps on
            // bubbles/buttons through while the keyboard is up.
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            onScroll={(e) => {
              // inverted: scrollY 0 = bottom of chat
              const y = e.nativeEvent.contentOffset.y;
              scrollYRef.current = y;
              const near = y < 120;
              nearBottomRef.current = near;
              if (near) {
                setShowJumpBtn(false);
                setUnreadCount(0);
              } else {
                setShowJumpBtn(true);
              }
            }}
            scrollEventThrottle={16}
            onScrollToIndexFailed={(info) => {
              // Items are variable-height (no getItemLayout), so scrolling to the unread divider can miss
              // before it is measured. Jump to an estimate, then retry once it has rendered.
              flatListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
              setTimeout(() => {
                if (info.index < listItems.length) {
                  try { flatListRef.current?.scrollToIndex({ index: info.index, viewPosition: 1, animated: false }); } catch { /* give up; stays at estimate */ }
                }
              }, 120);
            }}
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                {bootError ? (
                  <TouchableOpacity
                    onPress={() => { setBootError(false); void refetchMessages(); }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.emptyText, { color: theme.fg3 }]}>
                      {t('Could not load this conversation.')}
                    </Text>
                    <Text style={[styles.emptyText, { color: theme.grape, marginTop: 6 }]}>
                      {t('Tap to retry')}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[styles.emptyText, { color: theme.fg3 }]}>
                    {t('No messages yet. Say hi.')}
                  </Text>
                )}
              </View>
            }
          />

          {/* ITEM 22: floating (sticky) day pill. Overlaid at the top of the list, it always shows
              the day of the topmost visible message (Telegram style). pointerEvents none so it never
              blocks scrolling or taps. The inline dividers still separate days within the scroll;
              this pill is the always-visible current-day indicator. */}
          {floatingDayVisible && floatingDayLabel ? (
            <View style={styles.floatingDayWrap} pointerEvents="none">
              <View style={styles.dayDividerPill}>
                <Text style={[styles.dayDividerLabel, { color: theme.fg3 }]}>
                  {floatingDayLabel}
                </Text>
              </View>
            </View>
          ) : null}

          {/* Nara FAB -- floats over the chat thread, above the composer */}
          {bearerRef.current ? (
            <NaraFab onOpen={() => setNaraOpen(true)} />
          ) : null}

          {/* Jump-to-latest: appears only when scrolled up. The badge counts messages that
              arrived while you were reading history. Tapping snaps back to the newest. */}
          {showJumpBtn ? (
            <TouchableOpacity
              style={[styles.jumpBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
              onPress={() => {
                flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
                setShowJumpBtn(false);
                setUnreadCount(0);
                nearBottomRef.current = true;
              }}
              activeOpacity={0.85}
              accessibilityLabel={t('Jump to latest')}
            >
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path d="M6 9l6 6 6-6" stroke={theme.grape} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
              {unreadCount > 0 ? (
                <View style={[styles.jumpBadge, { backgroundColor: theme.coral }]}>
                  <Text style={styles.jumpBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ) : null}

          {/* ITEM 23 (RECEIVE): typing indicator. The list is inverted, so the visual bottom of the
              thread is the top of the data; a small absolutely-positioned pill at the bottom of the
              list container sits cleanly just above the composer. pointerEvents none so it never
              blocks scrolling or taps. */}
          {typingLabel ? (
            <View style={styles.typingWrap} pointerEvents="none">
              <View style={[styles.typingPill, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={[styles.typingText, { color: theme.fg2 }]} numberOfLines={1}>
                  {typingLabel}
                </Text>
              </View>
            </View>
          ) : null}
        </View>

        {/* Nara suggestion bar */}
        {suggestion ? (
          <View style={[styles.suggestionBar, { backgroundColor: theme.ink, borderTopColor: theme.border }]}>
            <TouchableOpacity
              style={styles.suggestionAccept}
              onPress={() => {
                setInputText(suggestion.corrected);
                dismissedSuggestionRef.current = suggestion.corrected;
                setSuggestion(null);
              }}
              activeOpacity={0.75}
              accessibilityLabel="Accept Nara's correction"
              hitSlop={{ top: 4, bottom: 4, left: 0, right: 0 }}
            >
              <View style={[styles.naraChip, { backgroundColor: theme.primary }]}>
                <Text style={styles.naraChipText}>Nara</Text>
              </View>
              <Text style={[styles.suggestionOriginal, { color: theme.fg3 }]} numberOfLines={1}>
                {suggestion.input}
              </Text>
              <Text style={[styles.suggestionArrow, { color: theme.fg3 }]}>{' > '}</Text>
              <Text style={[styles.suggestionCorrected, { color: theme.blush }]} numberOfLines={1}>
                {suggestion.corrected}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.suggestionDismiss}
              onPress={() => {
                dismissedSuggestionRef.current = suggestion.input;
                setSuggestion(null);
              }}
              activeOpacity={0.7}
              accessibilityLabel="Keep what I wrote"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={[styles.suggestionDismissText, { color: theme.fg3 }]}>{'x'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* WhatsApp-style reply preview bar above the composer */}
        {replyingTo ? (
          <View style={[styles.replyBar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
            {/* Left accent bar */}
            <View style={[styles.replyBarAccent, { backgroundColor: theme.primary }]} />
            {/* Content */}
            <View style={styles.replyBarContent}>
              <Text
                style={[styles.replyBarName, { color: theme.primary }]}
                numberOfLines={1}
              >
                {replyingToSenderName}
              </Text>
              <View style={styles.replyBarSnippetRow}>
                {replyingToIsPhoto && replyingToPhotoUrl ? (
                  <>
                    <Image
                      source={{ uri: abs(replyingToPhotoUrl) }}
                      style={styles.replyBarThumb}
                      accessibilityLabel="photo"
                    />
                    <Text
                      style={[styles.replyBarSnippet, { color: theme.fg2 }]}
                      numberOfLines={1}
                    >
                      {t('Image')}
                    </Text>
                  </>
                ) : (
                  <Text
                    style={[styles.replyBarSnippet, { color: theme.fg2 }]}
                    numberOfLines={1}
                  >
                    {msgSnippet(replyingTo)}
                  </Text>
                )}
              </View>
            </View>
            {/* Cancel X */}
            <TouchableOpacity
              onPress={() => setReplyingTo(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={t('Cancel reply')}
              style={styles.replyBarClose}
            >
              <Text style={[styles.replyBarCloseText, { color: theme.fg3 }]}>{'x'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <StickerPicker
          visible={stickerPanelOpen}
          getToken={getToken}
          onPick={handleSendSticker}
          onClose={() => setStickerPanelOpen(false)}
        />

        {/* Staged photos/videos waiting to send, in a strip just above the composer. Each uploads in
            the background (spinner overlay); the X (top-right) removes it before sending. A video
            shows a dark tile + play triangle (Image cannot decode a video frame); a photo shows its
            thumbnail. Sits in the same keyboard-following region as the reply preview + composer. */}
        {staged.length > 0 ? (
          <View style={[styles.stagedTray, { backgroundColor: wallpaperColor(wallpaper) ?? theme.chatBg }]}>
            {staged.map((s) => (
              <View key={s.id} style={styles.stagedItem}>
                <View style={[styles.stagedThumbWrap, { borderColor: theme.border }]}>
                  {s.isVideo ? (
                    <View style={styles.stagedVideoTile}>
                      <View style={styles.stagedPlayTriangle} />
                    </View>
                  ) : (
                    <Image source={{ uri: s.uri }} style={styles.stagedThumb} resizeMode="cover" />
                  )}
                  {s.status === 'uploading' ? (
                    <View style={[StyleSheet.absoluteFill, styles.stagedOverlay]} pointerEvents="none">
                      <ActivityIndicator size="small" color="#fff" />
                    </View>
                  ) : null}
                  {s.status === 'error' ? (
                    <View style={[StyleSheet.absoluteFill, styles.stagedOverlayError]} pointerEvents="none">
                      <Text style={styles.stagedErrorMark}>!</Text>
                    </View>
                  ) : null}
                </View>
                <TouchableOpacity
                  style={styles.stagedRemove}
                  onPress={() => removeStaged(s.id)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={t('Remove')}
                >
                  <Text style={styles.stagedRemoveX}>{'×'}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}

        {/* Composer: ONE pill (the "type bar") -- + / camera / image on the left, the text input, then
            emoji, mic and a thumbs-up (the thumbs-up becomes the send arrow once you type). Mauve
            outline, sits on chat-bg. Edit + voice-recording reuse the same pill. */}
        <View
          style={[
            styles.composer,
            // Drop the home-indicator inset while the keyboard is up (it sits under the keyboard), so
            // the composer hugs the keyboard with no dead gap (Telegram-style); restore it when hidden.
            { backgroundColor: wallpaperColor(wallpaper) ?? theme.chatBg, paddingBottom: kbVisible ? 8 : insets.bottom + 10 },
          ]}
        >
          <View style={[styles.inputPill, { backgroundColor: theme.surface, borderColor: theme.grape }]}>
            {editingId ? (
              // EDIT MODE: input + Save / Cancel
              <>
                <TextInput
                  style={[styles.input, { color: theme.ink }]}
                  placeholder={t('Edit message...')}
                  placeholderTextColor={theme.fg3}
                  value={editDraft}
                  onChangeText={setEditDraft}
                  multiline
                  returnKeyType="default"
                />
                <TouchableOpacity onPress={() => void handleSaveEdit()} style={[styles.editSaveBtn, { backgroundColor: theme.grape }]} activeOpacity={0.8} accessibilityLabel={t('Save edit')}>
                  <Text style={styles.editSaveBtnText}>{t('Save')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => { setEditingId(null); setEditDraft(''); }} style={[styles.editCancelBtn, { borderColor: theme.border }]} activeOpacity={0.8} accessibilityLabel={t('Cancel edit')}>
                  <Text style={[styles.editCancelBtnText, { color: theme.fg2 }]}>{t('Cancel')}</Text>
                </TouchableOpacity>
              </>
            ) : voiceRecording ? (
              // RECORDING: red dot + timer + hint + cancel + send
              <>
                <View style={[styles.recDot, { backgroundColor: theme.coral }]} />
                <Text style={[styles.voiceRecordSecs, { color: theme.grape }]}>
                  {`${Math.floor(recordSecs / 60).toString().padStart(2, '0')}:${(recordSecs % 60).toString().padStart(2, '0')}`}
                </Text>
                <Text style={[styles.recHint, { color: theme.fg3 }]} numberOfLines={1}>{t('Recording…')}</Text>
                <TouchableOpacity onPress={() => void handleVoicePressOut(false)} style={styles.pillIconBtn} activeOpacity={0.75} accessibilityLabel={t('Cancel recording')}>
                  <Text style={[styles.voiceCancelText, { color: theme.fg3 }]}>{'x'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => void handleVoicePressOut(true)} style={[styles.pillSend, { backgroundColor: theme.grape }]} activeOpacity={0.85} accessibilityLabel={t('Send voice message')}>
                  <SendGlyph />
                </TouchableOpacity>
              </>
            ) : (
              // NORMAL: + camera image | input | emoji + (mic + thumbs-up, or send when typing)
              <>
                <TouchableOpacity style={[styles.pillIconBtn, { opacity: uploadingFile ? 0.4 : 1 }]} onPress={() => void handleAttachFile()} disabled={uploadingFile || uploading || sending} activeOpacity={0.7} accessibilityLabel={t('Attach file')}>
                  {uploadingFile ? <ActivityIndicator size="small" color={theme.grape} /> : <PlusGlyph color={theme.fg2} />}
                </TouchableOpacity>
                <TouchableOpacity style={styles.pillIconBtn} onPress={() => void handleCamera()} disabled={uploading || sending} activeOpacity={0.7} accessibilityLabel={t('Camera')}>
                  <CameraGlyph color={theme.fg2} />
                </TouchableOpacity>
                <TouchableOpacity style={[styles.pillIconBtn, { opacity: uploading ? 0.4 : 1 }]} onPress={handleAttach} disabled={uploading || sending} activeOpacity={0.7} accessibilityLabel={t('Photo')}>
                  {uploading ? <ActivityIndicator size="small" color={theme.grape} /> : <ImageGlyph color={theme.fg2} />}
                </TouchableOpacity>

                <TextInput
                  style={[styles.input, { color: theme.ink }]}
                  placeholder={t('Type a message')}
                  placeholderTextColor={theme.fg3}
                  value={inputText}
                  onChangeText={handleInputChange}
                  onBlur={stopTyping}
                  multiline
                  returnKeyType="default"
                />

                <TouchableOpacity style={styles.pillIconBtn} onPress={() => setStickerPanelOpen((v) => !v)} disabled={sending} activeOpacity={0.7} accessibilityLabel={t('Stickers')}>
                  <SmileyGlyph color={stickerPanelOpen ? theme.grape : theme.fg2} />
                </TouchableOpacity>

                {inputText.trim() || staged.length > 0 ? (
                  <TouchableOpacity style={[styles.pillSend, { backgroundColor: theme.grape }]} onPress={() => void handleSendAll()} disabled={sending} activeOpacity={0.85} accessibilityLabel={t('Send')}>
                    <SendGlyph />
                  </TouchableOpacity>
                ) : (
                  <>
                    <TouchableOpacity style={styles.pillIconBtn} onPressIn={() => void handleVoicePressIn()} onPressOut={() => void handleVoicePressOut(true)} activeOpacity={0.7} accessibilityLabel={t('Hold to record voice message')}>
                      <MicGlyph color={theme.fg2} />
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.pillIconBtn} onPress={() => void sendThumbsUp()} disabled={sending} activeOpacity={0.7} accessibilityLabel={t('Send a thumbs up')}>
                      <ThumbsUpGlyph color={theme.fg2} />
                    </TouchableOpacity>
                  </>
                )}
              </>
            )}
          </View>
        </View>

        {/* Long-press action menu + emoji row */}
        {longPressMenu ? (
          <Modal
            transparent
            animationType="fade"
            onRequestClose={() => { setLongPressMenu(null); setReactionTarget(null); }}
          >
            <TouchableWithoutFeedback onPress={() => { setLongPressMenu(null); setReactionTarget(null); }}>
              <View style={styles.menuOverlay}>
                <TouchableWithoutFeedback>
                  <View style={[styles.menuCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    {/* Emoji reaction row */}
                    <View style={styles.emojiRow}>
                      {REACTION_EMOJIS.map((emoji) => {
                        const active = longPressMenu.message.reactions?.some(
                          (r) => r.emoji === emoji && r.mine,
                        );
                        return (
                          <TouchableOpacity
                            key={emoji}
                            onPress={() => void handleReact(longPressMenu.message.id, emoji)}
                            style={[
                              styles.emojiBtn,
                              active ? { backgroundColor: theme.blush } : {},
                            ]}
                            activeOpacity={0.75}
                            accessibilityLabel={emoji}
                          >
                            <Text style={styles.emojiBtnText}>{emoji}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    <View style={[styles.menuDivider, { backgroundColor: theme.border }]} />

                    {/* Reply */}
                    <TouchableOpacity
                      style={styles.menuItem}
                      onPress={() => {
                        setReplyingTo(longPressMenu.message);
                        setLongPressMenu(null);
                        setReactionTarget(null);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.menuItemText, { color: theme.ink }]}>{t('Reply')}</Text>
                    </TouchableOpacity>

                    {/* Forward to another conversation */}
                    {isForwardable(longPressMenu.message) ? (
                      <TouchableOpacity
                        style={styles.menuItem}
                        onPress={() => {
                          const msg = longPressMenu.message;
                          setLongPressMenu(null);
                          setReactionTarget(null);
                          setForwardSource(msg);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.menuItemText, { color: theme.ink }]}>{t('Forward')}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Edit (own messages only) */}
                    {longPressMenu.mine && longPressMenu.message.type === 'text' ? (
                      <TouchableOpacity
                        style={styles.menuItem}
                        onPress={() => {
                          setEditingId(longPressMenu.message.id);
                          setEditDraft(longPressMenu.message.body ?? '');
                          setLongPressMenu(null);
                          setReactionTarget(null);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.menuItemText, { color: theme.ink }]}>{t('Edit')}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Delete (own messages only) */}
                    {longPressMenu.mine ? (
                      <TouchableOpacity
                        style={styles.menuItem}
                        onPress={() => {
                          const msgId = longPressMenu.message.id;
                          setLongPressMenu(null);
                          setReactionTarget(null);
                          void handleDelete(msgId);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.menuItemText, { color: '#D94040' }]}>{t('Delete')}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Report this message (others' messages only) */}
                    {!longPressMenu.mine ? (
                      <TouchableOpacity
                        style={styles.menuItem}
                        onPress={() => {
                          const msgId = longPressMenu.message.id;
                          setLongPressMenu(null);
                          setReactionTarget(null);
                          setReportMessageId(msgId);
                          setReportOpen(true);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.menuItemText, { color: '#D94040' }]}>{t('Report message')}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </TouchableWithoutFeedback>
              </View>
            </TouchableWithoutFeedback>
          </Modal>
        ) : null}

        {/* Forward picker: resend this message to one or more other conversations. */}
        <ForwardModal
          visible={forwardSource !== null}
          source={forwardSource}
          currentConversationId={id}
          onClose={() => setForwardSource(null)}
          onForwarded={(count) => {
            setForwardSource(null);
            setForwardNote(count > 1 ? `${t('Forwarded to')} ${count}` : t('Forwarded'));
            setTimeout(() => setForwardNote(null), 2500);
          }}
        />

        {otherIdentityId ? (
          <RelationshipPicker
            visible={relationshipOpen}
            bearer={bearerRef.current ?? ''}
            otherIdentityId={otherIdentityId}
            onClose={() => setRelationshipOpen(false)}
          />
        ) : null}

        <ConversationMediaSheet
        visible={mediaSheetOpen}
        conversationId={id}
        onClose={() => setMediaSheetOpen(false)}
      />
      <WallpaperSheet
        visible={wallpaperOpen}
        current={wallpaper}
        onPick={(key) => {
          // Live preview: the pick applies behind the sheet; Done dismisses.
          setWallpaperKey(key);
          void setWallpaper(id, key);
        }}
        onClose={() => setWallpaperOpen(false)}
      />
      <ConversationDeepMindSheet
          visible={deepmindOpen}
          conversationId={id}
          translationDisplay={translationDisplay}
          onTranslationDisplayChange={setTranslationDisplay}
          onClose={() => setDeepmindOpen(false)}
        />

        {/* Overflow menu modal (Block / Unblock / Report) */}
        {overflowOpen ? (
          <Modal
            transparent
            animationType="fade"
            onRequestClose={() => setOverflowOpen(false)}
          >
            <TouchableWithoutFeedback onPress={() => setOverflowOpen(false)}>
              <View style={styles.menuOverlay}>
                <TouchableWithoutFeedback>
                  <View style={[styles.overflowCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Text style={[styles.overflowTitle, { color: theme.ink, borderBottomColor: theme.border }]}>
                      {displayHeaderName}
                    </Text>

                    {/* This conversation: per-chat NarraDeepMind controls (translate / coach /
                        relationship suggestions), overriding the global defaults (guardrail R8). */}
                    <TouchableOpacity
                      style={styles.overflowItem}
                      onPress={() => {
                        setOverflowOpen(false);
                        setTimeout(() => setDeepmindOpen(true), 250);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('This conversation')}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.overflowItem}
                      onPress={() => {
                        setOverflowOpen(false);
                        setTimeout(() => setMediaSheetOpen(true), 250);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Media and files')}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.overflowItem}
                      onPress={() => {
                        setOverflowOpen(false);
                        setTimeout(() => setWallpaperOpen(true), 250);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Wallpaper')}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.overflowItem}
                      onPress={() => {
                        setOverflowOpen(false);
                        Alert.alert(
                          t('Clear chat'),
                          t('Clear this chat for you? Messages disappear from your device only; the other side keeps theirs.'),
                          [
                            { text: t('Cancel'), style: 'cancel' },
                            {
                              text: t('Clear'),
                              style: 'destructive',
                              onPress: () => void handleClearChat(),
                            },
                          ],
                        );
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Clear chat')}</Text>
                    </TouchableOpacity>

                    {/* Block / Unblock (direct conversations only) */}
                    {otherIdentityId ? (
                      <TouchableOpacity
                        style={styles.overflowItem}
                        onPress={() => {
                          setOverflowOpen(false);
                          if (blocked) {
                            // Unblock: no confirm needed
                            void handleToggleBlock();
                          } else {
                            Alert.alert(
                              t('Block'),
                              t('Block this person? You will no longer receive their messages.'),
                              [
                                { text: t('Cancel'), style: 'cancel' },
                                {
                                  text: t('Block'),
                                  style: 'destructive',
                                  onPress: () => void handleToggleBlock(),
                                },
                              ],
                            );
                          }
                        }}
                        disabled={overflowBusy || blocked === null}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.overflowItemText, { color: theme.ink }]}>
                          {blocked ? t('Unblock') : t('Block')}
                        </Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Add friend / Unfriend (direct conversations only). Mirrors web
                        ConversationActionsMenu: connect proposes (and completes an incoming
                        request to mutual); a confirmed connection offers Unfriend. */}
                    {otherIdentityId && friend ? (
                      <TouchableOpacity
                        style={styles.overflowItem}
                        onPress={() => {
                          if (friend.status === 'pending') return;
                          setOverflowOpen(false);
                          if (friend.status === 'friend') {
                            Alert.alert(
                              t('Unfriend'),
                              t('Remove this person from your friends?'),
                              [
                                { text: t('Cancel'), style: 'cancel' },
                                { text: t('Unfriend'), style: 'destructive', onPress: () => void handleUnfriend() },
                              ],
                            );
                          } else {
                            // 'none' or 'incoming' -> connect (incoming completes to mutual)
                            void handleAddFriend();
                          }
                        }}
                        disabled={overflowBusy || friend.status === 'pending'}
                        activeOpacity={0.75}
                      >
                        <Text
                          style={[
                            styles.overflowItemText,
                            { color: friend.status === 'pending' ? theme.inkSoft : theme.ink },
                          ]}
                        >
                          {friend.status === 'friend'
                            ? t('Unfriend')
                            : friend.status === 'incoming'
                              ? t('Accept friend request')
                              : friend.status === 'pending'
                                ? t('Friend request sent')
                                : t('Add friend')}
                        </Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Set relationship: husband / wife / boyfriend / girlfriend (mutual, the other
                        person confirms) or Interested (private, only you). 1:1 only. Distinct from
                        "Change relationship" below, which sets the address register (anh/em pronouns). */}
                    {otherIdentityId && RELATIONSHIP_PICKER_ENABLED ? (
                      <TouchableOpacity
                        style={styles.overflowItem}
                        onPress={() => {
                          setOverflowOpen(false);
                          setTimeout(() => setRelationshipOpen(true), 250);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Set relationship')}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Change relationship: opens the relationship/address picker in the attention
                        bar (how you two address each other, the register that drives relationship-
                        aware translation). 1:1 + a relational language only. */}
                    {otherIdentityId && relationalLang ? (
                      <TouchableOpacity
                        style={styles.overflowItem}
                        onPress={() => {
                          setOverflowOpen(false);
                          // Let the menu dismiss before the bar's picker appears; force past any snooze.
                          setTimeout(() => { void attentionBarRef.current?.raiseRelationshipAsk(true); }, 250);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Change relationship')}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Group info: members, add/remove, leave (groups only) */}
                    {isGroup ? (
                      <TouchableOpacity
                        style={styles.overflowItem}
                        onPress={() => {
                          setOverflowOpen(false);
                          router.push(`/group/${id}` as never);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Group info')}</Text>
                      </TouchableOpacity>
                    ) : null}

                    {/* Shared files in this conversation */}
                    <TouchableOpacity
                      style={styles.overflowItem}
                      onPress={() => {
                        setOverflowOpen(false);
                        router.push(`/files/${id}` as never);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Shared files')}</Text>
                    </TouchableOpacity>

                    {/* Mute notifications, with Messenger/WhatsApp durations (8h / 1 week / always). */}
                    {convo?.mutedUntil && new Date(convo.mutedUntil).getTime() > Date.now() ? (
                      <TouchableOpacity
                        style={styles.overflowItem}
                        onPress={() => void handleSetMute(null)}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Unmute notifications')}</Text>
                      </TouchableOpacity>
                    ) : (
                      <>
                        <TouchableOpacity
                          style={styles.overflowItem}
                          onPress={() => void handleSetMute(new Date(Date.now() + 8 * 3600e3).toISOString())}
                          activeOpacity={0.75}
                        >
                          <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Mute for 8 hours')}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.overflowItem}
                          onPress={() => void handleSetMute(new Date(Date.now() + 7 * 24 * 3600e3).toISOString())}
                          activeOpacity={0.75}
                        >
                          <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Mute for 1 week')}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.overflowItem}
                          onPress={() => void handleSetMute('2999-12-31T00:00:00.000Z')}
                          activeOpacity={0.75}
                        >
                          <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Mute always')}</Text>
                        </TouchableOpacity>
                      </>
                    )}

                    {/* Report */}
                    <TouchableOpacity
                      style={styles.overflowItem}
                      onPress={() => {
                        setOverflowOpen(false);
                        setReportMessageId(null);
                        setReportOpen(true);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.ink }]}>{t('Report')}</Text>
                    </TouchableOpacity>

                    {/* Cancel */}
                    <TouchableOpacity
                      style={[styles.overflowItem, styles.overflowCancel, { borderTopColor: theme.border }]}
                      onPress={() => setOverflowOpen(false)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.overflowItemText, { color: theme.fg2 }]}>{t('Cancel')}</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableWithoutFeedback>
              </View>
            </TouchableWithoutFeedback>
          </Modal>
        ) : null}

        {/* Report sheet modal */}
        <ReportSheet
          visible={reportOpen}
          bearer={bearerRef.current ?? ''}
          conversationId={id}
          messageId={reportMessageId}
          onClose={() => setReportOpen(false)}
        />

        {/* Full-screen image lightbox (ITEM 17): pinch-zoom, pan when zoomed, double-tap
            to zoom, swipe between photos in the tapped set, and a Save/share button. */}
        {lightbox ? (
          <ChatLightbox
            uris={lightbox.uris}
            startIndex={lightbox.index}
            insets={insets}
            theme={theme}
            onClose={() => setLightbox(null)}
          />
        ) : null}
      </KeyboardAvoidingView>

      {/* Profile view modal: opens when the user taps the other person's name or avatar in the header. */}
      {profileViewId && bearerRef.current ? (
        <ProfileViewModal
          identityId={profileViewId}
          bearer={bearerRef.current}
          onClose={() => setProfileViewId(null)}
        />
      ) : null}

      {/* Nara sheet: slides up over the chat, driven by the butterfly FAB. */}
      {naraOpen && bearerRef.current ? (
        <NaraSheet
          bearer={bearerRef.current}
          conversationId={id}
          onClose={() => setNaraOpen(false)}
        />
      ) : null}

      {/* "Fix translation" editor, themed to NarraTalk (Fredoka title, mauve Save, cream field)
          instead of the bare system alert. Tap outside or Cancel to dismiss; Save commits. */}
      <Modal visible={!!fixTarget} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setFixTarget(null)}>
        <KeyboardAvoidingView behavior="padding" style={styles.fixBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFixTarget(null)} />
          <View style={[styles.fixCard, { backgroundColor: theme.surface }]}>
            <Text style={[styles.fixTitle, { color: theme.ink }]}>{t('Fix translation')}</Text>
            <Text style={[styles.fixSubtitle, { color: theme.fg2 }]}>
              {t('Type the correct translation. It teaches NarraLanguage and improves it for everyone.')}
            </Text>
            {/* The original text, read-only, so I can see what I am correcting (the received message,
                or my own message for an outbound preview) without leaving the editor. */}
            {fixTarget?.original ? (
              <View style={[styles.fixOriginal, { backgroundColor: theme.surfaceSunken, borderColor: theme.border }]}>
                <Text style={[styles.fixOriginalLabel, { color: theme.fg3 }]}>{t('Original')}</Text>
                <ScrollView style={styles.fixOriginalScroll} keyboardShouldPersistTaps="handled">
                  <Text style={[styles.fixOriginalText, { color: theme.fg2 }]}>{fixTarget.original}</Text>
                </ScrollView>
              </View>
            ) : null}
            <TextInput
              value={fixDraft}
              onChangeText={setFixDraft}
              style={[styles.fixInput, { backgroundColor: theme.surfaceSunken, color: theme.ink, borderColor: theme.grape }]}
              placeholderTextColor={theme.fg3}
              multiline
              autoFocus
            />
            <View style={styles.fixBtnRow}>
              <TouchableOpacity
                style={[styles.fixBtn, styles.fixBtnCancel, { borderColor: theme.border }]}
                onPress={() => setFixTarget(null)}
                activeOpacity={0.8}
              >
                <Text style={[styles.fixBtnCancelText, { color: theme.fg2 }]}>{t('Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.fixBtn, { backgroundColor: theme.grape }]} onPress={doSaveFix} activeOpacity={0.85}>
                <Text style={styles.fixBtnSaveText}>{t('Save')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </GestureHandlerRootView>
  );
}

// ---------------------------------------------------------------------------
// VoiceBubble: play/pause + duration (mirrors web MediaBubble audio section)
// ---------------------------------------------------------------------------

// formatDuration + formatBytes moved to src/lib/conversation-format.ts (god-file split, 2026-06-17).

// ITEM 4: content-to-messaging bridge cards. Both sit inside a normal text bubble (above the
// reply text) and are tappable to open the source story/moment. They reuse the same left-accent /
// muted-background look as renderInBubbleQuote for visual consistency, and the mine/theirs tinting
// matches the bubble. Each has a fixed-size thumbnail (or a placeholder tile) so the card, and
// therefore the cell, always measures a non-zero height (a zero-height cell once blanked the
// whole thread).

// contentCardColors moved to src/lib/conversation-format.ts (god-file split, 2026-06-17).

function StoryReplyCard({
  refData,
  mine,
  theme,
  onPress,
}: {
  refData: StoryReplyRef;
  mine: boolean;
  theme: Theme;
  onPress: () => void;
}) {
  const c = contentCardColors(mine, theme);
  const thumb = abs(refData.thumbnailUrl);
  const who = refData.authorName ? `${refData.authorName}${"’"}s` : t('their');
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      style={[ccStyles.contentCard, { backgroundColor: c.bg, borderLeftColor: c.bar }]}
      accessibilityLabel={t('Open story')}
    >
      {thumb ? (
        <Image source={{ uri: thumb }} style={ccStyles.contentCardThumb} accessibilityLabel="story" />
      ) : (
        // Text-story (or missing media): a small placeholder tile with a quote glyph keeps the
        // fixed footprint so the card never collapses.
        <View style={[ccStyles.contentCardThumb, ccStyles.contentCardThumbPlaceholder, { backgroundColor: c.tile }]}>
          <QuoteGlyph color={c.label} size={18} />
        </View>
      )}
      <View style={ccStyles.contentCardBody}>
        <Text style={[ccStyles.contentCardLabel, { color: c.label }]} numberOfLines={1}>
          {t('Replied to {who} story').replace('{who}', who)}
        </Text>
        {refData.snippet ? (
          <Text style={[ccStyles.contentCardSnippet, { color: c.body }]} numberOfLines={1}>
            {refData.snippet}
          </Text>
        ) : (
          <Text style={[ccStyles.contentCardSnippet, { color: c.body }]} numberOfLines={1}>
            {refData.storyKind === 'video' ? t('Video story') : refData.storyKind === 'image' ? t('Photo story') : t('Story')}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

function SharedMomentCard({
  refData,
  mine,
  theme,
  onPress,
}: {
  refData: SharedMomentRef;
  mine: boolean;
  theme: Theme;
  onPress: () => void;
}) {
  const c = contentCardColors(mine, theme);
  const poster = abs(refData.posterUrl);
  const isVideo = /short|video|reel/i.test(refData.momentType);
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      style={[ccStyles.momentCard, { backgroundColor: c.bg, borderColor: mine ? theme.sunDeep : theme.border }]}
      accessibilityLabel={t('Open moment')}
    >
      <View style={ccStyles.momentCardPosterWrap}>
        {poster ? (
          <Image source={{ uri: poster }} style={ccStyles.momentCardPoster} accessibilityLabel="moment" />
        ) : (
          <View style={[ccStyles.momentCardPoster, ccStyles.contentCardThumbPlaceholder, { backgroundColor: c.tile }]}>
            <MomentGlyph color={c.label} size={26} />
          </View>
        )}
        {isVideo ? (
          <View style={ccStyles.momentCardPlayBadge} pointerEvents="none">
            <PlayBadgeGlyph color="#fff" size={16} />
          </View>
        ) : null}
        <Text style={ccStyles.momentCardLabel} numberOfLines={1}>
          {t('Shared a moment')}
        </Text>
      </View>
      {refData.caption ? (
        <Text style={[ccStyles.momentCardCaption, { color: c.body }]} numberOfLines={2}>
          {refData.caption}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

// Inline glyphs for the cards (no native dep, matching the app's inline-SVG convention).
function QuoteGlyph({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
      <Path d="M7 7h4v6a4 4 0 0 1-4 4v-2a2 2 0 0 0 2-2H7V7zm8 0h4v6a4 4 0 0 1-4 4v-2a2 2 0 0 0 2-2h-2V7z" />
    </Svg>
  );
}
function MomentGlyph({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Rect x="3" y="3" width="18" height="18" rx="3" />
      <Circle cx="8.5" cy="8.5" r="1.6" fill={color} />
      <Path d="M21 15l-5-5L5 21" />
    </Svg>
  );
}
function PlayBadgeGlyph({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
      <Path d="M6 4l14 8-14 8V4z" />
    </Svg>
  );
}

// Module-scope card styles (theme-independent layout; colors come in via props, like vbStyles).
const ccStyles = StyleSheet.create({
  // Story-reply card: a thumbnail + label + snippet row, left-accent bar like the in-bubble quote.
  contentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderLeftWidth: 3,
    borderRadius: 10,
    marginBottom: 6,
    paddingVertical: 6,
    paddingRight: 10,
    paddingLeft: 9,
    overflow: 'hidden',
  },
  contentCardThumb: { width: 44, height: 44, borderRadius: 8, flexShrink: 0 },
  contentCardThumbPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  contentCardBody: { flex: 1, minWidth: 0 },
  contentCardLabel: { fontSize: 11.5, fontFamily: fonts.bodyExtraBold, letterSpacing: 0.2, marginBottom: 2 },
  contentCardSnippet: { fontSize: 13, lineHeight: 17, fontFamily: fonts.body },

  // Shared-moment card: a poster with a label overlay (+ optional play badge), caption below.
  momentCard: {
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: 6,
    overflow: 'hidden',
    width: 200,
    maxWidth: '100%',
  },
  momentCardPosterWrap: { width: '100%', height: 150, backgroundColor: 'rgba(0,0,0,0.04)', justifyContent: 'flex-end' },
  momentCardPoster: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: 150 },
  momentCardPlayBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  momentCardLabel: {
    fontSize: 11,
    fontFamily: fonts.bodyExtraBold,
    letterSpacing: 0.3,
    color: '#fff',
    paddingHorizontal: 9,
    paddingVertical: 5,
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  momentCardCaption: { fontSize: 13, lineHeight: 17, fontFamily: fonts.body, paddingHorizontal: 10, paddingVertical: 7 },
});

interface VoiceBubbleProps {
  audioUrl: string;
  mine: boolean;
  sentAt: string;
  theme: Theme;
}

function VoiceBubble({ audioUrl, mine, sentAt, theme }: VoiceBubbleProps) {
  const src = abs(audioUrl);
  const player = useAudioPlayer(src ? { uri: src } : null);
  const status = useAudioPlayerStatus(player);
  const playing = status.playing ?? false;
  const duration = status.duration ?? 0;
  const current = status.currentTime ?? 0;

  const bubbleBg = mine ? theme.sun : theme.surface;
  const textColor = mine ? theme.onSun : theme.ink;
  const subColor = mine ? theme.sunDeep : theme.fg3;

  const toggle = () => {
    if (playing) player.pause();
    else player.play();
  };

  return (
    <View style={[vbStyles.wrap, mine ? vbStyles.wrapMine : vbStyles.wrapTheirs, { backgroundColor: bubbleBg, borderColor: mine ? theme.sunDeep : theme.border }]}>
      <TouchableOpacity
        onPress={toggle}
        style={[vbStyles.playBtn, { backgroundColor: mine ? theme.sunSoft : theme.grapeSoft }]}
        activeOpacity={0.75}
        accessibilityLabel={playing ? 'Pause' : 'Play'}
      >
        <Text style={[vbStyles.playIcon, { color: mine ? theme.sunDeep : theme.grapeDeep }]}>{playing ? 'II' : '▶'}</Text>
      </TouchableOpacity>
      <View style={vbStyles.info}>
        <View style={vbStyles.progressBar}>
          <View
            style={[
              vbStyles.progressFill,
              {
                backgroundColor: mine ? theme.sunDeep : theme.grape,
                width: duration > 0 ? `${Math.min((current / duration) * 100, 100)}%` as unknown as number : 0,
              },
            ]}
          />
        </View>
        <Text style={[vbStyles.duration, { color: subColor }]}>
          {duration > 0 ? formatDuration(current) + ' / ' + formatDuration(duration) : formatDuration(current)}
        </Text>
      </View>
      <Text style={[vbStyles.time, { color: subColor }]}>{formatHHMM(sentAt)}</Text>
    </View>
  );
}

const vbStyles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
    minWidth: 200,
    maxWidth: 280,
  },
  wrapMine: { borderBottomLeftRadius: 24, borderBottomRightRadius: 7 },
  wrapTheirs: { borderBottomLeftRadius: 7, borderBottomRightRadius: 24 },
  playBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  playIcon: { fontSize: 14, fontWeight: '700' },
  info: { flex: 1, gap: 4 },
  progressBar: {
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(128,128,128,0.2)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 1.5 },
  duration: { fontSize: 10 },
  time: { fontSize: 10, flexShrink: 0, display: 'none' }, // hidden: Messenger-style, time shows on the separators
});

// ---------------------------------------------------------------------------
// FileBubble: icon + filename + size + tap to open (mirrors web file card)
// ---------------------------------------------------------------------------

interface FileBubbleProps {
  fileUrl: string;
  fileName: string;
  fileSize: number;
  mine: boolean;
  sentAt: string;
  replyQuote: React.ReactNode;
  theme: Theme;
}

function FileBubble({ fileUrl, fileName, fileSize, mine, sentAt, replyQuote, theme }: FileBubbleProps) {
  const bubbleBg = mine ? theme.sun : theme.surface;
  const textColor = mine ? theme.onSun : theme.ink;
  const subColor = mine ? theme.sunDeep : theme.fg3;
  const borderStyle = mine
    ? { borderColor: theme.sunDeep, borderWidth: 1.5 }
    : { borderColor: theme.border, borderWidth: 1.5 };

  const openFile = () => {
    // Absolutize root-relative backend URLs (e.g. /v1/uploads/file/<key>) so the
    // file opens on native, matching the image fix.
    const href = abs(fileUrl);
    if (href) {
      Linking.openURL(href).catch(() => {});
    }
  };

  return (
    <TouchableOpacity
      onPress={openFile}
      activeOpacity={0.8}
      style={[fbStyles.wrap, mine ? fbStyles.wrapMine : fbStyles.wrapTheirs, { backgroundColor: bubbleBg }, borderStyle]}
    >
      {replyQuote}
      <View style={fbStyles.row}>
        <View style={[fbStyles.iconWrap, { backgroundColor: mine ? theme.sunSoft : theme.grapeSoft }]}>
          <Text style={[fbStyles.icon, { color: mine ? theme.sunDeep : theme.grapeDeep }]}>{'doc'}</Text>
        </View>
        <View style={fbStyles.nameBlock}>
          <Text style={[fbStyles.name, { color: textColor }]} numberOfLines={2}>{fileName}</Text>
          <Text style={[fbStyles.size, { color: subColor }]}>{fileSize > 0 ? formatBytes(fileSize) : ''}</Text>
        </View>
      </View>
      <Text style={[fbStyles.time, { color: subColor }]}>{formatHHMM(sentAt)}</Text>
    </TouchableOpacity>
  );
}

const fbStyles = StyleSheet.create({
  wrap: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 12,
    paddingVertical: 10,
    maxWidth: 260,
    gap: 4,
  },
  wrapMine: { borderBottomLeftRadius: 24, borderBottomRightRadius: 7 },
  wrapTheirs: { borderBottomLeftRadius: 7, borderBottomRightRadius: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  icon: { fontSize: 11, fontWeight: '700' },
  nameBlock: { flex: 1, minWidth: 0 },
  name: { fontSize: 13, fontWeight: '600' },
  size: { fontSize: 11, marginTop: 1 },
  time: { fontSize: 10, alignSelf: 'flex-end', display: 'none' }, // hidden: Messenger-style, time shows on the separators
});

// ---------------------------------------------------------------------------
// PhotoBubble (ITEM 15): the single inline-photo renderer for the thread. An
// inline photo that never collapses to a blank box.
//
// Web parity (MediaBubble in MessagesPanel.tsx): while the bytes load we show a
// soft placeholder (spinner), and on a load error (missing, expired, or broken B2
// url) we fall back to a labeled broken-image card with the file name instead of a
// bare empty box. A missing url short-circuits straight to the fallback so an
// image-typed message with no fileUrl still renders.
// ---------------------------------------------------------------------------

/** Broken-image glyph (local react-native-svg; icons.tsx is owned by parallel work). */
function BrokenImageGlyph({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 4.5h18M3 19.5h18M3 4.5v15M21 4.5v15"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Path
        d="M3 15l4.5-4 3 2.5L15 9l6 5.5"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M4 4l16 16" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}

// ITEM 15: a single inline-photo renderer for the whole thread. Telegram/WhatsApp
// grade: the photo shows at its REAL aspect ratio inside a capped box, the
// aspect-ratio space is RESERVED before the bitmap decodes (so the inverted list
// never jumps when an image paints), corners match the bubble, and a soft
// placeholder (spinner) covers the load. A missing/broken url falls back to a
// labeled broken-image card, never a blank box.
//
// The box is capped to PHOTO_MAX_W x PHOTO_MAX_H and clamped for extreme ratios
// (very wide or very tall photos) so one outlier cannot blow out the bubble. The
// ratio comes from server-provided width/height when present, otherwise from a
// one-time Image.getSize() (cached in state so it never refetches on re-render).

const PHOTO_MAX_W = 244;
const PHOTO_MAX_H = 320;
const PHOTO_MIN_W = 132; // keep tiny/very-tall photos tappable
// Clamp aspect ratio so a panorama or a sliver still renders a sane box.
const PHOTO_MIN_RATIO = 0.5; // tallest allowed (w/h); below this we letterbox via min width
const PHOTO_MAX_RATIO = 2.2; // widest allowed (w/h)

// Survives FlatList cell remount on scroll so a re-entered bubble knows its box size on first frame.
const photoNaturalCache = new Map<string, { w: number; h: number }>();

/** Compute the on-screen box (width/height) for a photo of natural size w x h. */
function photoBoxSize(w: number, h: number): { width: number; height: number } {
  if (!(w > 0) || !(h > 0)) return { width: PHOTO_MAX_W, height: Math.round(PHOTO_MAX_W * 0.72) };
  let ratio = w / h;
  if (ratio > PHOTO_MAX_RATIO) ratio = PHOTO_MAX_RATIO;
  if (ratio < PHOTO_MIN_RATIO) ratio = PHOTO_MIN_RATIO;
  // Start from the max width, derive height, then pull back if it exceeds max height.
  let width = PHOTO_MAX_W;
  let height = width / ratio;
  if (height > PHOTO_MAX_H) {
    height = PHOTO_MAX_H;
    width = height * ratio;
  }
  if (width < PHOTO_MIN_W) width = PHOTO_MIN_W;
  return { width: Math.round(width), height: Math.round(height) };
}

interface PhotoBubbleProps {
  url: string;
  name: string;
  mine: boolean;
  /** Per-corner radii from the run shape (so the photo matches the bubble it sits in). */
  radii: {
    borderTopLeftRadius: number;
    borderTopRightRadius: number;
    borderBottomLeftRadius: number;
    borderBottomRightRadius: number;
  };
  /** Server-provided natural dimensions, used to reserve space before the bitmap loads. */
  serverW?: number;
  serverH?: number;
  onPress: () => void;
  onLongPress?: () => void;
  theme: Theme;
}

function PhotoBubble({ url, name, mine, radii, serverW, serverH, onPress, onLongPress, theme }: PhotoBubbleProps) {
  const resolved = abs(url);
  // 'loading' until the first load/error fires; a missing url jumps straight to 'error'.
  const [state, setState] = useState<'loading' | 'ok' | 'error'>(url ? 'loading' : 'error');
  // Seed priority: module cache → server payload dims → null (loadAsync fills it below).
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(() => {
    if (resolved) {
      const cached = photoNaturalCache.get(resolved);
      if (cached) return cached;
    }
    if (serverW && serverH && serverW > 0 && serverH > 0) return { w: serverW, h: serverH };
    return null;
  });

  useEffect(() => {
    if (natural || !resolved) return;
    let alive = true;
    // expo-image loadAsync replaces Image.getSize (build 24): one download probes the
    // natural size AND warms the disk cache, so the render paints from cache.
    ExpoImage.loadAsync(resolved)
      .then((ref) => {
        if (alive && ref && ref.width > 0 && ref.height > 0) {
          const dims = { w: ref.width, h: ref.height };
          photoNaturalCache.set(resolved, dims);
          setNatural(dims);
        }
      })
      .catch(() => {
        if (alive) setState('error');
      });
    return () => { alive = false; };
  }, [resolved, natural]);

  const box = natural ? photoBoxSize(natural.w, natural.h) : { width: PHOTO_MAX_W, height: Math.round(PHOTO_MAX_W * 0.72) };

  // Broken/missing: a labeled fallback at the reserved box size (never a blank box).
  if (state === 'error') {
    return (
      <TouchableOpacity onPress={onPress} onLongPress={onLongPress} delayLongPress={400} activeOpacity={0.92}>
        <View
          style={[
            pbStyles.fallback,
            radii,
            { width: box.width, height: box.height, backgroundColor: mine ? theme.sunSoft : theme.grapeSoft },
          ]}
        >
          <BrokenImageGlyph size={24} color={mine ? theme.sunDeep : theme.grapeDeep} />
          <Text style={[pbStyles.fallbackText, { color: mine ? theme.sunDeep : theme.fg2 }]} numberOfLines={2}>
            {name || t('Photo unavailable')}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity onPress={onPress} onLongPress={onLongPress} delayLongPress={400} activeOpacity={0.92}>
      <View style={[radii, pbStyles.frame, { width: box.width, height: box.height, backgroundColor: mine ? theme.sunSoft : theme.grapeSoft }]}>
        <ExpoImage
          source={{ uri: resolved }}
          style={{ width: box.width, height: box.height }}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={0}
          accessibilityLabel={name || 'photo'}
          onError={() => setState('error')}
          onLoad={() => setState('ok')}
        />
        {state === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, pbStyles.loadingOverlay, { backgroundColor: mine ? theme.sunSoft : theme.grapeSoft }]}>
            <ActivityIndicator color={mine ? theme.sunDeep : theme.grape} />
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

const pbStyles = StyleSheet.create({
  // overflow:hidden so the bitmap is clipped to the rounded corners.
  frame: { overflow: 'hidden' },
  loadingOverlay: { alignItems: 'center', justifyContent: 'center' },
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  fallbackText: { fontSize: 12.5, fontFamily: fonts.bodyMedium, textAlign: 'center' },
});

// ---------------------------------------------------------------------------
// AlbumBubble (ITEM 16): several photos posted together render as one mosaic
// instead of N stacked bubbles. 2 = side by side, 3 = two-up + one full, 4 = 2x2,
// 5+ = 2x2 with a "+N" overlay on the last tile. Tapping any tile opens the
// lightbox at that photo with the whole album swipeable.
//
// `messages` arrives newest-first (gMsgs order). We reverse to chronological so
// the album reads top-left = oldest, like Telegram/WhatsApp; the lightbox is fed
// the same chronological URI list so swipe order matches the grid. Each tile is a
// fixed-size cover crop, so the album always measures a non-zero height (it can
// never collapse the inverted thread). A tile whose image fails shows a soft
// placeholder rather than a hole.
// ---------------------------------------------------------------------------

const ALBUM_W = 252; // total mosaic width (within the bubble column max)
const ALBUM_GAP = 3;
const ALBUM_RADIUS = 16;

/** One tile: a cover-cropped photo with a soft placeholder + broken fallback, plus an
 *  optional "+N" overlay (for the last tile of a 5+ album). */
function AlbumTile({
  uri,
  width,
  height,
  mine,
  more,
  onPress,
  onLongPress,
  theme,
}: {
  uri: string;
  width: number;
  height: number;
  mine: boolean;
  more: number; // > 0 renders a "+N" overlay
  onPress: () => void;
  onLongPress: () => void;
  theme: Theme;
}) {
  const [errored, setErrored] = useState(false);
  const soft = mine ? theme.sunSoft : theme.grapeSoft;
  return (
    <TouchableOpacity onPress={onPress} onLongPress={onLongPress} delayLongPress={400} activeOpacity={0.9}>
      <View style={{ width, height, backgroundColor: soft, overflow: 'hidden' }}>
        {errored ? (
          <View style={[StyleSheet.absoluteFill, albumStyles.tileFallback]}>
            <BrokenImageGlyph size={20} color={mine ? theme.sunDeep : theme.grapeDeep} />
          </View>
        ) : (
          <Image
            source={{ uri: abs(uri) }}
            style={{ width, height }}
            resizeMode="cover"
            accessibilityLabel="photo"
            onError={() => setErrored(true)}
          />
        )}
        {more > 0 ? (
          <View style={[StyleSheet.absoluteFill, albumStyles.moreOverlay]} pointerEvents="none">
            <Text style={albumStyles.moreText}>{`+${more}`}</Text>
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

function AlbumBubble({
  messages,
  mine,
  onSwipeReply,
  onLongPress,
  onOpen,
  theme,
}: {
  messages: MessageDto[];
  mine: boolean;
  onSwipeReply: (m: MessageDto) => void;
  onLongPress: (m: MessageDto) => void;
  /** Open the lightbox at `startIndex` over the album's chronological URI list. */
  onOpen: (startIndex: number, uris: string[]) => void;
  theme: Theme;
}) {
  // Chronological order (oldest first) for display; gMsgs is newest-first.
  const ordered = [...messages].reverse();
  const uris = ordered.map((m) => albumPhotoUrlOf(m) ?? '').filter((u) => u.length > 0);

  // Defensive: should never happen (buildAlbumSegments only makes albums from >= 2 url-bearing
  // photos), but if the urls evaporated, render nothing extra rather than a broken grid. The
  // group still has its other bubbles, so the thread is never blank because of this.
  if (uris.length < 2) return null;

  const count = uris.length;
  const shown = Math.min(count, 4); // at most 4 tiles; a 5+ album shows +N on the 4th
  const tile = (idx: number, w: number, h: number) => (
    <AlbumTile
      key={idx}
      uri={uris[idx]!}
      width={w}
      height={h}
      mine={mine}
      more={idx === shown - 1 && count > 4 ? count - 4 : 0}
      onPress={() => onOpen(idx, uris)}
      onLongPress={() => onLongPress(ordered[idx]!)}
      theme={theme}
    />
  );

  const full = ALBUM_W;
  const half = (ALBUM_W - ALBUM_GAP) / 2;

  let mosaic: React.ReactNode;
  if (shown === 2) {
    // Two side by side.
    const h = 168;
    mosaic = (
      <View style={{ flexDirection: 'row', gap: ALBUM_GAP }}>
        {tile(0, half, h)}
        {tile(1, half, h)}
      </View>
    );
  } else if (shown === 3) {
    // Two-up on top, one full below (2 + 1).
    const topH = 120;
    const botH = 132;
    mosaic = (
      <View style={{ gap: ALBUM_GAP }}>
        <View style={{ flexDirection: 'row', gap: ALBUM_GAP }}>
          {tile(0, half, topH)}
          {tile(1, half, topH)}
        </View>
        {tile(2, full, botH)}
      </View>
    );
  } else {
    // 4, or 5+ (the 4th tile carries the +N overlay): a 2x2 grid.
    const h = 124;
    mosaic = (
      <View style={{ gap: ALBUM_GAP }}>
        <View style={{ flexDirection: 'row', gap: ALBUM_GAP }}>
          {tile(0, half, h)}
          {tile(1, half, h)}
        </View>
        <View style={{ flexDirection: 'row', gap: ALBUM_GAP }}>
          {tile(2, half, h)}
          {tile(3, half, h)}
        </View>
      </View>
    );
  }

  // Swipe-to-reply targets the newest photo in the run (messages[0], newest-first). Long-press
  // is per-tile (handled in AlbumTile). The rounded, clipped frame matches a single photo bubble.
  return (
    <SwipeableMessage mine={mine} onTrigger={() => onSwipeReply(messages[0]!)} theme={theme}>
      <View style={albumStyles.frame}>{mosaic}</View>
    </SwipeableMessage>
  );
}

const albumStyles = StyleSheet.create({
  frame: { width: ALBUM_W, borderRadius: ALBUM_RADIUS, overflow: 'hidden', marginBottom: 4 },
  tileFallback: { alignItems: 'center', justifyContent: 'center' },
  moreOverlay: { backgroundColor: 'rgba(0,0,0,0.42)', alignItems: 'center', justifyContent: 'center' },
  moreText: { color: '#fff', fontSize: 26, fontFamily: fonts.bodyExtraBold },
});

// ---------------------------------------------------------------------------
// ChatLightbox (ITEM 17): full-screen photo viewer with pinch-zoom, pan when
// zoomed, double-tap to zoom in/out, horizontal swipe between the photos in the
// tapped set, and a Save/share button.
//
// Reuse note: the Moments viewer (app/moment/[id].tsx Lightbox) was evaluated but
// not reused. It is a "contain" image with double-tap-to-LIKE and a like/comment/
// save rail wired to moment post state, with no pinch-zoom or pan. Chat photos need
// real zoom/pan and different semantics (double-tap zooms, not likes), so this is a
// purpose-built gesture viewer on the same react-native-gesture-handler +
// react-native-reanimated stack the rest of the screen already uses.
//
// Save: expo-media-library is NOT a dependency (confirmed in package.json), and
// adding a native module would break OTA. So Save opens the OS share sheet via RN's
// built-in Share with the image URL; on iOS that sheet includes "Save Image" (and
// AirDrop/share targets), which is the OTA-safe path. Same pattern the Moments
// viewer already uses for its share action.
// ---------------------------------------------------------------------------

const { width: LB_W, height: LB_H } = Dimensions.get('window');
const LB_MAX_SCALE = 4;
const LB_DOUBLE_TAP_SCALE = 2.5;

/** One zoomable page. Pinch to zoom, pan when zoomed, double-tap to toggle zoom.
 *  onZoomChange(true) when scale leaves 1 so the parent can freeze horizontal paging. */
function ZoomablePhoto({
  uri,
  onZoomChange,
}: {
  uri: string;
  onZoomChange: (zoomed: boolean) => void;
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  // Local mirror of "is this page zoomed". Drives BOTH the parent (which freezes
  // horizontal paging) and the pan gesture's enabled flag: at scale 1 the pan
  // recognizer is fully disabled so the parent FlatList owns the horizontal swipe
  // between photos; once zoomed, pan takes over for dragging around the image.
  const [isZoomed, setIsZoomed] = useState(false);
  const setZoom = useCallback(
    (z: boolean) => {
      setIsZoomed(z);
      onZoomChange(z);
    },
    [onZoomChange],
  );

  const reset = () => {
    'worklet';
    scale.value = withTiming(1);
    tx.value = withTiming(0);
    ty.value = withTiming(0);
    savedScale.value = 1;
    savedTx.value = 0;
    savedTy.value = 0;
    runOnJS(setZoom)(false);
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      const next = Math.min(Math.max(savedScale.value * e.scale, 1), LB_MAX_SCALE);
      scale.value = next;
      if (next > 1) runOnJS(setZoom)(true);
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1.01) reset();
    });

  // Pan is enabled only while zoomed (see setZoom). Drags the zoomed image within bounds.
  const pan = Gesture.Pan()
    .enabled(isZoomed)
    .onUpdate((e) => {
      if (scale.value <= 1) return;
      // Allow panning proportional to how far past the frame the zoomed image extends.
      const maxX = ((scale.value - 1) * LB_W) / 2;
      const maxY = ((scale.value - 1) * LB_H) / 2;
      tx.value = Math.min(Math.max(savedTx.value + e.translationX, -maxX), maxX);
      ty.value = Math.min(Math.max(savedTy.value + e.translationY, -maxY), maxY);
    })
    .onEnd(() => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.value > 1) {
        reset();
      } else {
        scale.value = withTiming(LB_DOUBLE_TAP_SCALE);
        savedScale.value = LB_DOUBLE_TAP_SCALE;
        runOnJS(setZoom)(true);
      }
    });

  // Pinch + pan run together; double-tap races them (a quick two-tap zooms).
  const composed = Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan));

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={composed}>
      <View style={lbStyles.page}>
        <Animated.Image
          source={{ uri: abs(uri) }}
          style={[lbStyles.image, style]}
          resizeMode="contain"
          accessibilityLabel="photo"
        />
      </View>
    </GestureDetector>
  );
}

function ChatLightbox({
  uris,
  startIndex,
  insets,
  theme,
  onClose,
}: {
  uris: string[];
  startIndex: number;
  insets: EdgeInsets;
  theme: Theme;
  onClose: () => void;
}) {
  const [page, setPage] = useState(startIndex);
  // When any photo is zoomed we freeze horizontal paging so the pan gesture owns the
  // drag (otherwise a zoomed pan would also flip pages).
  const [zoomed, setZoomed] = useState(false);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / LB_W);
    if (i !== page) setPage(i);
  };

  const onSave = useCallback(() => {
    const href = abs(uris[page] ?? '');
    if (!href) return;
    // OTA-safe: the OS share sheet (Save Image / AirDrop / share targets). No native module.
    Share.share({ url: href }).catch(() => undefined);
  }, [uris, page]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={lbStyles.root}>
        {uris.length > 1 ? (
          <FlatList
            data={uris}
            keyExtractor={(_, i) => String(i)}
            horizontal
            pagingEnabled
            scrollEnabled={!zoomed}
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={startIndex}
            getItemLayout={(_, i) => ({ length: LB_W, offset: LB_W * i, index: i })}
            onMomentumScrollEnd={onScroll}
            renderItem={({ item }) => <ZoomablePhoto uri={item} onZoomChange={setZoomed} />}
          />
        ) : (
          <ZoomablePhoto uri={uris[0] ?? ''} onZoomChange={setZoomed} />
        )}

        {/* Page dots for a multi-photo set */}
        {uris.length > 1 ? (
          <View style={[lbStyles.dots, { top: insets.top + 16 }]} pointerEvents="none">
            {uris.map((_, i) => (
              <View key={i} style={[lbStyles.dot, i === page && lbStyles.dotOn]} />
            ))}
          </View>
        ) : null}

        {/* Close */}
        <TouchableOpacity
          style={[lbStyles.close, { top: insets.top + 8 }]}
          onPress={onClose}
          activeOpacity={0.85}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={t('Close')}
        >
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
            <Path d="M6 6l12 12M18 6L6 18" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
          </Svg>
        </TouchableOpacity>

        {/* Save / share */}
        <TouchableOpacity
          style={[lbStyles.save, { bottom: insets.bottom + 24 }]}
          onPress={onSave}
          activeOpacity={0.85}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={t('Save')}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path d="M12 3v12m0 0l-4-4m4 4l4-4" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
            <Path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
          </Svg>
          <Text style={[lbStyles.saveText, { color: '#fff' }]}>{t('Save')}</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const lbStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  page: { width: LB_W, height: LB_H, alignItems: 'center', justifyContent: 'center' },
  image: { width: LB_W, height: LB_H },
  dots: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.4)' },
  dotOn: { backgroundColor: '#fff' },
  close: {
    position: 'absolute',
    right: 16,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  save: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  saveText: { fontSize: 14, fontFamily: fonts.bodyBold },
});

// InlineVideoBubble: inline playable video in a chat bubble. Uses expo-video (already in the
// native build, so it ships over the air). Shows the first frame with native controls (tap to
// play, tap for fullscreen); it never autoplays, so a thread full of videos stays quiet and
// cheap, and FlatList virtualization means only on-screen players mount.
// Memoized on `url` (its only prop, stable per message) so a parent re-render (e.g. a translation
// arriving elsewhere in the thread) never re-runs useVideoPlayer or remounts the VideoView for an
// unrelated video. That player churn was the biggest re-render cost in a media-heavy thread.
const InlineVideoBubble = React.memo(function InlineVideoBubble({ url }: { url: string }) {
  const player = useVideoPlayer(abs(url) ?? url, (p) => {
    p.muted = false;
    p.loop = false;
  });
  return (
    <View style={ivbStyles.wrap}>
      <VideoView
        player={player}
        style={ivbStyles.video}
        contentFit="contain"
        nativeControls
        accessibilityLabel="video"
      />
    </View>
  );
});

const ivbStyles = StyleSheet.create({
  wrap: { width: 220, height: 280, borderRadius: 14, overflow: 'hidden', backgroundColor: '#000' },
  video: { width: '100%', height: '100%' },
});

// ---------------------------------------------------------------------------
// Styles factory
// ---------------------------------------------------------------------------

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

    // Header (.convo-top): blush bg, safe-area top, 1px bottom border, gap 12.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      paddingBottom: 12,
      borderBottomWidth: 1,
    },
    backBtn: { marginRight: -4, width: 28, height: 34, alignItems: 'center', justifyContent: 'center' },
    headerAvWrap: { flexShrink: 0 },
    headerNameCol: { flex: 1, justifyContent: 'center', minWidth: 0 },
    headerNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    headerName: { fontSize: 16, fontFamily: fonts.bodyExtraBold, flexShrink: 1 },
    // .sub row: 12 fg3 status + the AUTO xl-chip.
    headerSubRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 },
    headerSub: { fontSize: 12, fontFamily: fonts.body, flexShrink: 1 },
    xlChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      flexShrink: 0,
    },
    xlChipText: { fontSize: 11, fontFamily: fonts.bodyExtraBold, color: '#137a5c' },
    verBadge: {
      borderRadius: 10,
      paddingHorizontal: 5,
      paddingVertical: 1,
      flexShrink: 0,
    },
    verBadgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
    callBtn: {
      width: 34,
      height: 34,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // List (.thread mobile: 14px sides)
    listContent: { paddingHorizontal: 8, paddingTop: 8 },
    emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60 },
    emptyText: { fontSize: 15 },

    // Day divider (.daydiv): centered pill, rgba(74,58,85,.07), fg3 11/700.
    dayDividerWrap: {
      alignItems: 'center',
      marginVertical: 8,
    },
    dayDividerPill: {
      backgroundColor: 'rgba(74,58,85,0.07)',
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 5,
    },
    dayDividerLabel: {
      fontSize: 11,
      fontFamily: fonts.bodyBold,
      letterSpacing: 0.3,
    },
    // ITEM 22: floating day pill, overlaid at the top-center of the list container. Reuses the
    // dayDividerPill look. A touch more opaque than the inline pill so it stays legible while
    // bubbles scroll underneath it.
    floatingDayWrap: {
      position: 'absolute',
      top: 8,
      left: 0,
      right: 0,
      alignItems: 'center',
      zIndex: 5,
    },

    // "Unread messages" divider (Telegram): a centered label flanked by hairlines.
    unreadDividerWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginVertical: 10,
      paddingHorizontal: 16,
    },
    unreadDividerLine: {
      flex: 1,
      height: 1.5,
      borderRadius: 1,
    },
    unreadDividerLabel: {
      fontSize: 11,
      fontFamily: fonts.bodyExtraBold,
      letterSpacing: 0.4,
    },

    // Message group row. ITEM 18: a clearly larger gap BETWEEN groups (different sender
    // or a >60s break) than WITHIN a run. Inside a run, consecutive bubbles are only
    // ~2px apart (each bubble's marginVertical:1) so they read as one connected column;
    // here we space whole groups apart so the runs stay visually distinct.
    groupRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      marginVertical: 5,
    },
    groupRowMine: { justifyContent: 'flex-end' },
    groupRowTheirs: { justifyContent: 'flex-start' },
    avatarWrap: { marginRight: 6, alignSelf: 'flex-end', flexShrink: 0 },
    // No reserved avatar-width gutter on the outgoing (mine) side: own bubbles hug the right edge
    // (only the list's 8px padding), the modern messenger look. Theirs still shows the avatar.
    avatarSpacer: { width: 0 },
    bubblesCol: { flexDirection: 'column', maxWidth: '84%' },
    bubblesColMine: { alignItems: 'flex-end' },
    bubblesColTheirs: { alignItems: 'flex-start' },
    senderName: { fontSize: 11, fontWeight: '600', marginBottom: 2, paddingLeft: 2 },

    // Bubble (.bubble): r-bubble 24 with the small 7px tail, 1.5px border, soft shadow.
    //   mobile padding 10x13, font 14. them: 24/24/24/7. me: 24/24/7/24.
    bubble: {
      borderWidth: 1.5,
      paddingHorizontal: 13,
      paddingVertical: 10,
      marginVertical: 1,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      shadowColor: 'rgba(74,58,85,1)',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.08,
      shadowRadius: 8,
      elevation: 1,
    },
    bubbleMine: { borderBottomLeftRadius: 24, borderBottomRightRadius: 7 },
    bubbleTheirs: { borderBottomLeftRadius: 7, borderBottomRightRadius: 24 },
    bubbleText: { fontSize: 14, lineHeight: 14 * 1.45, fontFamily: fonts.body },
    // The design's .og: the muted second language under a hairline (original for inbound, the
    // counterpart-language preview for outbound). Color is set inline to the bubble's text color.
    ogLine: { marginTop: 5, paddingTop: 5, borderTopWidth: 1, borderTopColor: 'rgba(74,58,85,0.14)', fontSize: 11, lineHeight: 15, opacity: 0.62 },
    // Outgoing bubble text is weight 500 (web .msg.me .bubble { font-weight: 500 }).
    bubbleTextMine: { fontFamily: fonts.bodyMedium },
    // Translation tag row above the text: globe + 10px/800 uppercase label (web .xltag).
    xlTagRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 5 },
    xlTag: {
      fontSize: 10,
      fontFamily: fonts.bodyExtraBold,
      letterSpacing: 0.03 * 10,
      textTransform: 'uppercase',
    },
    // Thin ~14%-opacity divider between translated and original text.
    bubbleDivider: { height: 1, marginTop: 6, marginBottom: 6 },
    bubbleOriginal: { fontSize: 12.5, fontFamily: fonts.bodyMedium, opacity: 0.62, lineHeight: 12.5 * 1.4 },
    editedMarker: { fontSize: 10, fontStyle: 'italic', marginTop: 4 },
    // Bottom meta row: optional "edited" marker sitting just left of the timestamp.
    metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5 },
    // Deleted tombstone: a muted, italic pill with no shadow and no tail emphasis.
    tombstoneBubble: {
      backgroundColor: 'transparent',
      borderColor: theme.border,
      borderStyle: 'dashed',
      shadowOpacity: 0,
      elevation: 0,
    },
    tombstoneText: { fontSize: 13.5, fontStyle: 'italic', fontFamily: fonts.body },
    bubbleImage: { paddingHorizontal: 0, paddingVertical: 0, overflow: 'hidden' },
    inlineImage: { width: 220, height: 165, borderRadius: 14 },

    // WhatsApp in-bubble quote block
    inBubbleQuote: {
      borderLeftWidth: 3,
      borderRadius: 8,
      marginBottom: 6,
      paddingVertical: 4,
      paddingRight: 8,
      paddingLeft: 10,
      overflow: 'hidden',
    },
    inBubbleQuoteContent: { flexShrink: 1, minWidth: 0 },
    inBubbleQuoteName: {
      fontSize: 12,
      fontWeight: '700',
      marginBottom: 1,
    },
    inBubbleQuoteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    // Fixed, overflow-hidden box around the reply thumbnail. Prevents the remote
    // <Image> from leaking its intrinsic pixel height into the bubble's layout on Fabric.
    inBubbleQuoteThumbWrap: {
      width: 32,
      height: 32,
      borderRadius: 4,
      overflow: 'hidden',
      flexShrink: 0,
    },
    inBubbleQuoteSnippet: {
      fontSize: 12,
      lineHeight: 16,
      flexShrink: 1,
      minWidth: 0,
    },

    // "See original" / "see translation" toggle under the original text.
    translationToggle: { fontSize: 11, fontFamily: fonts.bodySemiBold, marginTop: 4 },
    // Time meta (.meta): 10.5 fg3, rendered at the bubble's bottom edge.
    // Per-message timestamp HIDDEN (Messenger-style): the time now lives on the centered separators
    // (dividerLabel). To restore per-bubble times, remove display:'none' here and on the voice/file
    // bubble time styles (vbStyles.time, fbStyles.time).
    bubbleTime: { fontSize: 10.5, fontFamily: fonts.bodySemiBold, marginTop: 4, textAlign: 'right', display: 'none' },

    // ITEM 20: a plain TEXT bubble reserves a little trailing bottom space so the
    // corner-tucked time (cornerMeta, absolutely positioned) never overlaps the last
    // line of text. This replaces the old full metaRow line: short messages become
    // compact instead of paying for an extra line + its margins.
    bubbleTextWithCornerTime: { paddingBottom: 15 },
    // The time row tucked into the bubble's bottom-right corner.
    cornerMeta: {
      position: 'absolute',
      right: 12,
      bottom: 5,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    // Drop bubbleTime's top margin when it sits in the absolute corner row.
    cornerMetaTime: { marginTop: 0 },
    // "edited" marker variant for the corner row (no top margin; baseline-aligned with time).
    editedMarkerInline: { fontSize: 10, fontStyle: 'italic' },
    // ITEM 24: wrapper for the outgoing status tick so it sits centered next to the time without
    // nudging the row height (the 12px glyph is shorter than the 10.5px line box once centered).
    statusTick: { justifyContent: 'center', alignItems: 'center' },
    // ITEM 24: a sticker's time normally stands alone in a column; this small centered row lets the
    // status tick sit to its right without growing the sticker cell's height.
    stickerMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },

    // ITEM 25: the "loading older" spinner. On the inverted list this renders at the visual top.
    loadOlderWrap: { paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },

    // ITEM 23: typing indicator pinned just above the composer (bottom of the inverted list).
    typingWrap: { position: 'absolute', left: 12, bottom: 6 },
    typingPill: {
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 5,
      maxWidth: 260,
      ...shadows.sm,
    },
    typingText: { fontSize: 12.5, fontFamily: fonts.body },

    // Reaction chips
    reactionChips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
      marginTop: 3,
      marginBottom: 2,
    },
    reactionChip: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      gap: 3,
    },
    reactionEmoji: { fontSize: 12 },
    reactionCount: { fontSize: 12, fontFamily: fonts.bodyBold },

    // Jump button
    jumpBtn: {
      position: 'absolute',
      bottom: 12,
      right: 16,
      width: 42,
      height: 42,
      borderRadius: 21,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOpacity: 0.12,
      shadowRadius: 6,
      elevation: 4,
    },
    jumpBtnIcon: { fontSize: 18, fontWeight: '700', lineHeight: 22 },
    jumpBadge: {
      position: 'absolute',
      top: -4,
      right: -4,
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 3,
    },
    jumpBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },

    // Nara suggestion bar
    suggestionBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderTopWidth: 1,
    },
    suggestionAccept: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
    },
    naraChip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, flexShrink: 0 },
    naraChipText: { color: '#fff', fontSize: 10, fontWeight: '700', letterSpacing: 0.3 },
    suggestionOriginal: { fontSize: 13, flexShrink: 1, textDecorationLine: 'line-through', maxWidth: 90 },
    suggestionArrow: { fontSize: 13, flexShrink: 0 },
    suggestionCorrected: { fontSize: 13, fontWeight: '600', flexShrink: 1, maxWidth: 110 },
    suggestionDismiss: { paddingLeft: 12, paddingVertical: 4, flexShrink: 0 },
    suggestionDismissText: { fontSize: 15, fontWeight: '500' },

    // WhatsApp reply preview bar above composer
    replyBar: {
      flexDirection: 'row',
      alignItems: 'stretch',
      borderTopWidth: 1,
      paddingVertical: 8,
      paddingRight: 12,
    },
    replyBarAccent: {
      width: 3,
      borderRadius: 2,
      marginLeft: 12,
      marginRight: 10,
    },
    replyBarContent: {
      flex: 1,
      justifyContent: 'center',
      minWidth: 0,
    },
    replyBarName: {
      fontSize: 12,
      fontWeight: '700',
      marginBottom: 2,
    },
    replyBarSnippetRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    replyBarThumb: {
      width: 28,
      height: 28,
      borderRadius: 3,
      flexShrink: 0,
    },
    replyBarSnippet: {
      fontSize: 13,
      flex: 1,
    },
    replyBarClose: {
      paddingLeft: 8,
      paddingVertical: 4,
      alignSelf: 'center',
    },
    replyBarCloseText: {
      fontSize: 18,
      fontWeight: '500',
      lineHeight: 22,
    },

    // Composer (.composer mobile): 10/14, on chat-bg, no top border.
    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 10,
    },
    // Staged-media strip above the composer (photos/videos picked but not yet sent).
    stagedTray: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 14,
      paddingHorizontal: 18,
      paddingTop: 12,
    },
    // overflow visible so the X can sit on the corner, outside the rounded thumb.
    stagedItem: { width: 64, height: 64 },
    stagedThumbWrap: { width: 64, height: 64, borderRadius: 12, overflow: 'hidden', borderWidth: 1 },
    stagedThumb: { width: 64, height: 64 },
    stagedVideoTile: { width: 64, height: 64, backgroundColor: 'rgba(74,58,85,0.85)', alignItems: 'center', justifyContent: 'center' },
    // CSS-triangle "play" mark, so no emoji/glyph (the sim font renders those as tofu).
    stagedPlayTriangle: {
      width: 0,
      height: 0,
      borderTopWidth: 7,
      borderBottomWidth: 7,
      borderLeftWidth: 12,
      borderTopColor: 'transparent',
      borderBottomColor: 'transparent',
      borderLeftColor: '#fff',
      marginLeft: 3,
    },
    stagedOverlay: { backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
    stagedOverlayError: { backgroundColor: 'rgba(214,69,69,0.55)', alignItems: 'center', justifyContent: 'center' },
    stagedErrorMark: { color: '#fff', fontSize: 22, fontFamily: fonts.bodyExtraBold },
    stagedRemove: {
      position: 'absolute',
      top: -7,
      right: -7,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: 'rgba(20,12,24,0.92)',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: '#fff',
    },
    stagedRemoveX: { color: '#fff', fontSize: 15, lineHeight: 17, fontFamily: fonts.bodyExtraBold, textAlign: 'center' },
    // Themed "fix translation" modal (replaces the native iOS alert).
    fixBackdrop: { flex: 1, backgroundColor: 'rgba(20,12,24,0.45)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
    fixCard: {
      width: '100%',
      maxWidth: 360,
      borderRadius: 22,
      padding: 20,
      shadowColor: 'rgba(74,58,85,1)',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.18,
      shadowRadius: 24,
      elevation: 10,
    },
    fixTitle: { fontSize: 19, fontFamily: fonts.display, marginBottom: 6 },
    fixSubtitle: { fontSize: 13, fontFamily: fonts.body, lineHeight: 18, marginBottom: 14 },
    // Read-only "original" context block above the input. Muted, with a bounded scroll for long text.
    fixOriginal: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 14 },
    fixOriginalLabel: { fontSize: 10, fontFamily: fonts.bodyExtraBold, letterSpacing: 0.4, marginBottom: 3 },
    fixOriginalScroll: { maxHeight: 96 },
    fixOriginalText: { fontSize: 14, fontFamily: fonts.body, lineHeight: 19 },
    fixInput: {
      borderWidth: 1.5,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      fontFamily: fonts.body,
      minHeight: 48,
      maxHeight: 130,
      marginBottom: 16,
    },
    fixBtnRow: { flexDirection: 'row', gap: 10 },
    fixBtn: { flex: 1, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    fixBtnCancel: { borderWidth: 1.5, backgroundColor: 'transparent' },
    fixBtnCancelText: { fontSize: 15, fontFamily: fonts.bodySemiBold },
    fixBtnSaveText: { fontSize: 15, fontFamily: fonts.bodyExtraBold, color: '#fff' },
    // File-attach control to the left of the pill.
    fileAttachBtn: {
      width: 30,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    attachIcon: { fontSize: 24, fontWeight: '400', lineHeight: 28 },
    // Pill input row (.inbar mobile): white bg, 2px border, radius 22, padding 7 7 7 14, gap 8.
    inputPill: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 0,
      borderWidth: 1.5,
      borderRadius: 26,
      paddingLeft: 5,
      paddingRight: 5,
      paddingVertical: 4,
      minHeight: 48,
    },
    // Flat icon button inside the pill (no background); the icon carries the color.
    pillIconBtn: {
      width: 34,
      height: 38,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Filled grape send button inside the pill (replaces the thumbs-up once you type).
    pillSend: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Recording state: small red dot + a one-line hint that fills the pill.
    recDot: { width: 9, height: 9, borderRadius: 5, marginLeft: 8, marginRight: 4 },
    recHint: { flex: 1, fontSize: 14, fontFamily: fonts.body, marginLeft: 6 },
    input: {
      flex: 1,
      paddingVertical: Platform.OS === 'ios' ? 6 : 4,
      fontSize: 15,
      fontFamily: fonts.body,
      maxHeight: 96,
    },
    // .send: 44x44, r14, grape bg, 2px #fff border, chunky hard shadow (0 4px 0 grapeDeep).
    sendBtn: {
      width: 44,
      height: 44,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: '#fff',
      alignItems: 'center',
      justifyContent: 'center',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },

    // Edit actions row (replaces send button when editing)
    editActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    editSaveBtn: {
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 9,
      height: 42,
      alignItems: 'center',
      justifyContent: 'center',
    },
    editSaveBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
    editCancelBtn: {
      borderRadius: 20,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 9,
      height: 42,
      alignItems: 'center',
      justifyContent: 'center',
    },
    editCancelBtnText: { fontSize: 14 },

    // Long-press menu modal
    menuOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    menuCard: {
      borderRadius: 16,
      borderWidth: 1,
      width: 280,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOpacity: 0.2,
      shadowRadius: 12,
      elevation: 8,
    },
    emojiRow: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      paddingVertical: 10,
      paddingHorizontal: 8,
    },
    emojiBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emojiBtnText: { fontSize: 22 },
    menuDivider: { height: 1, marginHorizontal: 0 },
    menuItem: {
      paddingVertical: 14,
      paddingHorizontal: 20,
    },
    menuItemText: { fontSize: 16 },

    // (The old inline lightbox styles were removed; ITEM 17's ChatLightbox owns its own
    // styles in lbStyles, including pinch-zoom, swipe-between, and the Save button.)

    // Header actions cluster (.acts): tight 6px gap.
    acts: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
    // Overflow "..." button in header
    overflowBtn: {
      width: 34,
      height: 34,
      alignItems: 'center',
      justifyContent: 'center',
    },
    overflowIcon: { fontSize: 18, fontWeight: '700', letterSpacing: 1 },

    // Overflow menu card
    overflowCard: {
      borderRadius: 16,
      borderWidth: 1,
      width: 260,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 12,
      elevation: 8,
    },
    overflowTitle: {
      fontSize: 15,
      fontWeight: '700',
      paddingHorizontal: 20,
      paddingVertical: 14,
      borderBottomWidth: 1,
    },
    overflowItem: {
      paddingVertical: 16,
      paddingHorizontal: 20,
    },
    overflowCancel: {
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    overflowItemText: { fontSize: 16 },

    // Request banner
    requestBanner: {
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
    },
    requestBannerText: { fontSize: 13, lineHeight: 19, marginBottom: 10 },
    requestBannerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    requestBannerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    requestAcceptBtn: {
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    requestBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
    requestDeclineBtn: {
      borderRadius: 18,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    requestDeclineBtnText: { fontSize: 13, fontWeight: '600' },
    requestBlockBtn: {
      paddingHorizontal: 8,
      paddingVertical: 8,
    },
    requestBlockBtnText: { fontSize: 13, fontWeight: '600' },

    // Report modal card
    // report* styles moved to src/components/ReportSheet.tsx (god-file split, 2026-06-17).

    // Sticker drawer styles moved to src/components/StickerPicker.tsx (god-file split, 2026-06-17).

    // Mic / voice recording button (matches the send button footprint)
    micBtn: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Active recording row (timer + cancel + send)
    voiceRecordingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    voiceRecordSecs: {
      fontSize: 14,
      fontWeight: '600',
      minWidth: 40,
      textAlign: 'center',
    },
    voiceCancelBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    voiceCancelText: { fontSize: 14, fontWeight: '700', lineHeight: 18 },

    // Sticker message bubble (no background, no border, no shadow). Large and borderless.
    stickerWrap: { paddingVertical: 4, paddingHorizontal: 2 },
    stickerWrapMine: { alignItems: 'flex-end' },
    stickerWrapTheirs: { alignItems: 'flex-start' },
    stickerImage: { width: 104, height: 104 },
    stickerEmoji: { fontSize: 64, lineHeight: 72 },
    // Jumbo emoji: an emoji-only text message rendered large and borderless (Item 19).
    jumboEmoji: { fontSize: 40, lineHeight: 48 },
    // Timestamp under a sticker: small, aligned to the sticker side (not forced right).
    stickerTime: { textAlign: 'left', marginTop: 1, opacity: 0.8 },

    // Inline video: the player frame plus an optional duration badge in the corner.
    videoWrap: { position: 'relative', marginBottom: 4 },
    videoDurationBadge: {
      position: 'absolute',
      right: 8,
      bottom: 8,
      backgroundColor: 'rgba(0,0,0,0.6)',
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    videoDurationText: { color: '#FFFFFF', fontSize: 11, fontFamily: fonts.bodySemiBold },
  });
}
