/**
 * Nara bottom sheet for mobile -- mirrors NaraSheet.tsx + ContextPanel.tsx from the web.
 *
 * A Modal slides up from the bottom over the open conversation with the chat dimmed behind
 * it, so it reads as "Nara is reading THIS conversation." Pull the grabber down (or tap the
 * dim) to dismiss. The sheet renders the three Nara modes in a segment row; tapping one calls
 * POST /v1/nara/summarize and shows the result. No confirm steps (Principle 5 -- seamless UX).
 *
 * Web canonical references:
 *   apps/narratalk-web/src/components/NaraSheet.tsx
 *   apps/narratalk-web/src/panels/ContextPanel.tsx
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  PanResponder,
  Platform,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Path, Polyline } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../lib/api';
import { useTheme, type Theme } from '../theme';
import { fonts, radii, shadows } from '../theme';
import { ButterflyMark } from './icons';
import { t } from '../lib/i18n';

// ---------------------------------------------------------------------------
// Types -- mirrors web ContextPanel NaraMode exactly.
// ---------------------------------------------------------------------------

type NaraMode = 'summary' | 'notes' | 'actions';

interface ModeConfig {
  mode: NaraMode;
  label: string;
  hint: string;
  chipBg: string;
  chipFg: string;
  Icon: ({ size, color }: { size: number; color: string }) => React.ReactElement;
}

// ---------------------------------------------------------------------------
// Local Lucide-style icons (react-native-svg). The web uses lucide-react
// (FileText / NotebookPen / ListChecks) inside the action cards and a
// chevron-right / X in the header + result row. icons.tsx is owned by parallel
// work, so these stay local. 24x24 viewBox, stroke-based, round caps/joins.
// ---------------------------------------------------------------------------

function FileTextIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Polyline points="14 2 14 8 20 8" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M16 13H8M16 17H8M10 9H8" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function NotebookPenIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M2 6h2M2 10h2M2 14h2M2 18h2" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      <Path
        d="M18.4 2.6a2 2 0 0 1 3 3L16 11l-4 1 1-4z"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function ListChecksIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M10 6h11M10 12h11M10 18h11" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M3 6l1.5 1.5L7 4.5M3 17l1.5 1.5L7 15.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ChevronRightIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polyline points="9 18 15 12 9 6" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function XIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M18 6 6 18M6 6l12 12" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// Action cards -- mirrors web ACTIONS: full label + hint + tinted icon tile.
const MODES: ModeConfig[] = [
  {
    mode: 'summary',
    label: 'Summarize this chat',
    hint: 'A quick recap of what was said.',
    chipBg: '#f6e7ef', // --grape-soft
    chipFg: '#b5728f',
    Icon: FileTextIcon,
  },
  {
    mode: 'notes',
    label: 'Turn into notes',
    hint: 'Clean, keepable notes with any to-dos.',
    chipBg: '#fce7ec', // --sun-soft
    chipFg: '#b07a5a',
    Icon: NotebookPenIcon,
  },
  {
    mode: 'actions',
    label: 'Pull out to-dos',
    hint: 'Just the action items, as a checklist.',
    chipBg: '#e7f3ed', // --mint-soft
    chipFg: '#5e9a7e',
    Icon: ListChecksIcon,
  },
];

// ---------------------------------------------------------------------------
// NaraSheet
// ---------------------------------------------------------------------------

export interface NaraSheetProps {
  bearer: string;
  conversationId: string;
  onClose: () => void;
}

export function NaraSheet({ bearer, conversationId, onClose }: NaraSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(theme);

  const [busy, setBusy] = useState<NaraMode | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Drag-to-dismiss state (mirrors web NaraSheet touch logic)
  const dragY = useSharedValue(0);
  const startYRef = useRef<number | null>(null);

  const dismiss = useCallback(() => {
    dragY.value = withTiming(0, { duration: 100 });
    onClose();
  }, [onClose, dragY]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 4 && g.dy > 0,
      onPanResponderGrant: (e) => {
        startYRef.current = e.nativeEvent.pageY;
      },
      onPanResponderMove: (_, g) => {
        const dy = Math.max(0, g.dy);
        dragY.value = dy;
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > 90) {
          runOnJS(dismiss)();
        } else {
          dragY.value = withSpring(0, { damping: 24, stiffness: 320 });
        }
      },
      onPanResponderTerminate: (_, g) => {
        if (g.dy > 90) {
          runOnJS(dismiss)();
        } else {
          dragY.value = withSpring(0, { damping: 24, stiffness: 320 });
        }
      },
    }),
  ).current;

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  const run = useCallback(
    async (mode: NaraMode) => {
      if (busy) return;
      setBusy(mode);
      setError(null);
      setResult(null);
      setCopied(false);
      try {
        const r = await api.naraSummarize(bearer, conversationId, mode);
        setResult(r.result);
      } catch (err) {
        const m = err instanceof Error ? err.message : '';
        setError(
          /503|ai_unavailable/.test(m)
            ? t('Nara is not switched on yet.')
            : t('Nara could not help right now.'),
        );
      } finally {
        setBusy(null);
      }
    },
    [bearer, conversationId, busy],
  );

  const clearResult = () => {
    setResult(null);
    setError(null);
  };

  return (
    <Modal
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent={Platform.OS === 'android'}
    >
      {/* Dimmed backdrop -- tap to close */}
      <TouchableWithoutFeedback onPress={onClose} accessible={false}>
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>

      {/* Sheet */}
      <Animated.View
        style={[
          styles.sheet,
          { paddingBottom: Math.max(insets.bottom, 16) },
          sheetStyle,
        ]}
      >
        {/* Grabber -- drag down to dismiss */}
        <View style={styles.grabberWrap} {...panResponder.panHandlers}>
          <View style={[styles.grabber, { backgroundColor: theme.borderStrong }]} />
        </View>

        {/* Header -- mirrors web ContextPanel .nara-top row */}
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <View style={styles.headerAvatar}>
            <ButterflyMark size={42} />
          </View>
          <View style={styles.headerText}>
            <Text style={[styles.headerTitle, { color: theme.ink }]}>Nara</Text>
            <Text style={[styles.headerSubtitle, { color: theme.fg3 }]}>
              {t('Your chat assistant')}
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.headerClose, { backgroundColor: theme.surfaceSunken }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel={t('Hide Nara')}
            activeOpacity={0.7}
          >
            <ChevronRightIcon size={18} color={theme.fg2} />
          </TouchableOpacity>
        </View>

        {/* Body: action cards + result / loading / intro -- mirrors web .nara-body */}
        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Action cards -- mirrors web ACTIONS map and .acard buttons */}
          {MODES.map((m) => (
            <TouchableOpacity
              key={m.mode}
              style={[
                styles.acard,
                { backgroundColor: theme.surface, borderColor: theme.border },
                busy !== null && styles.acardDisabled,
              ]}
              onPress={() => void run(m.mode)}
              disabled={busy !== null}
              activeOpacity={0.8}
              accessibilityLabel={t(m.label)}
            >
              <View style={[styles.acardIcon, { backgroundColor: m.chipBg }]}>
                <m.Icon size={21} color={m.chipFg} />
              </View>
              <View style={styles.acardText}>
                <Text style={[styles.acardTitle, { color: theme.ink }]}>{t(m.label)}</Text>
                <Text style={[styles.acardSub, { color: theme.fg2 }]}>{t(m.hint)}</Text>
              </View>
              {busy === m.mode ? (
                <ActivityIndicator size="small" color={theme.grape} style={styles.acardSpinner} />
              ) : null}
            </TouchableOpacity>
          ))}

          {error ? (
            <View style={[styles.errorBox, { backgroundColor: theme.coralSoft }]}>
              <Text style={[styles.errorText, { color: '#a3372b' }]}>
                {error}
              </Text>
            </View>
          ) : busy ? (
            <Text style={[styles.intro, { color: theme.fg3 }]}>
              {t('Nara is reading the chat...')}
            </Text>
          ) : result ? (
            <View style={[styles.resultBox, { backgroundColor: theme.grapeSoft }]}>
              {/* Result header row -- mirrors web .nara-result .rh */}
              <View style={styles.resultHeader}>
                <ButterflyMark size={18} />
                <Text style={[styles.resultLabel, { color: theme.grape }]}>
                  {'Nara'}
                </Text>
                <TouchableOpacity
                  onPress={() => setCopied(true)}
                  style={styles.resultAction}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                >
                  <Text style={[styles.resultActionText, { color: theme.fg3 }]}>
                    {copied ? t('copied') : t('copy')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={clearResult}
                  style={styles.resultClose}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                  accessibilityLabel={t('Close result')}
                >
                  <XIcon size={15} color={theme.fg3} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.resultText, { color: theme.fg1 }]}>
                {result}
              </Text>
            </View>
          ) : (
            <Text style={[styles.intro, { color: theme.fg3 }]}>
              {t(
                'Pick an action and Nara reads this chat to help. It never posts anything; the result is just for you.',
              )}
            </Text>
          )}
        </ScrollView>

        {/* Footer -- mirrors web nara-foot */}
        <Text style={[styles.footer, { color: theme.fg3, borderTopColor: theme.border }]}>
          {t('Nara reads only the open conversation, and only when you ask.')}
        </Text>
      </Animated.View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// NaraFab -- floating butterfly button that opens the sheet.
