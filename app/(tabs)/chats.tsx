import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Platform,
  Modal,
  Pressable,
  Alert,
  Animated,
  PanResponder,
  AppState,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import * as Haptics from 'expo-haptics';
import { subscribeToChannel } from '../../src/lib/realtime';
import Svg, { Path, Defs, LinearGradient, Stop, Rect, Line } from 'react-native-svg';
import { useApiToken } from '../../src/lib/auth';
import { api, type ConversationSummaryDto, type ChatProfileDto } from '../../src/lib/api';
import { prefetchMessages, removeCachedMessages } from '../../src/lib/message-cache';
import { getCachedChatListSync, getCachedChatListAsync, setCachedChatList } from '../../src/lib/convo-cache';
import { useTheme, fonts, warmShadows, radii } from '../../src/theme';
import { StoriesRail, type AuthorGroup } from '../../src/components/StoriesRail';
import { ChatRow } from '../../src/components/ChatRow';
import {
  AddIcon,
  SettingsIcon,
  SearchIcon,
  UserIcon,
} from '../../src/components/icons';
import { t } from '../../src/lib/i18n';

// Detect whether a conversation is the saved-messages self-conversation.
// Mirrors the web ConversationsPanel logic: it is saved if its id matches
// savedConvId, OR if all member ids are just the current user (only-me group).
/**
 * Identity-preserving list refresh: keep the PREVIOUS object for every row whose content is
 * unchanged, and return the previous array outright when nothing changed at all. Without this,
 * every focus reload minted fresh identities for all rows and repainted the whole list (and
 * defeated the ChatRow memoization) even when nothing was new.
 */
function preserveRowIdentities<T extends { id: string }>(prev: T[], fresh: T[]): T[] {
  const prevById = new Map(prev.map((p) => [p.id, p] as const));
  const next = fresh.map((f) => {
    const p = prevById.get(f.id);
    return p && JSON.stringify(p) === JSON.stringify(f) ? p : f;
  });
  return next.length === prev.length && next.every((x, i) => x === prev[i]) ? prev : next;
}

function isSavedConversation(
  conv: ConversationSummaryDto,
  myId: string | null,
  savedConvId: string | null,
): boolean {
  if (savedConvId && conv.id === savedConvId) return true;
  // NEVER treat a group as saved messages. A freshly-made group whose other members are not active
  // yet (invited / request_pending) has only me in the active member_ids, which would otherwise make
  // it wrongly show as a second "Saved messages" row. The only-me heuristic below is just a fallback
  // for the real self-conversation before savedConvId loads.
  if (conv.type === 'group') return false;
  const members = conv.memberIds ?? [];
  return members.length === 1 && myId !== null && members[0] === myId;
}

// ---------------------------------------------------------------------------
// SoftBackground -- a barely-there warm vertical gradient painted full-screen
// behind the whole chat list. Top = `bg` (warm beige), bottom = `bgAlt` (a
// gentle blush): in the blush theme that is #FFF7F5 -> #FCEEEC. Using the theme
// tokens keeps it subtle and correct across all four themes. Rendered with
// react-native-svg (no native gradient module), positioned absolutely so the
// transparent content layers above it let the gradient show through.
// ---------------------------------------------------------------------------

function SoftBackground() {
  const thm = useTheme();
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id="chatsBg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={thm.bg} />
          <Stop offset="1" stopColor={thm.bgAlt} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#chatsBg)" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// MeHeader -- the .side-head brandrow: the "NarraTalk" wordmark on the left,
// two .iconbtn on the right (people -> Find, gear -> Settings). Matches the web
// MeHeader (apps/narratalk-web/src/App.tsx ~1110-1142). Safe-area top padding.
// ---------------------------------------------------------------------------

function MeHeader({
  topInset,
  onOpenSearch,
  onOpenDiscover,
  onOpenSettings,
}: {
  topInset: number;
  onOpenSearch: () => void;
  onOpenDiscover: () => void;
  onOpenSettings: () => void;
}) {
  const thm = useTheme();
  return (
    <View style={[headerStyles.sideHead, { backgroundColor: thm.surface, paddingTop: topInset + 12 }]}>
      <View style={headerStyles.brandrow}>
        {/* Wordmark: "Narra" in ink + "Talk" in sun-deep, Fredoka ~26. */}
        <Text style={[headerStyles.wm, { color: thm.ink }]} numberOfLines={1}>
          Narra<Text style={{ color: thm.sunDeep }}>Talk</Text>
        </Text>
        <View style={headerStyles.headActions}>
          <TouchableOpacity
            onPress={onOpenSearch}
            style={[headerStyles.iconbtn, { backgroundColor: thm.surfaceSunken, borderTopColor: 'rgba(255,255,255,0.6)' }]}
            activeOpacity={0.7}
            hitSlop={6}
            accessibilityLabel={t('Search messages')}
          >
            <SearchIcon size={19} color={thm.fg2} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onOpenDiscover}
            style={[headerStyles.iconbtn, { backgroundColor: thm.surfaceSunken, borderTopColor: 'rgba(255,255,255,0.6)' }]}
            activeOpacity={0.7}
            hitSlop={6}
            accessibilityLabel={t('Friends and people')}
          >
            <UserIcon size={19} color={thm.fg2} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onOpenSettings}
            style={[headerStyles.iconbtn, { backgroundColor: thm.surfaceSunken, borderTopColor: 'rgba(255,255,255,0.6)' }]}
            activeOpacity={0.7}
            hitSlop={6}
            accessibilityLabel={t('Settings')}
          >
            <SettingsIcon size={19} color={thm.fg2} />
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const headerStyles = StyleSheet.create({
  // .side-head on mobile: padding (12 + safe top) 16 8.
  sideHead: { paddingHorizontal: 16, paddingBottom: 8 },
  // .brandrow: space-between, 12px bottom margin on mobile.
  brandrow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  // .brandrow .wm: Fredoka 600 / 26 on mobile, -0.01em tracking.
  wm: { fontFamily: fonts.displaySemiBold, fontSize: 26, letterSpacing: -0.3, flexShrink: 1 },
  headActions: { flexDirection: 'row', gap: 6 },
  // .iconbtn: 38x38, radius 12, surface-sunken bg. Soft-neumorphic: a faint
  // 1px white top highlight (top-left light) + a gentle warm contact shadow.
  iconbtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: 1,
    ...warmShadows.lift,
  },
});

