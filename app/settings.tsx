/**
 * Settings screen for NarraTalk mobile. This is the "You" hub, reached from the
 * Chats header. Reskinned to the iOS handoff design system (Fredoka + Manrope,
 * blush palette, squircle avatar, rounded surface cards, indigo-tinted shadows).
 *
 * Sections (matching web SettingsModal.tsx):
 *   - Profile header card: avatar + name + handle -> opens profile-edit.
 *   - Translation and language: auto-translate toggle + target language picker.
 *   - Notifications: mode picker (off / preview / nopreview) + quiet hours.
 *   - Privacy: translation_caching / network_insight / voice_learning consent toggles.
 *   - Hide original: local preference persisted in AsyncStorage.
 *   - Blocked accounts: list + one-tap unblock.
 *   - Theme: four swatches.
 *   - App language: locale chips.
 *   - Signed in as: NarraNetwork ID email + NarraID.
 *   - Sign out + Delete account (destructive zone, coral).
 *
 * House style: no em dashes, plain language. Behavior is unchanged from the
 * prior version; this pass restyles only.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNarraAuth } from '../src/lib/auth-context';
import Svg, { Path, Polyline } from 'react-native-svg';

import { useTheme, useSetTheme, fonts, shadows, type ThemeName } from '../src/theme/index';
import { LOCALES, setLocale, useLocale, t } from '../src/lib/i18n';
import { LANGUAGE_GROUPS, PREFERRED_TONES, DEFAULT_PREFERRED_TONE } from '@narratalk/domain';
import { useApiToken } from '../src/lib/auth';
import { clearNarraToken } from '../src/lib/session';
import {
  api,
  clearApiCaches,
  type ProfileDto,
  type ChatPreferencesDto,
  type ConsentDto,
  type BlockedIdentityDto,
  type ProfileVisibilityLevel,
} from '../src/lib/api';
import { countCachedConversations, clearAllMessageCaches } from '../src/lib/message-cache';
import { packStats, clearPacks } from '../src/lib/translation-packs';
import { searchStats, clearSearchStore } from '../src/lib/search-store';

// Per-field profile visibility (Facebook-grade privacy; NarraGraph enforces it).
// Identity fields (name, handle) are not listed: they stay public by design.
const VIS_FIELDS: { key: string; label: string }[] = [
  { key: 'avatarUrl', label: 'Profile photo' },
  { key: 'bio', label: 'Bio' },
  { key: 'location', label: 'Location' },
  { key: 'phone', label: 'Phone number' },
  { key: 'birthDate', label: 'Birthday' },
  { key: 'gender', label: 'Gender' },
  { key: 'languages', label: 'Languages' },
  { key: 'culturalBackground', label: 'Cultural background' },
  { key: 'weddingDate', label: 'Wedding date' },
];
const STORY_AUDIENCES: { value: 'everyone' | 'close_friends' | 'family' | 'work_contacts'; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'close_friends', label: 'Close friends' },
  { value: 'family', label: 'Family' },
  { value: 'work_contacts', label: 'Work contacts' },
];
const VIS_LEVELS: { value: ProfileVisibilityLevel; label: string }[] = [
  { value: 'public', label: 'Everyone' },
  { value: 'connections', label: 'Connections' },
  { value: 'private', label: 'Only me' },
];

import { setHideOriginal, loadHideOriginal, loadOutboundPreview, setOutboundPreview } from '../src/lib/prefs';
import { diagnosePush } from '../src/lib/push';
import { Avatar } from '../src/components/Avatar';
import AsyncStorage from '@react-native-async-storage/async-storage';

// ---- notify mode (local AsyncStorage, mirrors web sound.ts / notify.ts) ----

type NotifyMode = 'off' | 'preview' | 'nopreview';
const NOTIFY_KEY = 'narratalk:notifyMode';

async function getNotifyMode(): Promise<NotifyMode> {
  try {
    const v = await AsyncStorage.getItem(NOTIFY_KEY);
    if (v === 'off' || v === 'preview' || v === 'nopreview') return v;
  } catch { /* ignore */ }
  return 'preview';
}

async function saveNotifyMode(m: NotifyMode): Promise<void> {
  try { await AsyncStorage.setItem(NOTIFY_KEY, m); } catch { /* ignore */ }
}

// ---- tiny icons (local to this screen; shared icons.tsx is owned by another agent) ----

function ChevronLeft({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="15 18 9 12 15 6" />
    </Svg>
  );
}

function ChevronRight({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="9 18 15 12 9 6" />
    </Svg>
  );
}

function LogOut({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <Polyline points="16 17 21 12 16 7" />
      <Path d="M21 12H9" />
    </Svg>
  );
}

function Trash2({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="3 6 5 6 21 6" />
      <Path d="M19 6l-1 14H6L5 6" />
      <Path d="M10 11v6M14 11v6" />
      <Path d="M9 6V4h6v2" />
    </Svg>
  );
}

function Check({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="20 6 9 17 4 12" />
    </Svg>
  );
}

// ---- language picker ----