// 52px circle. Tap opens Nara; drag relocates it anywhere on screen. The position
// is clamped to the safe area and persisted, so the butterfly stays where the user
// puts it across screens and sessions.
// ---------------------------------------------------------------------------

export interface NaraFabProps {
  onOpen: () => void;
}

const FAB_SIZE = 52;
const FAB_MARGIN = 16;
// Idle see-through: after this long with no touch, the FAB fades to IDLE_OPACITY so the chat behind
// it stays readable; touching it (to drag or open Nara) snaps it back to full opacity.
const IDLE_DELAY_MS = 2500;
const IDLE_OPACITY = 0.4;
// Bumped to v2 when the default moved to the top-right of the chat box, so any saved
// bottom-right position from an earlier build is discarded and the new default applies.
const FAB_POS_KEY = 'naraFabPos2';

export function NaraFab({ onOpen }: NaraFabProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();

  // Default resting spot: TOP-right of the chat area, just below the conversation header
  // (status bar + ~64px header content). Draggable from there; the clamp keeps it from
  // hiding behind the header.
  const headerBottom = insets.top + 64;
  const defaultX = screenW - FAB_SIZE - FAB_MARGIN;
  const defaultY = headerBottom + FAB_MARGIN;

  const posX = useSharedValue(defaultX);
  const posY = useSharedValue(defaultY);
  const startRef = useRef({ x: defaultX, y: defaultY });

  // Idle see-through. opacity is full while touched/just-used and fades after IDLE_DELAY_MS.
  const opacity = useSharedValue(1);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleFade = useCallback(() => {
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = setTimeout(() => {
      opacity.value = withTiming(IDLE_OPACITY, { duration: 450 });
    }, IDLE_DELAY_MS);
  }, [opacity]);
  const wake = useCallback(() => {
    if (fadeTimerRef.current) {
      clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    opacity.value = withTiming(1, { duration: 160 });
  }, [opacity]);

  // Keep callbacks fresh for the PanResponder closure (created once).
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const clampRef = useRef({
    x: (x: number) => Math.min(Math.max(x, FAB_MARGIN), screenW - FAB_SIZE - FAB_MARGIN),
    y: (y: number) =>
      Math.min(Math.max(y, headerBottom), screenH - FAB_SIZE - insets.bottom - FAB_MARGIN),
  });
  clampRef.current = {
    x: (x: number) => Math.min(Math.max(x, FAB_MARGIN), screenW - FAB_SIZE - FAB_MARGIN),
    y: (y: number) =>
      Math.min(Math.max(y, headerBottom), screenH - FAB_SIZE - insets.bottom - FAB_MARGIN),
  };

  // Restore a saved position once.
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(FAB_POS_KEY)
      .then((raw) => {
        if (cancelled || !raw) return;
        const p = JSON.parse(raw) as { x: number; y: number };
        const x = clampRef.current.x(p.x);
        const y = clampRef.current.y(p.y);
        posX.value = x;
        posY.value = y;
        startRef.current = { x, y };
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [posX, posY]);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
      onPanResponderGrant: () => {
        wake(); // touch makes it fully opaque again
        startRef.current = { x: posX.value, y: posY.value };
      },
      onPanResponderMove: (_e, g) => {
        posX.value = startRef.current.x + g.dx;
        posY.value = startRef.current.y + g.dy;
      },
      onPanResponderRelease: (_e, g) => {
        const moved = Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4;
        if (!moved) {
          onOpenRef.current();
        } else {
          const x = clampRef.current.x(startRef.current.x + g.dx);
          const y = clampRef.current.y(startRef.current.y + g.dy);
          posX.value = withSpring(x, { damping: 18, stiffness: 240 });
          posY.value = withSpring(y, { damping: 18, stiffness: 240 });
          startRef.current = { x, y };
          void AsyncStorage.setItem(FAB_POS_KEY, JSON.stringify({ x, y })).catch(() => {});
        }
        scheduleFade(); // fully visible now; fade back to see-through after a pause
      },
      onPanResponderTerminate: () => {
        scheduleFade(); // a cancelled gesture still re-arms the idle fade
      },
    }),
  ).current;

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: posX.value }, { translateY: posY.value }],
  }));

  // Fade to see-through after the initial idle period; clear the timer on unmount.
  useEffect(() => {
    scheduleFade();
    return () => {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, [scheduleFade]);

  return (
    <Animated.View
      {...pan.panHandlers}
      style={[
        fabStyles.fab,
        { backgroundColor: theme.surface, borderColor: theme.border },
        animStyle,
      ]}
      accessibilityLabel={t('Open Nara')}
      accessibilityRole="button"
    >
      <ButterflyMark size={30} />
    </Animated.View>
  );
}

const fabStyles = StyleSheet.create({
  fab: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 52,
    height: 52,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    // --nara-fab: 0 8px 22px rgba(74,58,85,.22) + 1px border ring.
    shadowColor: '#4A3A55',
    shadowOpacity: 0.22,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    zIndex: 50,
  },
});