// ---------------------------------------------------------------------------
// Chats section head + filter chips (.chats-head + .filters). Both live inside
// the scrolling list header, mirroring the web sidebar layout.
// ---------------------------------------------------------------------------

type Filter = 'All' | 'Unread' | 'Groups';

// Multi-select is not built yet (web reveals row checkboxes; mobile has no consumer for the
// toggle). Gate the chip off until it ships so the header carries no dead control.
const SELECT_MODE_ENABLED = false;

function ChatsHead({ onSelect, onNew }: { onSelect: () => void; onNew: () => void }) {
  const thm = useTheme();
  return (
    <View style={headStyles.row}>
      {/* .chats-head h2: Fredoka 600 / 22 / ink. */}
      <Text style={[headStyles.h2, { color: thm.ink }]}>{t('Chats')}</Text>
      <View style={headStyles.right}>
        {/* "Select" chip: surface-sunken pill, fg-2, Manrope 700/12. HIDDEN until multi-select
            actually ships: the toggle had no consumer, so the chip did nothing on tap, and a
            dead control on the primary screen reads as a broken app. Flip back when wired. */}
        {SELECT_MODE_ENABLED ? (
          <TouchableOpacity
            onPress={onSelect}
            style={[headStyles.selectChip, { backgroundColor: thm.surfaceSunken }]}
            activeOpacity={0.75}
            hitSlop={4}
          >
            <Text style={[headStyles.selectChipText, { color: thm.fg2 }]}>{t('Select')}</Text>
          </TouchableOpacity>
        ) : null}
        {/* "+ New": a soft pill matching the Select chip (per Tan: look like
            Select). No gradient/glow/border. A grape icon + label keep it
            readable as the primary action without the loud treatment. */}
        <TouchableOpacity
          onPress={onNew}
          style={[headStyles.newChip, { backgroundColor: thm.surfaceSunken }]}
          activeOpacity={0.75}
          hitSlop={4}
        >
          <AddIcon size={14} color={thm.grape} strokeWidth={2.6} />
          <Text style={[headStyles.newChipText, { color: thm.grape }]}>{t('New')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const headStyles = StyleSheet.create({
  // .chats-head: space-between, padding 4 16 8 on mobile.
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  h2: { fontFamily: fonts.displaySemiBold, fontSize: 22 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // .chip (non-active): surface-sunken pill, 700/12, padding 7x14.
  selectChip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  selectChipText: { fontFamily: fonts.bodyBold, fontSize: 12 },
  // "+ New": soft pill matching .selectChip (surface-sunken), with a grape icon
  // + label as a gentle accent. No gradient/glow/border (per Tan: look like Select).
  newChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  newChipText: { fontFamily: fonts.bodyBold, fontSize: 12 },
});

function FilterChips({ active, onChange }: { active: Filter; onChange: (f: Filter) => void }) {
  const thm = useTheme();
  const filters: Filter[] = ['All', 'Unread', 'Groups'];
  return (
    <View style={filterStyles.row}>
      {filters.map((f) => {
        const isActive = active === f;
        return (
          <TouchableOpacity
            key={f}
            onPress={() => onChange(f)}
            style={[
              filterStyles.chip,
              // .chip.active = ink bg + cream text (the navy pill); else surface-sunken + fg-2.
              { backgroundColor: isActive ? thm.ink : thm.surfaceSunken },
            ]}
            activeOpacity={0.75}
          >
            <Text style={[filterStyles.chipText, { color: isActive ? thm.bg : thm.fg2 }]}>{t(f)}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const filterStyles = StyleSheet.create({
  // .filters: gap 8, padding 0 16 8 on mobile.
  row: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  // .chip: pill, 700/12, padding 7x14. Soft warm pill shadow gives a gentle
  // lift; the active (ink) pill reads with subtle depth from the same shadow.
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, ...warmShadows.lift },
  chipText: { fontFamily: fonts.bodyBold, fontSize: 12 },
});

// ---------------------------------------------------------------------------
// Message-requests section header
// ---------------------------------------------------------------------------

function RequestsSectionHeader({ count }: { count: number }) {
  const thm = useTheme();
  return (
    <View style={reqStyles.row}>
      <Text style={[reqStyles.label, { color: thm.grape }]}>{t('Message requests')}</Text>
      <View style={[reqStyles.badge, { backgroundColor: thm.grape }]}>
        <Text style={reqStyles.badgeText}>{count}</Text>
      </View>
    </View>
  );
}

const reqStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, gap: 6 },
  label: { fontSize: 10, fontFamily: fonts.bodyBold, letterSpacing: 0.8, textTransform: 'uppercase' },
  badge: { borderRadius: 10, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: '#fff', fontSize: 10, fontFamily: fonts.bodyBold },
});

// ---------------------------------------------------------------------------
// Long-press action sheet (Modal)
// ---------------------------------------------------------------------------

interface ActionSheetProps {
  visible: boolean;
  onClose: () => void;
  onArchive: () => void;
  onLeave: () => void;
  onMarkRead: () => void;
}

function ConvoActionSheet({ visible, onClose, onArchive, onLeave, onMarkRead }: ActionSheetProps) {
  const thm = useTheme();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={sheetStyles.backdrop} onPress={onClose}>
        <View style={[sheetStyles.sheet, { backgroundColor: thm.surface }]}>
          <ActionRow
            label={t('Mark as read')}
            color={thm.ink}
            onPress={() => { onMarkRead(); onClose(); }}
          />
          <View style={[sheetStyles.divider, { backgroundColor: thm.border }]} />
          <ActionRow
            label={t('Archive')}
            color={thm.ink}
            onPress={() => { onArchive(); onClose(); }}
          />
          <View style={[sheetStyles.divider, { backgroundColor: thm.border }]} />
          <ActionRow
            label={t('Leave conversation')}
            color={thm.coral}
            onPress={() => { onLeave(); onClose(); }}
          />
          <View style={[sheetStyles.divider, { backgroundColor: thm.border }]} />
          <ActionRow label={t('Cancel')} color={thm.fg2} onPress={onClose} />
        </View>
      </Pressable>
    </Modal>
  );
}

function ActionRow({ label, color, icon, onPress }: { label: string; color: string; icon?: React.ReactNode; onPress: () => void }) {
  return (
    <TouchableOpacity style={sheetStyles.row} onPress={onPress} activeOpacity={0.65}>
      {icon ? <View style={sheetStyles.rowIcon}>{icon}</View> : null}
      <Text style={[sheetStyles.rowText, { color }, icon ? sheetStyles.rowTextWithIcon : null]}>{label}</Text>
    </TouchableOpacity>
  );
}

const sheetStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: Platform.OS === 'ios' ? 32 : 16 },
  divider: { height: 1, marginHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 16, paddingHorizontal: 20 },
  rowIcon: { marginRight: 10 },
  rowText: { fontSize: 16, fontFamily: fonts.bodySemiBold, textAlign: 'center' },
  rowTextWithIcon: { textAlign: 'left' },
});

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

/**
 * Moments knob: the right-edge pull tab that opens the Moments page.
 * Matches the web `.po-handle` (a grape `.grip` strip + a rounded `.hlabel`
 * tab with a left chevron). Tap it OR swipe it leftward to open /moments, which
 * slides in from the right on iOS. A one-time peek on mount hints that it is there.
 */
function MomentsKnob({ onPress, color }: { onPress: () => void; color: string }) {
  const peek = React.useRef(new Animated.Value(0)).current;
  const onPressRef = React.useRef(onPress);
  onPressRef.current = onPress;
  React.useEffect(() => {
    const seq = Animated.sequence([
      Animated.delay(900),
      Animated.timing(peek, { toValue: -10, duration: 320, useNativeDriver: true }),
      Animated.timing(peek, { toValue: 0, duration: 420, delay: 600, useNativeDriver: true }),
    ]);
    seq.start();
    return () => seq.stop();
  }, [peek]);

  // Swipe-left-to-open. The tab is both tappable (Pressable below) and draggable: a
  // clear leftward drag follows the finger and, past the threshold, opens Moments.
  // onStartShouldSet stays false so taps still reach the Pressable; we only claim the
  // gesture once it is unambiguously a horizontal-left drag (so vertical list scrolls pass through).
  const pan = React.useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) => g.dx < -6 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderMove: (_e, g) => {
        peek.setValue(Math.max(g.dx, -72));
      },
      onPanResponderRelease: (_e, g) => {
        if (g.dx < -36) onPressRef.current();
        Animated.spring(peek, { toValue: 0, useNativeDriver: true, speed: 16, bounciness: 6 }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(peek, { toValue: 0, useNativeDriver: true, speed: 16, bounciness: 6 }).start();
      },
    }),
  ).current;

  return (
    <Animated.View {...pan.panHandlers} style={[knobStyles.wrap, { transform: [{ translateX: peek }] }]}>
      <View style={[knobStyles.grip, { backgroundColor: color }]} />
      <Pressable
        onPress={onPress}
        hitSlop={12}
        style={[knobStyles.tab, { backgroundColor: color }]}
        accessibilityRole="button"
        accessibilityLabel="Open Moments"
      >
        <Svg width={16} height={16} viewBox="0 0 24 24">
          <Path d="M15 6l-6 6 6 6" stroke="#fff" strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>
    </Animated.View>
  );
}