function LanguagePicker({
  value,
  onSelect,
  onClose,
}: {
  value: string;
  onSelect: (code: string) => void;
  onClose: () => void;
}) {
  const th = useTheme();
  const flat = LANGUAGE_GROUPS.flatMap((g) =>
    [{ type: 'header' as const, label: g.group }, ...g.options.map((o) => ({ type: 'option' as const, code: o.code, label: o.label }))],
  );
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 100, backgroundColor: 'rgba(20,16,28,0.45)', justifyContent: 'flex-end' }]}>
      <View style={[sheetStyles.sheet, { backgroundColor: th.surface }]}>
        <View style={[sheetStyles.grabber, { backgroundColor: th.borderStrong }]} />
        <View style={[sheetStyles.head, { borderBottomColor: th.border }]}>
          <Text style={[sheetStyles.headTitle, { color: th.ink }]}>{t('Choose a language')}</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={[sheetStyles.headDone, { color: th.grape }]}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
          {flat.map((item, i) => {
            if (item.type === 'header') {
              return (
                <View key={`h-${i}`} style={{ paddingHorizontal: 22, paddingTop: 16, paddingBottom: 4 }}>
                  <Text style={[sheetStyles.groupLabel, { color: th.fg3 }]}>{item.label}</Text>
                </View>
              );
            }
            const active = item.code === value;
            return (
              <TouchableOpacity
                key={item.code}
                onPress={() => { onSelect(item.code); onClose(); }}
                style={[sheetStyles.option, active && { backgroundColor: th.grapeSoft }]}
                activeOpacity={0.65}
              >
                <Text style={[sheetStyles.optionText, { color: th.ink, fontFamily: active ? fonts.bodySemiBold : fonts.body }]}>{item.label}</Text>
                {active && <Check color={th.grape} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

// ---- hour picker (for quiet hours) ----

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, '0')}:00` }));

function HourPicker({
  value,
  onSelect,
  onClose,
}: {
  value: number | null;
  onSelect: (v: number | null) => void;
  onClose: () => void;
}) {
  const th = useTheme();
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 100, backgroundColor: 'rgba(20,16,28,0.45)', justifyContent: 'flex-end' }]}>
      <View style={[sheetStyles.sheet, { backgroundColor: th.surface, maxHeight: '65%' }]}>
        <View style={[sheetStyles.grabber, { backgroundColor: th.borderStrong }]} />
        <View style={[sheetStyles.head, { borderBottomColor: th.border }]}>
          <Text style={[sheetStyles.headTitle, { color: th.ink }]}>{t('Select hour')}</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={[sheetStyles.headDone, { color: th.grape }]}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 32 }}>
          <TouchableOpacity
            onPress={() => { onSelect(null); onClose(); }}
            style={[sheetStyles.option, value === null && { backgroundColor: th.grapeSoft }]}
            activeOpacity={0.65}
          >
            <Text style={[sheetStyles.optionText, { color: th.ink, fontFamily: value === null ? fonts.bodySemiBold : fonts.body }]}>{t('Off')}</Text>
            {value === null && <Check color={th.grape} />}
          </TouchableOpacity>
          {HOURS.map((h) => {
            const active = h.value === value;
            return (
              <TouchableOpacity
                key={h.value}
                onPress={() => { onSelect(h.value); onClose(); }}
                style={[sheetStyles.option, active && { backgroundColor: th.grapeSoft }]}
                activeOpacity={0.65}
              >
                <Text style={[sheetStyles.optionText, { color: th.ink, fontFamily: active ? fonts.bodySemiBold : fonts.body }]}>{h.label}</Text>
                {active && <Check color={th.grape} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

const sheetStyles = StyleSheet.create({
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '75%', paddingTop: 8 },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, marginTop: 4, marginBottom: 6 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 8, paddingBottom: 12, borderBottomWidth: 1 },
  headTitle: { fontSize: 17, fontFamily: fonts.displaySemiBold },
  headDone: { fontSize: 15, fontFamily: fonts.bodySemiBold },
  groupLabel: { fontSize: 11, fontFamily: fonts.bodyBold, textTransform: 'uppercase', letterSpacing: 0.7 },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 13 },
  optionText: { fontSize: 15 },
});

// ---- section header ----

function SectionHeader({ children }: { children: string }) {
  const th = useTheme();
  return (
    <Text style={[styles.sectionHeader, { color: th.grape }]}>{children}</Text>
  );
}

// ---- toggle row ----

function ToggleRow({
  label,
  hint,
  checked,
  busy,
  onChange,
  last,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  busy?: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
}) {
  const th = useTheme();
  return (
    <View style={[styles.toggleRow, last && { paddingBottom: 4 }]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowLabel, { color: th.ink }]}>{t(label)}</Text>
        {hint ? <Text style={[styles.rowHint, { color: th.fg3 }]}>{t(hint)}</Text> : null}
      </View>
      <Pressable
        role="switch"
        aria-checked={checked}
        disabled={busy}
        onPress={() => onChange(!checked)}
        style={{ width: 44, height: 24, borderRadius: 12, justifyContent: 'center', paddingHorizontal: 2, backgroundColor: checked ? th.mint : th.borderStrong, opacity: busy ? 0.6 : 1 }}
      >
        <View style={[styles.knob, { transform: [{ translateX: checked ? 20 : 0 }] }]} />
      </Pressable>
    </View>
  );
}

// ---- consent copy ----

const CONSENTS: Array<{ type: string; title: string; blurb: string }> = [
  {
    type: 'translation_caching',
    title: 'Improve translation for everyone',
    blurb: 'Contribute anonymized phrases (never names or private detail) to the shared cache so common phrases translate instantly.',
  },
  {
    type: 'network_insight',
    title: 'Help me find the right people',
    blurb: 'Let NarraTalk suggest people and vendors that fit what you are planning. Optional, and never sold or used for ads.',
  },
  {
    type: 'voice_learning',
    title: 'Learn my voice for voice messages',
    blurb: 'Let your own voice messages improve your personal voice model. Stays yours, never shared.',
  },
];

// ---- theme metadata ----

const THEMES: Array<{ id: ThemeName; label: string; swatch: string; accent: string }> = [
  { id: 'blush', label: 'Blush', swatch: '#EFA9B8', accent: '#C98BB0' },
  { id: 'business', label: 'Business', swatch: '#A9CAEF', accent: '#6E92CC' },
  { id: 'elegant', label: 'Elegant', swatch: '#4F8385', accent: '#3C6668' },
  { id: 'comic', label: 'Comic', swatch: '#FF3D7F', accent: '#15110F' },
];

// ---- main screen ----

export default function SettingsScreen() {
  const router = useRouter();
  const th = useTheme();
  const setTheme = useSetTheme();
  const locale = useLocale();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const { signOut, user } = useNarraAuth();

  // Push notification self-test: forces a fresh registration on tap (no cold-launch needed) and
  // reports exactly which step works or fails, then asks the server to push a test banner to this
  // device. The one place to find out whether notifications are wired end to end.
  const [testingPush, setTestingPush] = useState(false);
  const handleTestNotifications = useCallback(async () => {
    setTestingPush(true);
    try {
      const diag = await diagnosePush(getToken);
      const lines = [
        `Permission: ${diag.permission}`,
        `Device token: ${diag.tokenPreview ?? 'NONE'}`,
        `Registered with server: ${diag.registered ? 'yes' : 'no'}`,
      ];
      if (diag.error) lines.push(`Note: ${diag.error}`);
      if (diag.registered) {
        try {
          const bearer = await getToken();
          const res = await api.testPush(bearer);
          lines.push(
            '',
            `Devices on server: ${res.devices} (iOS ${res.byPlatform.ios})`,
            `APNs configured: ${res.configured.apns ? 'yes' : 'no'}`,
            `Test push sent: ${res.sent}, failed: ${res.failed}`,
          );
          if (res.sent > 0) lines.push('', 'A test banner should appear now.');
        } catch (e) {
          lines.push('', `Test push call failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      Alert.alert(t('Test notifications'), lines.join('\n'));
    } finally {
      setTestingPush(false);
    }
  }, [getToken]);

  // Identity / profile
  const [profile, setProfile] = useState<ProfileDto | null>(null);
  const [visSaving, setVisSaving] = useState<string | null>(null);
  // Storage & data (settings slice 4).
  const [storage, setStorage] = useState<{ phrases: number; corpus: number; convos: number }>({ phrases: 0, corpus: 0, convos: 0 });
  const [storageBusy, setStorageBusy] = useState<string | null>(null);
  const loadStorage = useCallback(async () => {
    const [p, n, c] = await Promise.all([packStats(), searchStats(), countCachedConversations()]);
    setStorage({ phrases: p.phrases, corpus: n, convos: c });
  }, []);
  useEffect(() => { void loadStorage(); }, [loadStorage]);
  const clearStorage = useCallback(async (which: 'packs' | 'search' | 'chats') => {
    setStorageBusy(which);
    try {
      if (which === 'packs') await clearPacks();
      else if (which === 'search') await clearSearchStore();
      else await clearAllMessageCaches();
      await loadStorage();
    } finally {
      setStorageBusy(null);
    }
  }, [loadStorage]);

  const setFieldVisibility = async (fieldKey: string, level: ProfileVisibilityLevel): Promise<void> => {
    setVisSaving(fieldKey);
    try {
      const tok = await getToken();
      const patch =
        fieldKey === 'languages'
          ? { languagesNative: level, languagesFluent: level, languagesConvo: level }
          : { [fieldKey]: level };
      const updated = await api.updateProfileVisibility(tok, patch);
      setProfile(updated);
    } catch {
      // Keep the previous value; the row re-renders from profile state (no dead toggles).
    } finally {
      setVisSaving(null);
    }
  };

  const [identityId, setIdentityId] = useState('');
  const [profileLoading, setProfileLoading] = useState(true);

  // Preferences
  const [prefs, setPrefs] = useState<ChatPreferencesDto | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);

  // Consents
  const [consents, setConsents] = useState<ConsentDto[]>([]);
  const [consentSaving, setConsentSaving] = useState<string | null>(null);

  // Blocks
  const [blocks, setBlocks] = useState<BlockedIdentityDto[]>([]);
  const [blockSaving, setBlockSaving] = useState<string | null>(null);

  // Notification mode (local)
  const [notifyMode, setNotifyModeState] = useState<NotifyMode>('preview');

  // Hide original (local)
  const [hideOrig, setHideOrig] = useState(false);

  // Quiet hours pickers
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showEndPicker, setShowEndPicker] = useState(false);

  // Translation language picker
  const [showTranslatePicker, setShowTranslatePicker] = useState(false);

  // Error
  const [error, setError] = useState<string | null>(null);

  // "See what the other person sees" outbound preview (local, default on). Loaded in load().
  const [outboundOn, setOutboundOn] = useState(true);
  // NarraDeepMind controls (local-only for now; feed NarraDeepMind once it ships,
  // docs/NarraDeepMind_Plan_v1.txt). Global defaults; per-conversation overrides live in each chat (R8).
  const [preferredTone, setPreferredToneState] = useState<string>(DEFAULT_PREFERRED_TONE);
  const [communicationCoach, setCommunicationCoachState] = useState(false);
  const [relationshipSuggestions, setRelationshipSuggestionsState] = useState(true);
  useEffect(() => {
    void (async () => {
      try {
        const [tone, coach, rel] = await Promise.all([
          AsyncStorage.getItem('narratalk:preferredTone'),
          AsyncStorage.getItem('narratalk:coach'),
          AsyncStorage.getItem('narratalk:relationshipSuggestions'),
        ]);
        setPreferredToneState(tone || DEFAULT_PREFERRED_TONE);
        setCommunicationCoachState(coach === '1');
        setRelationshipSuggestionsState(rel !== '0');
      } catch { /* ignore */ }
    })();
  }, []);
  const setPreferredTonePref = async (key: string): Promise<void> => {
    setPreferredToneState(key);
    try { await AsyncStorage.setItem('narratalk:preferredTone', key); } catch { /* ignore */ }
  };

  // Sign-out
  const [signingOut, setSigningOut] = useState(false);

  const load = useCallback(async () => {
    try {
      const tok = await getToken();
      const [me, p, pref, c, b, nm, ho, op] = await Promise.all([
        api.whoami(tok),
        api.getMyProfile(tok).catch(() => null),
        api.getPreferences(tok).catch(() => null),
        api.listConsents(tok).catch(() => [] as ConsentDto[]),
        api.listBlocks(tok).catch(() => [] as BlockedIdentityDto[]),
        getNotifyMode(),
        loadHideOriginal(),
        loadOutboundPreview(),
      ]);
      setOutboundOn(op);
      setIdentityId(me.identityId);
      if (p) setProfile(p);
      if (pref) setPrefs(pref);
      setConsents(c);
      setBlocks(b);
      // Server preference wins over local cache when present and differs (e.g. changed on another device).
      if (pref?.notificationStyle) {
        const serverMode: NotifyMode = pref.notificationStyle === 'no_preview' ? 'nopreview' : (pref.notificationStyle as NotifyMode);
        setNotifyModeState(serverMode);
        await saveNotifyMode(serverMode);
      } else {
        setNotifyModeState(nm);
      }
      setHideOrig(ho);
    } catch {
      // Non-fatal.
    } finally {
      setProfileLoading(false);
      setPrefsLoading(false);
    }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);

  const patchPrefs = async (patch: Partial<ChatPreferencesDto>) => {
    try {
      const tok = await getToken();
      const updated = await api.setPreferences(tok, patch);
      setPrefs(updated);
    } catch {
      // Keep optimistic; non-fatal.
    }
  };

  const toggleConsent = async (type: string, next: boolean) => {
    setConsentSaving(type);
    setError(null);
    // Optimistic flip.
    setConsents((prev) => {
      const others = prev.filter((c) => c.consentType !== type);
      return [...others, { consentType: type, status: next ? 'granted' : 'revoked' }];
    });
    try {
      const tok = await getToken();
      const row = await api.setConsent(tok, type, next ? 'granted' : 'revoked');
      setConsents((prev) => [...prev.filter((c) => c.consentType !== type), row]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'consent_failed');
      // Roll back.
      try {
        const tok = await getToken();
        setConsents(await api.listConsents(tok));
      } catch { /* leave optimistic */ }
    } finally {
      setConsentSaving(null);
    }
  };

  const unblock = async (blockedId: string) => {
    setBlockSaving(blockedId);
    try {
      const tok = await getToken();
      await api.unblockIdentity(tok, blockedId);
      setBlocks((prev) => prev.filter((b) => b.blockedIdentityId !== blockedId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'unblock_failed');
    } finally {
      setBlockSaving(null);
    }
  };

  const pickNotify = async (m: NotifyMode) => {
    setNotifyModeState(m);
    await saveNotifyMode(m);
    // Mirror the choice to the server so the push fanout can honor it across devices.
    // NotifyMode 'nopreview' maps to server's 'no_preview'; others are identical.
    const serverStyle = m === 'nopreview' ? 'no_preview' : m;
    try {
      const tok = await getToken();
      const updated = await api.setPreferences(tok, { notificationStyle: serverStyle as import('../src/lib/api').NotificationStyleDto });
      setPrefs((prev) => (prev ? { ...prev, notificationStyle: updated.notificationStyle } : updated));
    } catch {
      // Non-fatal: local preference already saved above.
    }
  };

  const handleSignOut = () => {
    Alert.alert(
      t('Sign out'),
      t('Are you sure you want to sign out?'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Sign out'),
          style: 'destructive',
          onPress: async () => {
            setSigningOut(true);
            try {
              await signOut();
              clearNarraToken();
              clearApiCaches();
              router.replace('/');
            } catch {
              setSigningOut(false);
            }
          },
        },
      ],
      { cancelable: true },
    );
  };

  const grantedSet = new Set(consents.filter((c) => c.status === 'granted').map((c) => c.consentType));

  const tlLang = prefs?.preferredLanguage;
  const tlLabel = tlLang
    ? LANGUAGE_GROUPS.flatMap((g) => g.options).find((o) => o.code === tlLang)?.label ?? tlLang
    : t('Use my account language');

  const quietStartLabel = prefs?.quietHoursStart != null ? `${String(prefs.quietHoursStart).padStart(2, '0')}:00` : t('Off');
  const quietEndLabel = prefs?.quietHoursEnd != null ? `${String(prefs.quietHoursEnd).padStart(2, '0')}:00` : t('Off');

  const accountEmail = user?.email ?? '';

  const displayName = (profile?.displayName ?? '').trim();
  const initial = displayName.slice(0, 1).toUpperCase() || '?';

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: th.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header: surface bg, 1px bottom border, safe-area top. */}
      <View style={[styles.header, { backgroundColor: th.surface, borderBottomColor: th.border, paddingTop: insets.top + 14 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.backBtn} accessibilityLabel={t('Back')}>
          <ChevronLeft color={th.ink} size={22} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('You')}</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >

        {/* Profile header card. Web: rounded-bubble bordered white card, Avatar md,
            name + subtitle, and a grape "Edit >" text link (not a pill). */}
        <TouchableOpacity
          style={[styles.profileCard, { backgroundColor: th.surface, borderColor: th.border }]}
          onPress={() => router.push('/profile-edit' as never)}
          activeOpacity={0.7}
        >
          {profileLoading ? (
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: th.surfaceSunken }} />
          ) : (
            <Avatar color={th.grape} initial={initial} uri={profile?.avatarUrl} size={40} />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.profileName, { color: th.ink }]} numberOfLines={1}>
              {displayName || t('Your profile')}
            </Text>
            <Text style={[styles.profileSub, { color: th.fg3 }]} numberOfLines={1}>
              {profile?.handle ? `@${profile.handle}` : t('Name, photo, where you\'re from. Makes you findable.')}
            </Text>
          </View>
          <View style={styles.editLink}>
            <Text style={[styles.editLinkText, { color: th.grape }]}>{t('Edit')}</Text>
            <ChevronRight color={th.grape} size={16} />
          </View>
        </TouchableOpacity>

        {/* Activity log. Opens app/activity.tsx (Facebook-style history of
            connections and requests that involve you). */}
        <TouchableOpacity
          style={[styles.navCard, { backgroundColor: th.surface, borderColor: th.border }]}
          onPress={() => router.push('/activity' as never)}
          activeOpacity={0.7}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.navCardTitle, { color: th.ink }]} numberOfLines={1}>{t('Activity log')}</Text>
            <Text style={[styles.navCardSub, { color: th.fg3 }]} numberOfLines={1}>
              {t('New connections and requests that involve you.')}
            </Text>
          </View>
          <ChevronRight color={th.fg3} size={18} />
        </TouchableOpacity>

        {/* Send something. Opens app/storefront.tsx (ADR-0040, sender side).
            Checkout is a practice mock until Stripe Connect is wired; the
            screen says so plainly rather than looking like a real payment. */}
        <TouchableOpacity
          style={[styles.navCard, { backgroundColor: th.surface, borderColor: th.border }]}
          onPress={() => router.push('/storefront' as never)}
          activeOpacity={0.7}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.navCardTitle, { color: th.ink }]} numberOfLines={1}>{t('Send something')}</Text>
            <Text style={[styles.navCardSub, { color: th.fg3 }]} numberOfLines={1}>
              {t('Have a real thing delivered to someone you love.')}
            </Text>
          </View>
          <ChevronRight color={th.fg3} size={18} />
        </TouchableOpacity>

        {/* Deliveries. Opens app/gift-delivery.tsx (ADR-0041): the consent
            screen where a gift on hold gets pointed at one of your addresses.
            The person who sent it is never shown your answer. */}
        <TouchableOpacity
          style={[styles.navCard, { backgroundColor: th.surface, borderColor: th.border }]}
          onPress={() => router.push('/gift-delivery' as never)}
          activeOpacity={0.7}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.navCardTitle, { color: th.ink }]} numberOfLines={1}>{t('Deliveries')}</Text>
            <Text style={[styles.navCardSub, { color: th.fg3 }]} numberOfLines={1}>
              {t('Where gifts sent to you should go.')}
            </Text>
          </View>
          <ChevronRight color={th.fg3} size={18} />
        </TouchableOpacity>

        {/* Addresses. Opens app/addresses.tsx. Encrypted under this person's
            own key; senders never see them (ADR-0041). */}
        <TouchableOpacity
          style={[styles.navCard, { backgroundColor: th.surface, borderColor: th.border }]}
          onPress={() => router.push('/addresses' as never)}
          activeOpacity={0.7}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.navCardTitle, { color: th.ink }]} numberOfLines={1}>{t('Addresses')}</Text>
            <Text style={[styles.navCardSub, { color: th.fg3 }]} numberOfLines={1}>
              {t('Private to you. Only ever released one gift at a time.')}
            </Text>
          </View>
          <ChevronRight color={th.fg3} size={18} />
        </TouchableOpacity>

        {/* Error banner */}
        {error ? (
          <View style={[styles.errorBanner, { backgroundColor: th.coralSoft, borderColor: th.coral }]}>
            <Text style={[styles.errorText, { color: th.coral }]}>{error}</Text>
          </View>
        ) : null}

        {/* Translation and language */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('Translation and language')}</SectionHeader>
          {prefsLoading ? (
            <ActivityIndicator color={th.grape} style={{ marginVertical: 14 }} />
          ) : (
            <>
              <TouchableOpacity
                style={styles.linkRow}
                onPress={() => setShowTranslatePicker(true)}
                activeOpacity={0.65}
              >
                <Text style={[styles.rowLabel, { color: th.ink }]}>{t('Translate into')}</Text>
                <View style={styles.linkRowRight}>
                  <Text style={[styles.linkRowValue, { color: th.fg2 }]} numberOfLines={1}>{tlLabel}</Text>
                  <ChevronRight color={th.fg3} size={17} />
                </View>
              </TouchableOpacity>
              <ToggleRow
                label="See what the other person sees"
                hint="After you send a message, see it in the other person's language right under what you typed, exactly as they read it. If a translation looks off, tap it to fix it and the correction is remembered. On by default."
                checked={outboundOn}
                onChange={(v) => { setOutboundOn(v); void setOutboundPreview(v); }}
                last
              />
            </>
          )}
        </View>

        {/* Notifications */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('Notifications')}</SectionHeader>
          <Text style={[styles.cardHint, { color: th.fg3 }]}>{t('Alerts for new messages when NarraTalk is in the background. Choose whether the message text is shown.')}</Text>
          <View style={styles.segment}>
            {([['off', t('Off')], ['preview', t('Show preview')], ['nopreview', t('No preview')]] as [NotifyMode, string][]).map(([m, label]) => {
              const active = notifyMode === m;
              return (
                <TouchableOpacity
                  key={m}
                  onPress={() => void pickNotify(m)}
                  style={[styles.segmentChip, active ? { backgroundColor: th.grapeSoft, borderColor: th.grape } : { backgroundColor: 'transparent', borderColor: th.border }]}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.segmentChipText, { color: active ? th.ink : th.fg2 }]}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={[styles.quietWrap, { borderTopColor: th.border }]}>
            <Text style={[styles.quietLabel, { color: th.fg2 }]}>{t('Quiet hours (mute notifications)')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity
                style={[styles.hourBtn, { borderColor: th.border, backgroundColor: th.surfaceSunken }]}
                onPress={() => setShowStartPicker(true)}
                activeOpacity={0.7}
              >
                <Text style={[styles.hourBtnText, { color: th.ink }]}>{quietStartLabel}</Text>
              </TouchableOpacity>
              <Text style={[styles.cardHint, { color: th.fg3, marginBottom: 0 }]}>{t('to')}</Text>
              <TouchableOpacity
                style={[styles.hourBtn, { borderColor: th.border, backgroundColor: th.surfaceSunken }]}
                onPress={() => setShowEndPicker(true)}
                activeOpacity={0.7}
              >
                <Text style={[styles.hourBtnText, { color: th.ink }]}>{quietEndLabel}</Text>
              </TouchableOpacity>
            </View>
          </View>
          <TouchableOpacity
            style={[styles.hourBtn, { borderColor: th.grape, backgroundColor: th.grapeSoft, alignSelf: 'flex-start', marginTop: 14 }]}
            onPress={() => void handleTestNotifications()}
            disabled={testingPush}
            activeOpacity={0.7}
          >
            <Text style={[styles.hourBtnText, { color: th.ink }]}>
              {testingPush ? t('Testing…') : t('Test notifications')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* NarraDeepMind: global defaults; per-conversation overrides live in each chat (R8).
            Local-only until NarraDeepMind ships. */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('NarraDeepMind')}</SectionHeader>
          <Text style={[styles.cardHint, { color: th.fg3 }]}>{t('How NarraTalk understands you and helps you communicate. Your global defaults; override them per conversation. You are always in control.')}</Text>
          <Text style={[styles.rowLabel, { color: th.ink, marginTop: 12, marginBottom: 8 }]}>{t('Preferred tone')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
            {PREFERRED_TONES.map((tone) => {
              const active = preferredTone === tone.key;
              return (
                <TouchableOpacity
                  key={tone.key}
                  onPress={() => void setPreferredTonePref(tone.key)}
                  activeOpacity={0.7}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 7,
                    borderRadius: 999,
                    borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                    borderColor: active ? th.grape : th.border,
                  }}
                >
                  <Text style={{ fontSize: 14, color: active ? th.grape : th.fg2, fontWeight: active ? '600' : '400' }}>{t(tone.label)}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={[styles.rowHint, { color: th.fg3, marginBottom: 10 }]}>{t('How your wording and suggestions lean. "Myself" keeps your natural voice. Takes effect as NarraDeepMind rolls out.')}</Text>
          <ToggleRow
            label="See messages in my language"
            hint="Translate foreign-language messages automatically. The original stays visible above the translation."
            checked={prefs?.autoTranslate ?? true}
            onChange={(v) => void patchPrefs({ autoTranslate: v })}
          />
          <ToggleRow
            label="Communication coach"
            hint="Gentle wording suggestions to help you say what you mean. It only suggests; you always send your own words. Off by default."
            checked={communicationCoach}
            onChange={(v) => { setCommunicationCoachState(v); void AsyncStorage.setItem('narratalk:coach', v ? '1' : '0'); }}
          />
          <ToggleRow
            label="Relationship suggestions"
            hint="Let NarraTalk suggest how you are connected to someone (you always confirm). Set a relationship from a chat's menu."
            checked={relationshipSuggestions}
            onChange={(v) => { setRelationshipSuggestionsState(v); void AsyncStorage.setItem('narratalk:relationshipSuggestions', v ? '1' : '0'); }}
            last
          />
        </View>

        {/* Privacy and consent (the bright line) */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('Privacy')}</SectionHeader>
          <Text style={[styles.cardHint, { color: th.fg3 }]}>
            {t('These are off unless you turn them on. Sending and receiving messages, calls, and group chats never depend on any of these.')}
          </Text>
          {/* Per-field profile visibility (NarraGraph-enforced; first product surface for it). */}
          <Text style={[styles.cardHint, { color: th.fg3 }]}>
            {t('Who can see each part of your profile.')}
          </Text>
          {VIS_FIELDS.map((f) => {
            const current: ProfileVisibilityLevel =
              (f.key === 'languages'
                ? profile?.visibility?.['languagesNative']
                : profile?.visibility?.[f.key]) ?? 'public';
            return (
              <View key={f.key} style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: th.fg1, marginBottom: 7 }}>
                  {t(f.label)}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {VIS_LEVELS.map((l) => {
                    const active = current === l.value;
                    return (
                      <Pressable
                        key={l.value}
                        disabled={visSaving === f.key}
                        onPress={() => void setFieldVisibility(f.key, l.value)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? th.grape : th.border,
                          backgroundColor: active ? th.grapeSoft : 'transparent',
                          opacity: visSaving === f.key ? 0.5 : 1,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: active ? '700' : '500', color: active ? th.grape : th.fg2 }}>
                          {t(l.label)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            );
          })}
          <ToggleRow
            label={t('Read receipts')}
            hint={t('When off, others do not see when you read, and you do not see when they read.')}
            checked={prefs?.readReceipts ?? true}
            busy={prefsLoading}
            onChange={(v) => void patchPrefs({ readReceipts: v })}
          />
          <ToggleRow
            label={t('Anyone can message me directly')}
            hint={t('When off, messages from people outside your connections arrive as message requests.')}
            checked={prefs?.acceptsColdMessages ?? false}
            busy={prefsLoading}
            onChange={(v) => void patchPrefs({ acceptsColdMessages: v })}
          />
          <Text style={{ fontSize: 14, fontWeight: '600', color: th.fg1, marginBottom: 7 }}>
            {t('Default story audience')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            {STORY_AUDIENCES.map((a) => {
              const active = (prefs?.storyDefaultAudience ?? 'everyone') === a.value;
              return (
                <Pressable
                  key={a.value}
                  disabled={prefsLoading}
                  onPress={() => void patchPrefs({ storyDefaultAudience: a.value })}
                  style={{
                    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1,
                    borderColor: active ? th.grape : th.border,
                    backgroundColor: active ? th.grapeSoft : 'transparent',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: active ? '700' : '500', color: active ? th.grape : th.fg2 }}>
                    {t(a.label)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {CONSENTS.map((c, i) => (
            <ToggleRow
              key={c.type}
              label={c.title}
              hint={c.blurb}
              checked={grantedSet.has(c.type)}
              busy={consentSaving === c.type}
              onChange={(v) => void toggleConsent(c.type, v)}
              last={i === CONSENTS.length - 1}
            />
          ))}
        </View>

        {/* App language. Web: locale buttons in a 2-col grid; active = gold-50 fill,
            gold-500 border, ink text. */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('App language')}</SectionHeader>
          <Text style={[styles.cardHint, { color: th.fg3 }]}>{t('Choose the language for buttons and menus. Chat messages still translate on their own.')}</Text>
          <View style={styles.localeGrid}>
            {LOCALES.map((loc) => {
              const active = locale === loc.code;
              return (
                <TouchableOpacity
                  key={loc.code}
                  onPress={() => setLocale(loc.code)}
                  style={[styles.localeChip, active ? { backgroundColor: th.grapeSoft, borderColor: th.grape } : { backgroundColor: 'transparent', borderColor: th.border }]}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.localeChipText, { color: active ? th.ink : th.fg2 }]}>{loc.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* App theme. Web: compact swatch tiles (color bar + name) that wrap, active
            tile = grape border + soft grape ring. Followed by the "Show original under
            translations" checkbox (web folds it into this section). */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('App theme')}</SectionHeader>
          <Text style={[styles.cardHint, { color: th.fg3 }]}>{t('Each theme restyles the whole app. Girly is the default; Business brings back the navy look.')}</Text>
          <View style={styles.swatchRow}>
            {THEMES.map((tm) => {
              const active = th.name === tm.id;
              return (
                <TouchableOpacity
                  key={tm.id}
                  onPress={() => setTheme(tm.id)}
                  style={[
                    styles.swatch,
                    // Active tile: grape border (web border-gold-500) plus a soft grape
                    // lift standing in for the web's ring-2 ring-gold-300.
                    { backgroundColor: th.surface, borderColor: active ? th.grape : th.border },
                    active && { shadowColor: th.grape, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.3, shadowRadius: 6, elevation: 3 },
                  ]}
                  activeOpacity={0.8}
                >
                  <View style={[styles.swatchColor, { backgroundColor: tm.swatch }]} />
                  <Text style={[styles.swatchLabel, { color: th.fg2 }]} numberOfLines={1}>{tm.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.showOrigRow}>
            <Text style={[styles.showOrigLabel, { color: th.inkSoft }]}>{t('Show original under translations')}</Text>
            <Pressable
              role="switch"
              aria-checked={!hideOrig}
              onPress={() => {
                // The web control reads "Show original": checked = original visible = !hideOrig.
                const nextHide = hideOrig ? false : true;
                setHideOrig(nextHide);
                void setHideOriginal(nextHide);
              }}
              style={{ width: 44, height: 24, borderRadius: 12, justifyContent: 'center', paddingHorizontal: 2, backgroundColor: !hideOrig ? th.mint : th.borderStrong }}
            >
              <View style={[styles.knob, { transform: [{ translateX: !hideOrig ? 20 : 0 }] }]} />
            </Pressable>
          </View>
        </View>

        {/* Storage & data (settings slice 4). Everything here is device-local and
            rebuildable: packs re-sync, the search corpus re-indexes, threads refetch. */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('Storage and data')}</SectionHeader>
          {(
            [
              { key: 'packs' as const, label: t('Language packs'), detail: `${storage.phrases} ${t('phrases')}` },
              { key: 'search' as const, label: t('Offline search history'), detail: `${storage.corpus} ${t('messages')}` },
              { key: 'chats' as const, label: t('Chat cache'), detail: `${storage.convos} ${t('conversations')}` },
            ]
          ).map((row) => (
            <View key={row.key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: th.fg1 }}>{row.label}</Text>
                <Text style={{ fontSize: 12, color: th.fg3, marginTop: 1 }}>{row.detail}</Text>
              </View>
              <Pressable
                disabled={storageBusy !== null}
                onPress={() => {
                  if (row.key === 'chats') {
                    Alert.alert(
                      t('Clear chat cache'),
                      t('Threads reload from the server next time you open them. Nothing is deleted from your account.'),
                      [
                        { text: t('Cancel'), style: 'cancel' },
                        { text: t('Clear'), style: 'destructive', onPress: () => void clearStorage('chats') },
                      ],
                    );
                  } else {
                    void clearStorage(row.key);
                  }
                }}
                style={{
                  paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1,
                  borderColor: th.border, opacity: storageBusy === row.key ? 0.5 : 1,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: th.fg2 }}>
                  {storageBusy === row.key ? t('Clearing…') : t('Clear')}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>

        {/* Blocked accounts. Web: flat section; each blocked person is a bordered
            rounded-bubble row with avatar, name, and an Unblock text action. */}
        <View style={[styles.section, { borderBottomColor: th.border }]}>
          <SectionHeader>{t('Blocked accounts')}</SectionHeader>
          {blocks.length === 0 ? (
            <Text style={[styles.cardHint, { color: th.fg3, marginBottom: 0 }]}>{t('You have not blocked anyone.')}</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {blocks.map((b) => (
                <View
                  key={b.blockedIdentityId}
                  style={[styles.blockRow, { backgroundColor: th.surface, borderColor: th.border }]}
                >
                  <Avatar color={th.grape} initial={(b.blockedIdentityId[0] ?? '?').toUpperCase()} size={36} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.blockName, { color: th.ink }]} numberOfLines={1}>{b.blockedIdentityId.slice(0, 8)}</Text>
                    {b.reason ? <Text style={[styles.blockReason, { color: th.fg3 }]} numberOfLines={1}>{b.reason}</Text> : null}
                  </View>
                  <TouchableOpacity
                    onPress={() => void unblock(b.blockedIdentityId)}
                    disabled={blockSaving === b.blockedIdentityId}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.6}
                  >
                    {blockSaving === b.blockedIdentityId ? (
                      <ActivityIndicator size="small" color={th.grape} />
                    ) : (
                      <Text style={[styles.unblockText, { color: th.grape }]}>{t('Unblock')}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Signed in as. Web: a flat section above sign out. */}
        <View style={[styles.section, { borderBottomColor: th.border, paddingBottom: 14 }]}>
          <Text style={[styles.signedInLabel, { color: th.fg3 }]}>{t('Signed in as')}</Text>
          <Text style={[styles.signedInEmail, { color: th.ink }]} numberOfLines={1}>{accountEmail || t('(no email)')}</Text>
          {identityId ? (
            <Text style={[styles.narraId, { color: th.fg3 }]} numberOfLines={1}>
              NarraID: {identityId}
            </Text>
          ) : null}
        </View>

        {/* Destructive zone. Web: Sign out is a full-width bordered white card with
            red text (not a filled button); Delete account is a muted center link. */}
        <View style={styles.dangerZone}>
          <TouchableOpacity
            style={[styles.signOutBtn, { borderColor: th.border, backgroundColor: th.surface }]}
            onPress={handleSignOut}
            disabled={signingOut}
            activeOpacity={0.7}
          >
            {signingOut ? (
              <ActivityIndicator size="small" color={th.coral} />
            ) : (
              <>
                <LogOut color={th.coral} size={18} />
                <Text style={[styles.signOutText, { color: th.coral }]}>{t('Sign out')}</Text>
              </>
            )}
          </TouchableOpacity>

          {/* Delete account */}
          <DeleteAccountSection getToken={getToken} onSignOut={async () => {
            await signOut();
            clearNarraToken();
            clearApiCaches();
            router.replace('/');
          }} />
        </View>
      </ScrollView>

      {/* Language / hour pickers */}
      {showTranslatePicker && (
        <LanguagePicker
          value={prefs?.preferredLanguage ?? ''}
          onSelect={(code) => void patchPrefs({ preferredLanguage: code || undefined, autoTranslate: true })}
          onClose={() => setShowTranslatePicker(false)}
        />
      )}
      {showStartPicker && (
        <HourPicker
          value={prefs?.quietHoursStart ?? null}
          onSelect={(v) => void patchPrefs({ quietHoursStart: v ?? undefined })}
          onClose={() => setShowStartPicker(false)}
        />
      )}
      {showEndPicker && (
        <HourPicker
          value={prefs?.quietHoursEnd ?? null}
          onSelect={(v) => void patchPrefs({ quietHoursEnd: v ?? undefined })}
          onClose={() => setShowEndPicker(false)}
        />
      )}
    </KeyboardAvoidingView>
  );
}

// ---- delete account section ----

function DeleteAccountSection({
  getToken,
  onSignOut,
}: {
  getToken: () => Promise<string>;
  onSignOut: () => Promise<void>;
}) {
  const th = useTheme();
  const [showConfirm, setShowConfirm] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setShowConfirm(false);
    setConfirmText('');
    setErr(null);
  };

  const runDelete = async () => {
    if (confirmText.trim().toUpperCase() !== 'DELETE') return;
    setBusy(true);
    setErr(null);
    try {
      const tok = await getToken();
      await api.deleteAccount(tok);
      setDone(true);
    } catch {
      setErr(t('Could not delete your account. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmReady = confirmText.trim().toUpperCase() === 'DELETE';

  if (!showConfirm) {
    return (
      <TouchableOpacity
        style={styles.deleteLink}
        onPress={() => setShowConfirm(true)}
        activeOpacity={0.7}
      >
        <Trash2 color={th.fg3} size={14} />
        <Text style={[styles.deleteLinkText, { color: th.fg3 }]}>{t('Delete account')}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(20,16,28,0.5)', zIndex: 200, alignItems: 'center', justifyContent: 'center', padding: 20 }]}>
      <View style={[styles.modalCard, { backgroundColor: th.surface }, shadows.lg]}>
        {done ? (
          <>
            <Text style={[styles.modalTitle, { color: th.ink }]}>{t('Your account has been deleted')}</Text>
            <Text style={[styles.modalBody, { color: th.fg2 }]}>
              {t('Your profile, messages, and stories are gone from NarraTalk. Sign out to finish.')}
            </Text>
            <TouchableOpacity
              style={[styles.modalDanger, { backgroundColor: th.coral }]}
              onPress={() => void onSignOut()}
              activeOpacity={0.85}
            >
              <Text style={styles.modalDangerText}>{t('Sign out')}</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={[styles.modalTitle, { color: th.ink }]}>{t('Delete your account?')}</Text>
            <Text style={[styles.modalBody, { color: th.fg2 }]}>
              {t('This permanently deletes your profile, messages, and stories. It cannot be undone.')}
            </Text>
            <Text style={[styles.modalFieldLabel, { color: th.fg2 }]}>{t('Type DELETE to confirm')}</Text>
            <TextInput
              value={confirmText}
              onChangeText={setConfirmText}
              autoCapitalize="characters"
              autoCorrect={false}
              spellCheck={false}
              placeholder="DELETE"
              placeholderTextColor={th.fg3}
              style={[styles.modalInput, { borderColor: th.border, color: th.ink, backgroundColor: th.surfaceSunken }]}
            />
            {err ? <Text style={[styles.modalErr, { color: th.coral }]}>{err}</Text> : null}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                onPress={close}
                disabled={busy}
                style={[styles.modalBtn, { borderWidth: 1, borderColor: th.border, backgroundColor: th.surface }]}
                activeOpacity={0.75}
              >
                <Text style={[styles.modalBtnText, { color: th.ink }]}>{t('Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void runDelete()}
                disabled={busy || !confirmReady}
                style={[styles.modalBtn, { backgroundColor: busy || !confirmReady ? th.fg4 : th.coral }]}
                activeOpacity={0.85}
              >
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={[styles.modalBtnText, { color: '#fff' }]}>{t('Delete account')}</Text>}
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
  scroll: { paddingTop: 18, paddingHorizontal: 16 },

  // Profile header card. Web: rounded-bubble (24) bordered white card, px-4 py-3,
  // gap-3, Avatar md, and a grape "Edit >" text link on the right.
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 18,
  },
  profileName: { fontSize: 14.5, fontFamily: fonts.bodySemiBold },
  profileSub: { fontSize: 11, fontFamily: fonts.body, marginTop: 2, lineHeight: 15 },
  editLink: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  editLinkText: { fontSize: 14, fontFamily: fonts.bodySemiBold },

  // Navigation card (e.g. Activity log). Same bordered rounded-bubble shape as
  // the profile header card, with a title + subtitle and a trailing chevron.
  navCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 13,
    marginBottom: 18,
  },
  navCardTitle: { fontSize: 14.5, fontFamily: fonts.bodySemiBold },
  navCardSub: { fontSize: 11, fontFamily: fonts.body, marginTop: 2, lineHeight: 15 },

  // Section header. Web: text-[11px] uppercase tracking-wide gold-600 (grape),
  // mb-3, left-aligned with the rows below.
  sectionHeader: {
    fontSize: 11,
    fontFamily: fonts.bodyBold,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
  },

  // Section block. Web uses flat <section> blocks separated by a 1px bottom
  // divider (border-b border-cream-200), padding px-5 py-4, sitting on the page
  // bg (not a white rounded card). The title sits above, the rows below.
  section: {
    paddingTop: 4,
    paddingBottom: 18,
    marginBottom: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cardHint: { fontSize: 12.5, fontFamily: fonts.body, lineHeight: 18, marginTop: 2, marginBottom: 12 },

  // Rows. Web stacks ToggleRows with space-y-4 (16px) and no dividers; the toggle
  // sits at the top-right (items-start) next to a label + hint.
  toggleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingVertical: 8 },
  rowLabel: { fontSize: 14.5, fontFamily: fonts.bodySemiBold },
  rowHint: { fontSize: 12.5, fontFamily: fonts.body, marginTop: 3, lineHeight: 18 },
  knob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'transparent',
  },
  linkRowRight: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, marginLeft: 12 },
  linkRowValue: { fontSize: 14, fontFamily: fonts.bodyMedium, flexShrink: 1, textAlign: 'right' },

  // Notifications segment. Web: rounded-bubble (24) bordered chips, equal width.
  segment: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  segmentChip: { flex: 1, borderRadius: 24, borderWidth: 1.5, paddingVertical: 10, alignItems: 'center' },
  segmentChipText: { fontSize: 12.5, fontFamily: fonts.bodyBold },
  quietWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, marginTop: 14 },
  quietLabel: { fontSize: 12, fontFamily: fonts.bodySemiBold, marginBottom: 8 },
  hourBtn: { borderWidth: 1, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 9 },
  hourBtnText: { fontSize: 14, fontFamily: fonts.bodySemiBold },

  // Theme swatches. Web: compact ~68px tiles (color bar h-7 + name), wrapping,
  // active tile gets a grape border + soft grape ring (the chunky shadow stands in
  // for the ring on iOS).
  swatchRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  swatch: {
    width: 68,
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1.5,
    padding: 6,
    gap: 6,
  },
  swatchColor: {
    width: '100%',
    height: 28,
    borderRadius: 8,
  },
  swatchLabel: { fontSize: 10, fontFamily: fonts.bodySemiBold, textAlign: 'center', width: '100%' },

  // Show original under translations row (web folds this into the theme section).
  showOrigRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  showOrigLabel: { fontSize: 12.5, fontFamily: fonts.bodyMedium, flex: 1, marginRight: 12 },

  // Locale chips. Web: rounded-bubble bordered chips, active = gold-50 fill, ink text.
  localeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  localeChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 24, borderWidth: 1.5 },
  localeChipText: { fontSize: 13, fontFamily: fonts.bodySemiBold },

  // Blocked rows. Web: bordered rounded-bubble white card per row, avatar + name +
  // optional reason, Unblock as a grape text link.
  blockRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 24, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  blockName: { fontSize: 14, fontFamily: fonts.bodySemiBold },
  blockReason: { fontSize: 11, fontFamily: fonts.body, marginTop: 1 },
  unblockText: { fontSize: 13, fontFamily: fonts.bodySemiBold },

  // Signed in
  signedInLabel: { fontSize: 11, fontFamily: fonts.bodyBold, textTransform: 'uppercase', letterSpacing: 0.5 },
  signedInEmail: { fontSize: 14.5, fontFamily: fonts.bodySemiBold, marginTop: 4 },
  narraId: { fontSize: 11, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', marginTop: 4, marginBottom: 14 },

  // Error banner
  errorBanner: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 18 },
  errorText: { fontSize: 13, fontFamily: fonts.bodyMedium },

  // Destructive zone
  dangerZone: { marginTop: 6 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 15,
  },
  signOutText: { fontSize: 15, fontFamily: fonts.bodyBold },
  deleteLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 16 },
  deleteLinkText: { fontSize: 13, fontFamily: fonts.bodyMedium },

  // Delete-account modal
  modalCard: { width: '100%', maxWidth: 360, borderRadius: 24, padding: 22 },
  modalTitle: { fontSize: 18, fontFamily: fonts.displaySemiBold, marginBottom: 8 },
  modalBody: { fontSize: 13.5, fontFamily: fonts.body, lineHeight: 19, marginBottom: 18 },
  modalFieldLabel: { fontSize: 12, fontFamily: fonts.bodySemiBold, marginBottom: 6 },
  modalInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, fontFamily: fonts.bodySemiBold, marginBottom: 10 },
  modalErr: { fontSize: 12.5, fontFamily: fonts.bodyMedium, marginBottom: 8 },
  modalBtn: { flex: 1, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  modalBtnText: { fontSize: 14, fontFamily: fonts.bodyBold },
  modalDanger: { borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  modalDangerText: { color: '#fff', fontSize: 15, fontFamily: fonts.bodyBold },
});