// ---------------------------------------------------------------------------
// Styles factory
// ---------------------------------------------------------------------------

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    backdrop: {
      ...StyleSheet.absoluteFill,
      backgroundColor: 'rgba(0,0,0,0.38)',
    },
    sheet: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      height: '74%',
      backgroundColor: theme.surface,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: -4 },
      elevation: 20,
    },
    grabberWrap: {
      paddingTop: 10,
      paddingBottom: 4,
      alignItems: 'center',
    },
    grabber: {
      width: 40,
      height: 5,
      borderRadius: 3,
    },

    // .nara-top: avatar + name + role, divider underneath.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 16,
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    headerAvatar: { width: 42, height: 42 },
    headerText: { flex: 1 },
    headerTitle: {
      fontFamily: fonts.displaySemiBold, // Fredoka 600, matches web .nm
      fontSize: 18,
    },
    headerSubtitle: { fontFamily: fonts.body, fontSize: 12, marginTop: 2 },
    // .iconbtn -- soft round square close affordance.
    headerClose: {
      width: 34,
      height: 34,
      borderRadius: radii.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // .nara-body: padding 16, vertical stack, gap 10.
    body: { flex: 1, paddingHorizontal: 16 },
    bodyContent: { paddingTop: 16, paddingBottom: 12 },

    // .acard: full-width row, icon tile + title + sub.
    acard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 13,
      borderRadius: radii.lg, // --r-lg 22
      borderWidth: 1,
      padding: 14,
      marginBottom: 10,
      ...shadows.xs, // ~ 0 2px 6px rgba(74,58,85,.06)
    },
    acardDisabled: { opacity: 0.5 },
    acardIcon: {
      width: 42,
      height: 42,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
    },
    acardText: { flex: 1, minWidth: 0 },
    acardTitle: { fontFamily: fonts.bodyExtraBold, fontSize: 14 }, // 800
    acardSub: { fontFamily: fonts.body, fontSize: 12, marginTop: 2, lineHeight: 16 },
    acardSpinner: { marginLeft: 'auto' },

    // .nara-intro
    intro: {
      fontFamily: fonts.body,
      fontSize: 12,
      lineHeight: 18,
      textAlign: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
    },

    // error pill (--coral-soft bg)
    errorBox: {
      borderRadius: radii.lg,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginTop: 4,
    },
    errorText: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17 },

    // .nara-result: grape-soft surface, radius lg, padding 16.
    resultBox: {
      borderRadius: radii.lg,
      padding: 16,
      marginTop: 4,
    },
    resultHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
    },
    resultLabel: { fontFamily: fonts.bodyExtraBold, fontSize: 13, flex: 1 }, // grape 800
    resultAction: { paddingRight: 4 },
    resultActionText: { fontFamily: fonts.body, fontSize: 11 },
    resultClose: { padding: 2 },
    resultText: {
      fontFamily: fonts.body,
      fontSize: 13,
      lineHeight: 20, // ~1.55
    },

    // .nara-foot
    footer: {
      fontFamily: fonts.body,
      fontSize: 11,
      lineHeight: 16,
      textAlign: 'center',
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
  });
}