const knobStyles = StyleSheet.create({
  wrap: { position: 'absolute', right: 0, top: '60%', marginTop: -31, width: 36, height: 62 },
  grip: {
    position: 'absolute', right: 0, top: 0, width: 5, height: 62,
    borderTopLeftRadius: 999, borderBottomLeftRadius: 999,
    shadowColor: '#000', shadowOffset: { width: -2, height: 0 }, shadowOpacity: 0.18, shadowRadius: 6,
  },
  tab: {
    position: 'absolute', right: 0, top: 8, width: 32, height: 46,
    borderTopLeftRadius: 16, borderBottomLeftRadius: 16,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: -6, height: 4 }, shadowOpacity: 0.22, shadowRadius: 12,
    elevation: 6,
  },
});

// ---------------------------------------------------------------------------
// Swipe-to-reveal row actions (WhatsApp/Telegram style)
//
// A LEFT drag on a conversation row reveals trailing (right-side) action
// buttons. We use ReanimatedSwipeable (the maintained replacement for the
// deprecated `Swipeable`): its built-in pan only claims the gesture once the
// drag is clearly horizontal (so the vertical FlatList scroll passes straight
// through), and `dragOffsetFromRightEdge` keeps a small dead-zone so a casual
// tap never opens it. Each button calls the SAME handler the long-press action
// sheet uses; the sheet stays as the secondary path.
//
// Knob coexistence: the Moments knob is a separate right-edge overlay at
// top:60% in a 36px strip. Because this row reveals its actions on a LEFTWARD
// drag (finger moving left, actions sliding in from the right) and the knob
// opens on its own leftward drag that starts INSIDE its 36px tab, a single
// touch resolves to exactly one of them. Set `dragOffsetFromRightEdge` to 24 so
// the row does not begin tracking from the extreme right edge where the knob
// tab sits, leaving the knob's own PanResponder unambiguous in its one row band.
// ---------------------------------------------------------------------------

const SWIPE_ACTION_W = 76;

/** Archive box (down arrow into a tray), white stroke for the colored button. */
function ArchiveGlyph({ size = 22 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4} width={18} height={4} rx={1} stroke="#fff" strokeWidth={1.9} />
      <Path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M9.5 12.5 12 15l2.5-2.5M12 15V9.5" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Open envelope (mark as read), white stroke for the colored button. */
function MarkReadGlyph({ size = 22 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M3 9.5 12 3l9 6.5V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5Z" stroke="#fff" strokeWidth={1.9} strokeLinejoin="round" />
      <Path d="M3 9.5 12 15l9-5.5" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Trash can (remove from my list), white stroke for the colored button. */
function TrashGlyph({ size = 22 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 7h16" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" />
      <Path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M6 7v12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      <Line x1={10} y1={11} x2={10} y2={16} stroke="#fff" strokeWidth={1.9} strokeLinecap="round" />
      <Line x1={14} y1={11} x2={14} y2={16} stroke="#fff" strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

interface SwipeActionDef {
  key: string;
  label: string;
  bg: string;
  glyph: React.ReactNode;
  onPress: () => void;
}

/** One trailing action button. Stretches to the row height and uses theme tones. */
function SwipeActionButton({
  action,
  roundTrailing = false,
}: {
  action: SwipeActionDef;
  roundTrailing?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={action.onPress}
      activeOpacity={0.85}
      style={[
        swipeStyles.action,
        { backgroundColor: action.bg },
        roundTrailing ? swipeStyles.actionTrailing : null,
      ]}
      accessibilityRole="button"
      accessibilityLabel={action.label}
    >
      {action.glyph}
      <Text style={swipeStyles.actionLabel} numberOfLines={1}>{action.label}</Text>
    </TouchableOpacity>
  );
}

/**
 * Wraps a chat row in a left-swipe-to-reveal-right-actions Swipeable. The
 * `actions` are wired by the caller to the same handlers the long-press sheet
 * uses; each one closes the swipeable after firing (so the row settles back).
 */
function SwipeableConvoRow({
  actions,
  children,
}: {
  actions: SwipeActionDef[];
  children: React.ReactNode;
}) {
  const ref = useRef<SwipeableMethods | null>(null);
  // Fire a light haptic the first time the actions become visible, matching the
  // swipe-reply feel on the conversation screen.
  const buzzed = useRef(false);

  const renderRightActions = useCallback(() => {
    const last = actions.length - 1;
    return (
      <View style={[swipeStyles.actionsRow, { width: actions.length * SWIPE_ACTION_W }]}>
        {actions.map((a, i) => (
          <SwipeActionButton
            key={a.key}
            // Round the trailing corners of the last button so the revealed
            // strip matches the row's rounded silhouette (the row keeps its own
            // radius; we do not clip the container, which would cut the row's
            // soft drop shadow).
            roundTrailing={i === last}
            action={{
              ...a,
              onPress: () => {
                ref.current?.close();
                a.onPress();
              },
            }}
          />
        ))}
      </View>
    );
  }, [actions]);

  return (
    <ReanimatedSwipeable
      ref={ref}
      friction={1.6}
      rightThreshold={40}
      // Keep a dead-zone at the extreme right edge so the Moments knob's own
      // leftward drag stays unambiguous and a tap never opens the actions.
      dragOffsetFromRightEdge={24}
      overshootRight={false}
      onSwipeableWillOpen={() => {
        if (!buzzed.current) {
          buzzed.current = true;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
      }}
      onSwipeableClose={() => { buzzed.current = false; }}
      renderRightActions={renderRightActions}
      containerStyle={swipeStyles.swipeContainer}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

const swipeStyles = StyleSheet.create({
  // No overflow:hidden / radius here on purpose: clipping the container would
  // cut the row's soft warm drop shadow. The row keeps its own rounded corners;
  // the revealed action strip rounds its own trailing edge to match.
  swipeContainer: {},
  // The action strip is right-aligned so, with overshootRight off, it sits flush
  // against the row's trailing edge as it is revealed. `stretch` makes each
  // button fill the row height exactly (the row is content-sized, ~62pt).
  actionsRow: { flexDirection: 'row', alignItems: 'stretch', justifyContent: 'flex-end' },
  action: {
    width: SWIPE_ACTION_W,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  actionTrailing: {
    borderTopRightRadius: radii.lg,
    borderBottomRightRadius: radii.lg,
  },
  actionLabel: { color: '#fff', fontSize: 11, fontFamily: fonts.bodyBold },
});

/**
 * One list row (request or regular conversation), memoized. The chats list re-renders on every
 * realtime notify; rows receive identity-stable data (preserveRowIdentities + the patch path) and
 * id-parameterized STABLE callbacks, so the N-1 untouched rows bail out here instead of rebuilding
 * their swipe actions, glyphs, and ChatRow subtree on every incoming message (P1, 2026-06-25 audit).
 */
const ConvoListRow = React.memo(function ConvoListRow({
  convo,
  isRequest,
  myId,
  profiles,
  savedConvId,
  thm,
  onOpen,
  onOpenRequest,
  onRowLongPress,
  onMarkRead,
  onArchive,
  onLeave,
}: {
  convo: ConversationSummaryDto;
  isRequest: boolean;
  myId: string | null;
  profiles: Map<string, ChatProfileDto>;
  savedConvId: string | null;
  thm: ReturnType<typeof useTheme>;
  onOpen: (id: string) => void;
  onOpenRequest: (convo: ConversationSummaryDto) => void;
  onRowLongPress: (id: string) => void;
  onMarkRead: (id: string) => void;
  onArchive: (id: string) => void;
  onLeave: (id: string) => void;
}) {
  const convoId = convo.id;
  const pressOpen = useCallback(() => {
    if (isRequest) onOpenRequest(convo);
    else onOpen(convoId);
  }, [isRequest, onOpenRequest, onOpen, convo, convoId]);
  const pressLong = useCallback(() => onRowLongPress(convoId), [onRowLongPress, convoId]);

  const isRead = (convo.unreadCount ?? 0) === 0;
  // Trailing swipe actions wired to the SAME handlers as the long-press sheet. Mark-read shows
  // only when there is something to clear; Leave is destructive (coral) and confirms via Alert.
  const swipeActions = useMemo<SwipeActionDef[]>(
    () => [
      ...(isRead
        ? []
        : [{
            key: 'read',
            label: t('Read'),
            bg: thm.grape,
            glyph: <MarkReadGlyph />,
            onPress: () => { void onMarkRead(convoId); },
          }]),
      {
        key: 'archive',
        label: t('Archive'),
        bg: thm.fg3,
        glyph: <ArchiveGlyph />,
        onPress: () => { void onArchive(convoId); },
      },
      {
        key: 'leave',
        label: t('Leave'),
        bg: thm.coral,
        glyph: <TrashGlyph />,
        onPress: () => { onLeave(convoId); },
      },
    ],
    [isRead, thm, onMarkRead, onArchive, onLeave, convoId],
  );

  if (isRequest) {
    return (
      <View style={styles.rowGutter}>
        <ChatRow
          item={convo}
          myId={myId}
          profiles={profiles}
          isRequest
          onPress={pressOpen}
          onLongPress={pressLong}
        />
      </View>
    );
  }
  return (
    <View style={styles.rowGutter}>
      <SwipeableConvoRow actions={swipeActions}>
        <ChatRow
          item={convo}
          myId={myId}
          profiles={profiles}
          isSaved={isSavedConversation(convo, myId, savedConvId)}
          onPress={pressOpen}
          onLongPress={pressLong}
        />
      </SwipeableConvoRow>
    </View>
  );
});

export default function ChatsScreen() {
  const getToken = useApiToken();
  const router = useRouter();
  const thm = useTheme();
  const insets = useSafeAreaInsets();

  // Seed from the local list cache so re-entering the Chats tab paints instantly (no spinner). The
  // live load() below still reconciles against the server. See src/lib/convo-cache.ts.
  const seed = getCachedChatListSync();
  const [convos, setConvos] = useState<ConversationSummaryDto[]>(seed?.convos ?? []);
  const [requests, setRequests] = useState<ConversationSummaryDto[]>(seed?.requests ?? []);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(() => new Map(seed?.profiles ?? []));
  const [myProfile, setMyProfile] = useState<ChatProfileDto | null>(() => {
    if (!seed?.myId) return null;
    return new Map(seed.profiles).get(seed.myId) ?? null;
  });
  const [myId, setMyId] = useState<string | null>(seed?.myId ?? null);
  const [bearer, setBearer] = useState<string | null>(null);
  // Latest-state refs so action handlers (archive/leave) can read current lists without
  // depending on them: a state dep would mint new handler identities on every incoming
  // message and defeat the row memoization (P1).
  const convosRef = useRef<ConversationSummaryDto[]>([]);
  convosRef.current = convos;
  const requestsRef = useRef<ConversationSummaryDto[]>([]);
  requestsRef.current = requests;
  const profilesRef = useRef<Map<string, ChatProfileDto>>(new Map());
  profilesRef.current = profiles;
  const myIdRef = useRef<string | null>(null);
  myIdRef.current = myId;
  const [loading, setLoading] = useState(!seed); // spinner only when there is nothing cached to show
  const [refreshing, setRefreshing] = useState(false);
  // A failed load with nothing to show renders an honest error + retry instead of the first-run
  // "No conversations yet" (which, offline, read as "my account was wiped").
  const [loadError, setLoadError] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [storyReloadKey] = useState(0);
  const [savedConvId, setSavedConvId] = useState<string | null>(null);

  // Multi-select mode (toggled by the "Select" chip in the chats head). The
  // web reveals row checkboxes here; on mobile this enters a long-press-style
  // selection. Kept as a placeholder toggle so the chip is live and reachable.
  const [selectMode, setSelectMode] = useState(false);

  // Long-press action sheet state.
  const [menuConvoId, setMenuConvoId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const tok = await getToken();
      setBearer(tok);

      const [me, list, reqs] = await Promise.all([
        api.whoami(tok),
        api.listConversations(tok),
        api.listMessageRequests(tok),
      ]);
      setMyId(me.identityId);
      setLoadError(false);
      setConvos((prev) => preserveRowIdentities(prev, list));
      setRequests((prev) => preserveRowIdentities(prev, reqs));
      // Paint the list NOW; names fall back to the conversation title until profiles resolve below.
      // We no longer block the spinner on profile resolution (the slowest call) like before.
      setLoading(false);
      setRefreshing(false);

      // Load the saved-messages conversation id. Best-effort so a 404 does not break the list.
      api.savedConversationId(tok).then(setSavedConvId).catch(() => {});

      // Collect all member ids across conversations and requests for profile
      // resolution. Include my own id so the Share-a-moment card can show my
      // avatar (the web MomentsComposeCard resolves the caller's profile too).
      const allIds = new Set<string>();
      allIds.add(me.identityId);
      for (const c of [...list, ...reqs]) {
        for (const id of c.memberIds ?? []) {
          if (id !== me.identityId) allIds.add(id);
        }
        // For requests the creator may not appear in memberIds (RLS), so include them.
        if (c.createdByIdentityId && c.createdByIdentityId !== me.identityId) {
          allIds.add(c.createdByIdentityId);
        }
      }

      // Cache the fresh list immediately (with the previously-cached profiles) so a cold open shows
      // it even if profile resolution is slow or fails, then re-cache with full profiles below.
      const cacheSnapshot = (profileEntries: Array<[string, ChatProfileDto]>): void =>
        setCachedChatList({ convos: list, requests: reqs, profiles: profileEntries, myId: me.identityId });
      cacheSnapshot(getCachedChatListSync()?.profiles ?? []);

      // Resolve profiles in the BACKGROUND (do not block first paint).
      if (allIds.size > 0) {
        api
          .resolveChatProfiles(tok, Array.from(allIds))
          .then((resolved) => {
            const map = new Map<string, ChatProfileDto>();
            for (const p of resolved) map.set(p.identityId, p);
            // Keep the previous Map identity when nothing changed (memoized rows compare it).
            setProfiles((prev) => {
              if (prev.size === map.size) {
                let same = true;
                for (const [k, v] of map) {
                  const pv = prev.get(k);
                  if (!pv || JSON.stringify(pv) !== JSON.stringify(v)) { same = false; break; }
                }
                if (same) return prev;
              }
              return map;
            });
            const mine = map.get(me.identityId);
            if (mine) setMyProfile(mine);
            cacheSnapshot([...map]);
          })
          .catch(() => {
            // Non-fatal; names fall back to "Conversation".
          });
      }
    } catch {
      // Keep whatever we had; if that is nothing, show the error state (not first-run copy).
      setLoadError(true);
      setLoading(false);
      setRefreshing(false);
    }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);

  // Cold launch (in-memory cache empty): hydrate the last list from AsyncStorage so the tab shows the
  // previous view in ~a tick instead of the spinner, while load() above fetches fresh in parallel.
  useEffect(() => {
    if (getCachedChatListSync()) return; // already seeded synchronously
    let cancelled = false;
    void getCachedChatListAsync().then((snap) => {
      if (cancelled || !snap) return;
      setConvos(snap.convos);
      setRequests(snap.requests);
      const map = new Map(snap.profiles);
      setProfiles(map);
      setMyId(snap.myId);
      if (snap.myId) {
        const mine = map.get(snap.myId);
        if (mine) setMyProfile(mine);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Filter tabs: All shows everything; Unread filters by unreadCount > 0;
  // Groups identifies group conversations by type === 'group'. The web uses
  // c.type === 'group' as the check (ConversationsPanel line 207).
  // Saved messages is always pinned first in the All tab (mirrors web behavior).
  const shownConvos = useMemo(() => {
    let list = convos;
    if (filter === 'Unread') list = convos.filter((c) => (c.unreadCount ?? 0) > 0);
    if (filter === 'Groups') list = convos.filter((c) => c.type === 'group');

    // Pin saved messages at the top only in the All tab.
    if (filter === 'All') {
      const savedIdx = list.findIndex((c) => isSavedConversation(c, myId, savedConvId));
      if (savedIdx > 0) {
        const reordered = [...list];
        const [savedConvo] = reordered.splice(savedIdx, 1);
        reordered.unshift(savedConvo!);
        return reordered;
      }
    }
    return list;
  }, [convos, filter, myId, savedConvId]);

  // ---------------------------------------------------------------------------
  // Long-press action handlers
  // ---------------------------------------------------------------------------

  const handleArchive = useCallback(async (id: string) => {
    if (!bearer) return;
    // Optimistic removal, written through to the cold-start cache so the row cannot repaint
    // from a stale snapshot on the next launch. State is read via refs so this handler keeps
    // a stable identity (a state dep would defeat the row memoization).
    // Functional update so a realtime patch queued at tap time is never clobbered; the cache
    // write uses the ref snapshot (a just-queued patch self-heals on the next load).
    setConvos((prev) => prev.filter((c) => c.id !== id));
    const me = myIdRef.current;
    if (me) {
      const nextConvos = convosRef.current.filter((c) => c.id !== id);
      setCachedChatList({ convos: nextConvos, requests: requestsRef.current, profiles: Array.from(profilesRef.current.entries()), myId: me });
    }
    try {
      await api.archiveConversation(bearer, id);
    } catch {
      // Refresh to restore on failure.
      void load();
    }
  }, [bearer, load]);

  const handleLeave = useCallback((id: string) => {
    Alert.alert(
      t('Leave conversation'),
      t('You will no longer receive messages from this conversation.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Leave'),
          style: 'destructive',
          onPress: async () => {
            if (!bearer) return;
            // Optimistic removal, written through to the cold-start cache (see handleArchive).
            setConvos((prev) => prev.filter((c) => c.id !== id));
            setRequests((prev) => prev.filter((c) => c.id !== id));
            const me = myIdRef.current;
            if (me) {
              const nextConvos = convosRef.current.filter((c) => c.id !== id);
              const nextRequests = requestsRef.current.filter((c) => c.id !== id);
              setCachedChatList({ convos: nextConvos, requests: nextRequests, profiles: Array.from(profilesRef.current.entries()), myId: me });
            }
            // Evict the thread's on-disk message cache so the deleted chat cannot re-seed later.
            removeCachedMessages(id);
            try {
              // The server's per-user "delete chat". NOT /leave: the creator of any chat is
              // role 'owner' and leave's UPDATE excludes owners (matches 0 rows yet still
              // 204s), which is exactly why deleted chats resurrected on the next refetch.
              // /remove does the same state='left' write for everyone, owners included.
              await api.removeConversation(bearer, id);
            } catch {
              void load();
            }
          },
        },
      ],
    );
  }, [bearer, load]);

  const handleMarkRead = useCallback(async (id: string) => {
    if (!bearer) return;
    // Optimistic: zero the unread badge.
    setConvos((prev) => prev.map((c) => c.id === id ? { ...c, unreadCount: 0 } : c));
    try {
      await api.markConversationRead(bearer, id);
    } catch {
      // Non-fatal.
    }
  }, [bearer]);

  // Open a conversation: optimistically clear its unread badge before navigating
  // (mirrors the optimism in handleMarkRead). Opening the thread marks it read on
  // the server, and the focus-effect below reconciles on return.
  const handleOpen = useCallback((id: string) => {
    setConvos((prev) => prev.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c)));
    // Prefetch the messages the moment the row is tapped, so the fetch overlaps the navigation
    // transition. The conversation screen reuses this in-flight request, so even a first open feels
    // instant instead of waiting on a fresh round-trip after it mounts.
    prefetchMessages(id, async () => api.listMessages(await getToken(), id));
    router.push(`/conversation/${id}` as never);
  }, [router, getToken]);

  // Stable id-parameterized handlers for the memoized rows (inline closures per row would
  // defeat the memo).
  const handleOpenRequest = useCallback((c: ConversationSummaryDto) => {
    router.push(`/conversation/${c.id}?unread=${c.unreadCount ?? 0}` as never);
  }, [router]);
  const handleRowLongPress = useCallback((id: string) => setMenuConvoId(id), []);

  // ---------------------------------------------------------------------------
  // Live sync: a focus re-sync and a realtime subscription
  // ---------------------------------------------------------------------------

  // Hold the latest load() so the focus-effect and the realtime subscription can
  // call it without re-running (and re-subscribing) every time load's identity changes.
  const loadRef = useRef(load);
  loadRef.current = load;

  // Debounced load() for the cases where we cannot patch state in place (a brand-new
  // thread not yet in the list, or an event missing the fields we need to patch).
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debouncedLoad = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => { void loadRef.current(); }, 600);
  }, []);
  useEffect(() => () => { if (refetchTimer.current) clearTimeout(refetchTimer.current); }, []);

  // Re-sync the list when the tab regains focus so returning from a conversation
  // reconciles the badge and ordering. Guard the very first focus (initial mount
  // already runs load() via the useEffect above) so we do not double-fetch.
  const didInitialFocus = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!didInitialFocus.current) {
        didInitialFocus.current = true;
        return;
      }
      void loadRef.current();
    }, []),
  );

  // Foreground recovery (iOS): the OS kills the WebSocket when the app is backgrounded, and
  // useFocusEffect does NOT fire on app background->foreground (the chat-list tab is already
  // focused). So on returning to the foreground we reload the list and force a fresh user-channel
  // resubscribe (bump fgTick, a dep of the subscription effect below). Without this the list shows
  // stale rows and stops updating live until a manual pull-to-refresh.
  const [fgTick, setFgTick] = useState(0);
  useEffect(() => {
    const appSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        void loadRef.current();
        setFgTick((t) => t + 1);
      }
    });
    return () => appSub.remove();
  }, []);

  // Additive subscription to the per-user channel (user:<id>). This is SEPARATE from
  // the banner subscription in (tabs)/_layout.tsx (two subscriptions to one channel is
  // fine). On a 'message.notify' we patch the matching conversation's preview + unread
  // and re-sort so it jumps to the top, live, without a pull-to-refresh.
  useEffect(() => {
    if (!myId) return;
    let cancelled = false;
    let teardown = () => {};

    void (async () => {
      try {
        await getToken(); // auth precheck; if we cannot get a token, do not subscribe.
      } catch {
        return;
      }
      // Cleanup can run while the await is in flight (fgTick bump on foreground); subscribing
      // after that leaks a Centrifugo connection that double-counts every notify (badges +2).
      if (cancelled) return;
      teardown = subscribeToChannel(getToken, `user:${myId}`, {
        onEvent: (data) => {
          const ev = data as {
            type?: string;
            conversationId?: string;
            senderId?: string;
            senderIdentityId?: string;
            preview?: string;
            messageType?: string;
            sentAt?: string;
          };
          // A remote edit/delete of a thread's last message must refresh the row's preview +
          // unread (the server now fans these to user channels too). Debounced full reconcile.
          if ((ev?.type === 'message.edited' || ev?.type === 'message.deleted') && ev.conversationId) {
            debouncedLoad();
            return;
          }
          if (ev?.type !== 'message.notify' || !ev.conversationId) return;
          const convoId = ev.conversationId;

          setConvos((prev) => {
            const idx = prev.findIndex((c) => c.id === convoId);
            // Not in the current list (brand-new thread, or filtered out): fetch it.
            if (idx === -1) {
              debouncedLoad();
              return prev;
            }

            const existing = prev[idx]!;
            const sender = ev.senderIdentityId ?? ev.senderId ?? existing.lastMessage?.senderIdentityId;
            // Keep an existing-but-evolving lastMessage shape; the event only carries a preview.
            const sentAt = ev.sentAt ?? new Date().toISOString();
            const patched: ConversationSummaryDto = {
              ...existing,
              unreadCount: (existing.unreadCount ?? 0) + 1,
              lastMessage: {
                id: existing.lastMessage?.id ?? '',
                body: ev.preview ?? existing.lastMessage?.body,
                senderIdentityId: sender,
                sentAt,
                type: ev.messageType ?? existing.lastMessage?.type ?? 'text',
              },
            };

            // Re-sort by lastMessage.sentAt descending so the patched row jumps to the top.
            const next = [...prev];
            next[idx] = patched;
            next.sort((a, b) => {
              const ta = a.lastMessage?.sentAt ?? '';
              const tb = b.lastMessage?.sentAt ?? '';
              return tb.localeCompare(ta);
            });
            return next;
          });
        },
      });
    })();

    return () => {
      cancelled = true;
      teardown();
    };
  }, [myId, getToken, debouncedLoad, fgTick]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: thm.bg }]}>
        <ActivityIndicator color={thm.primary} size="large" />
      </View>
    );
  }

  // Build the FlatList data array: requests section header + request rows, then
  // filter-tab section header + regular rows. We use a discriminated-union item
  // type so the keyExtractor and renderItem stay type-safe.
  type ListItem =
    | { kind: 'requests_header'; count: number }
    | { kind: 'request'; convo: ConversationSummaryDto }
    | { kind: 'separator' }
    | { kind: 'convo'; convo: ConversationSummaryDto };

  const listData: ListItem[] = [];

  if (requests.length > 0) {
    listData.push({ kind: 'requests_header', count: requests.length });
    for (const r of requests) listData.push({ kind: 'request', convo: r });
    if (shownConvos.length > 0) listData.push({ kind: 'separator' });
  }

  for (const c of shownConvos) listData.push({ kind: 'convo', convo: c });

  const keyExtractor = (item: ListItem, index: number): string => {
    if (item.kind === 'requests_header') return '__req_header__';
    if (item.kind === 'separator') return '__separator__';
    if (item.kind === 'request' || item.kind === 'convo') return item.convo.id;
    return String(index);
  };

  // Rows sit in an 8px-inset scroll area (web `.chatlist` mobile padding); the
  // header sub-sections carry their own 16px gutters, so they break out by -8.
  // Request + convo rows delegate to the memoized ConvoListRow (see it for why).
  const renderItem = ({ item }: { item: ListItem }) => {
    if (item.kind === 'requests_header') {
      return <View style={styles.rowGutter}><RequestsSectionHeader count={item.count} /></View>;
    }
    if (item.kind === 'separator') {
      return <View style={{ height: 8 }} />;
    }
    return (
      <ConvoListRow
        convo={item.convo}
        isRequest={item.kind === 'request'}
        myId={myId}
        profiles={profiles}
        savedConvId={savedConvId}
        thm={thm}
        onOpen={handleOpen}
        onOpenRequest={handleOpenRequest}
        onRowLongPress={handleRowLongPress}
        onMarkRead={handleMarkRead}
        onArchive={handleArchive}
        onLeave={handleLeave}
      />
    );
  };

  // Everything above the chat rows that should scroll with the list: the
  // stories rail, the chats head, and the filters. (The MeHeader stays fixed at
  // the top, like the web `.side-head`.) The Share-a-moment card was removed per
  // Tan; posting a moment now lives on the Moments board's lightning button.
  const ListHeader = (
    <View>
      {myId && bearer ? (
        <StoriesRail
          bearer={bearer}
          myId={myId}
          reloadKey={storyReloadKey}
          onCompose={() => router.push('/story/compose' as never)}
          onViewStories={(groups: AuthorGroup[], startIndex: number, storyProfiles: Map<string, ChatProfileDto>) => {
            router.push({
              pathname: '/story/[authorId]',
              params: {
                authorId: groups[startIndex]?.authorId ?? '',
                groups: encodeURIComponent(JSON.stringify(groups)),
                startIndex: String(startIndex),
                profiles: encodeURIComponent(JSON.stringify(Array.from(storyProfiles.entries()))),
              },
            } as never);
          }}
        />
      ) : null}
      <ChatsHead
        onSelect={() => setSelectMode((v) => !v)}
        onNew={() => router.push('/new-chat' as never)}
      />
      <FilterChips active={filter} onChange={setFilter} />
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: thm.bg }]}>
      {/* Barely-there warm gradient behind everything. The header (surface) and
          rows sit on top; transparent list layers let it show through. */}
      <SoftBackground />

      {/* Fixed wordmark header (.side-head): surface bg, 1px bottom border. */}
      <View style={{ borderBottomWidth: 1, borderBottomColor: thm.border }}>
        <MeHeader
          topInset={insets.top}
          onOpenSearch={() => router.push('/search' as never)}
          onOpenDiscover={() => router.push('/find' as never)}
          onOpenSettings={() => router.push('/settings' as never)}
        />
      </View>

      {/* Main scrolling list: share-a-moment + stories + chats head + filters,
          then the conversation rows. */}
      <FlatList
        data={listData}
        keyExtractor={keyExtractor}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); void load(); }}
            tintColor={thm.primary}
          />
        }
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 16 }}
        ListHeaderComponent={ListHeader}
        renderItem={renderItem}
        ListEmptyComponent={
          requests.length === 0 ? (
            <View style={styles.center}>
              {loadError ? (
                <TouchableOpacity
                  onPress={() => { setLoadError(false); setLoading(true); void load(); }}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.empty, { color: thm.fg3 }]}>
                    {t('Could not load your chats.')}
                  </Text>
                  <Text style={[styles.empty, { color: thm.grape, marginTop: 6 }]}>
                    {t('Tap to retry')}
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={[styles.empty, { color: thm.fg3 }]}>
                  {t('No conversations yet')}
                </Text>
              )}
            </View>
          ) : null
        }
      />

      {/* Right-edge knob: slides to the Moments page (web `.po-handle`). */}
      <MomentsKnob color={thm.grape} onPress={() => router.push('/moments' as never)} />

      {/* Long-press action sheet */}
      <ConvoActionSheet
        visible={menuConvoId !== null}
        onClose={() => setMenuConvoId(null)}
        onArchive={() => { if (menuConvoId) void handleArchive(menuConvoId); }}
        onLeave={() => { if (menuConvoId) handleLeave(menuConvoId); }}
        onMarkRead={() => { if (menuConvoId) void handleMarkRead(menuConvoId); }}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles shared by this file
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
  // Chat rows sit in an 8px-inset scroll area (web `.chatlist` on mobile).
  rowGutter: { paddingHorizontal: 8 },
  empty: { fontSize: 15, fontFamily: fonts.body },
});
