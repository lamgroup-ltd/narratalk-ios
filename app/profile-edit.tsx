/**
 * Full profile editor. Mirrors web YourProfileModal.tsx field-for-field.
 * Reskinned to the iOS handoff design system (Fredoka + Manrope, blush palette,
 * squircle avatar, surface inputs, grape primary save button with grape shadow).
 *
 * Fields: avatar (tap to pick via expo-image-picker, upload via api.uploadFile),
 *   display name, handle, bio, nationality (country search via src/lib/countries.ts),
 *   city, birthday (month/day/year pickers), gender, "show birth year" toggle,
 *   status message, phone (dial code + number).
 *
 * Load: api.getMyProfile (plus api.resolveChatProfiles for the status message).
 * Save: api.updateMyProfile + api.setStatusMessage.
 *
 * House style: no em dashes, plain language, native-first UX (modal sheet pickers).
 * Behavior is unchanged from the prior version; this pass restyles only.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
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
import * as ImagePicker from 'expo-image-picker';
import Svg, { Path, Polyline } from 'react-native-svg';

import { useTheme, fonts, shadows } from '../src/theme/index';
import { t } from '../src/lib/i18n';
import { useApiToken } from '../src/lib/auth';
import { api, mediaUrl, type UpdateProfileInput } from '../src/lib/api';
import { searchCountries } from '@narratalk/domain';

// ---- tiny icon components (local; shared icons.tsx is owned by another agent) ----

function ChevronLeft({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="15 18 9 12 15 6" />
    </Svg>
  );
}

function ChevronRight({ color, size = 17 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="9 18 15 12 9 6" />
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

function Camera({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <Path d="M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" />
    </Svg>
  );
}

// ---- shared sheet chrome ----

const sheetStyles = StyleSheet.create({
  overlay: { zIndex: 200, backgroundColor: 'rgba(20,16,28,0.45)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 8 },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, marginTop: 4, marginBottom: 6 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 8, paddingBottom: 12, borderBottomWidth: 1 },
  headTitle: { fontSize: 17, fontFamily: fonts.displaySemiBold },
  headDone: { fontSize: 15, fontFamily: fonts.bodySemiBold },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 13 },
  optionText: { fontSize: 15 },
});

// ---- picker helper ----

/** Generic bottom-sheet picker used for birthday parts, gender, etc. */
function BottomPicker<T extends string>({
  title,
  options,
  value,
  onSelect,
  onClose,
}: {
  title: string;
  options: Array<{ label: string; value: T }>;
  value: T;
  onSelect: (v: T) => void;
  onClose: () => void;
}) {
  const th = useTheme();
  return (
    <View style={[StyleSheet.absoluteFill, sheetStyles.overlay]}>
      <View style={[sheetStyles.sheet, { backgroundColor: th.surface, maxHeight: '65%' }]}>
        <View style={[sheetStyles.grabber, { backgroundColor: th.borderStrong }]} />
        <View style={[sheetStyles.head, { borderBottomColor: th.border }]}>
          <Text style={[sheetStyles.headTitle, { color: th.ink }]}>{title}</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={[sheetStyles.headDone, { color: th.grape }]}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 32 }}>
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <TouchableOpacity
                key={opt.value}
                onPress={() => { onSelect(opt.value); onClose(); }}
                style={[sheetStyles.option, active && { backgroundColor: th.grapeSoft }]}
                activeOpacity={0.65}
              >
                <Text style={[sheetStyles.optionText, { color: th.ink, fontFamily: active ? fonts.bodySemiBold : fonts.body }]}>{opt.label}</Text>
                {active && <Check color={th.grape} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

// ---- country search sheet ----

function CountrySheet({
  value,
  onSelect,
  onClose,
}: {
  value: string;
  onSelect: (name: string) => void;
  onClose: () => void;
}) {
  const th = useTheme();
  const [query, setQuery] = useState('');
  const results = query.trim().length >= 1
    ? searchCountries(query).map((c) => c.name)
    : searchCountries('').map((c) => c.name).slice(0, 60);

  return (
    <View style={[StyleSheet.absoluteFill, sheetStyles.overlay]}>
      <View style={[sheetStyles.sheet, { backgroundColor: th.surface, maxHeight: '75%' }]}>
        <View style={[sheetStyles.grabber, { backgroundColor: th.borderStrong }]} />
        <View style={[sheetStyles.head, { borderBottomColor: th.border }]}>
          <Text style={[sheetStyles.headTitle, { color: th.ink }]}>{t('Nationality')}</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={[sheetStyles.headDone, { color: th.grape }]}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        <View style={{ paddingHorizontal: 18, paddingVertical: 12 }}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('Search country')}
            placeholderTextColor={th.fg3}
            autoFocus
            style={[styles.input, { borderColor: th.border, color: th.ink, backgroundColor: th.surfaceSunken }]}
          />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 32 }}>
          {results.map((name) => {
            const active = name === value;
            return (
              <TouchableOpacity
                key={name}
                onPress={() => { onSelect(name); onClose(); }}
                style={[sheetStyles.option, active && { backgroundColor: th.grapeSoft }]}
                activeOpacity={0.65}
              >
                <Text style={[sheetStyles.optionText, { color: th.ink, fontFamily: active ? fonts.bodySemiBold : fonts.body }]}>{name}</Text>
                {active && <Check color={th.grape} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

// ---- date options ----

const MONTHS = [
  { value: '1', label: 'January' }, { value: '2', label: 'February' },
  { value: '3', label: 'March' }, { value: '4', label: 'April' },
  { value: '5', label: 'May' }, { value: '6', label: 'June' },
  { value: '7', label: 'July' }, { value: '8', label: 'August' },
  { value: '9', label: 'September' }, { value: '10', label: 'October' },
  { value: '11', label: 'November' }, { value: '12', label: 'December' },
];

const DAYS = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
const NOW_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 100 }, (_, i) => ({ value: String(NOW_YEAR - i), label: String(NOW_YEAR - i) }));
const GENDERS = [
  { value: '', label: 'Prefer not to say' },
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'nonbinary', label: 'Non-binary' },
];

const LANGUAGES = [
  { value: '', label: 'Select a language' },
  { value: 'en', label: 'English' },
  { value: 'vi', label: 'Tieng Viet' },
  { value: 'fr', label: 'Francais' },
  { value: 'zh', label: 'Zhongwen' },
  { value: 'ko', label: 'Hangugeo' },
  { value: 'ja', label: 'Nihongo' },
  { value: 'es', label: 'Espanol' },
  { value: 'tl', label: 'Tagalog' },
];

// ---- field label helper ----

function FieldLabel({ children }: { children: string }) {
  const th = useTheme();
  return (
    <Text style={[styles.fieldLabel, { color: th.ink }]}>{children}</Text>
  );
}

// ---- toggle row ----

function ToggleRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const th = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.toggleLabel, { color: th.ink }]}>{label}</Text>
        {hint ? <Text style={[styles.hint, { color: th.fg3 }]}>{hint}</Text> : null}
      </View>
      <Pressable
        role="switch"
        aria-checked={value}
        onPress={() => onChange(!value)}
        style={{ width: 44, height: 24, borderRadius: 12, justifyContent: 'center', paddingHorizontal: 2, backgroundColor: value ? th.mint : th.borderStrong }}
      >
        <View style={[styles.knob, { transform: [{ translateX: value ? 20 : 0 }] }]} />
      </Pressable>
    </View>
  );
}

// ---- picker row (tap to open a sheet) ----

function PickerRow({ label, value, placeholder, onPress }: { label: string; value: string; placeholder?: string; onPress: () => void }) {
  const th = useTheme();
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      style={[styles.pickerRow, { borderColor: th.border, backgroundColor: th.surfaceSunken }]}
    >
      <Text style={[styles.pickerRowLabel, { color: th.fg3 }]}>{label}</Text>
      <View style={styles.pickerRowRight}>
        <Text style={[styles.pickerRowValue, { color: value ? th.ink : th.fg3 }]} numberOfLines={1}>
          {value || placeholder || t('Select')}
        </Text>
        <ChevronRight color={th.fg3} size={16} />
      </View>
    </TouchableOpacity>
  );
}

// ---- main screen ----

export default function ProfileEditScreen() {
  const router = useRouter();
  const th = useTheme();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Which input is focused, so its border can turn grape (web .ob-input:focus).
  const [focused, setFocused] = useState<string | null>(null);

  // Profile fields
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [country, setCountry] = useState('');
  const [language, setLanguage] = useState('');
  const [city, setCity] = useState('');
  const [bMonth, setBMonth] = useState('');
  const [bDay, setBDay] = useState('');
  const [bYear, setBYear] = useState('');
  const [showBirthYear, setShowBirthYear] = useState(true);
  const [gender, setGender] = useState('');
  const [phoneDial, setPhoneDial] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [personalMsg, setPersonalMsg] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [identityId, setIdentityId] = useState('');

  // Picker visibility
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [showDayPicker, setShowDayPicker] = useState(false);
  const [showYearPicker, setShowYearPicker] = useState(false);
  const [showGenderPicker, setShowGenderPicker] = useState(false);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [showCountrySheet, setShowCountrySheet] = useState(false);

  const load = useCallback(async () => {
    try {
      const tok = await getToken();
      const me = await api.whoami(tok);
      setIdentityId(me.identityId);
      const [prof, chatProfs] = await Promise.all([
        api.getMyProfile(tok).catch(() => null),
        api.resolveChatProfiles(tok, [me.identityId]).catch(() => [] as Awaited<ReturnType<typeof api.resolveChatProfiles>>),
      ]);
      if (prof) {
        setDisplayName(prof.displayName ?? '');
        setHandle(prof.handle ?? '');
        setBio(prof.bio ?? '');
        setCountry(prof.location?.country ?? '');
        setCity(prof.location?.city ?? '');
        setLanguage(prof.languagesNative?.[0] ?? '');
        setGender(prof.gender ?? '');
        if (typeof prof.showBirthYear === 'boolean') setShowBirthYear(prof.showBirthYear);
        if (prof.birthDate) {
          const [y, m, d] = prof.birthDate.split('-');
          if (y) setBYear(y);
          if (m) setBMonth(String(Number(m)));
          if (d) setBDay(String(Number(d)));
        }
        if (prof.phone) {
          const sp = prof.phone.indexOf(' ');
          if (sp > 0) {
            setPhoneDial(prof.phone.slice(0, sp));
            setPhoneNumber(prof.phone.slice(sp + 1));
          } else {
            setPhoneNumber(prof.phone);
          }
        }
        setAvatarUrl(prof.avatarUrl);
      }
      const mine = chatProfs.find((c) => c.identityId === me.identityId);
      if (mine?.statusMessage) setPersonalMsg(mine.statusMessage);
    } catch {
      // Non-fatal; show empty form.
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);

  const pickAvatar = async () => {
    // No permission request: iOS launchImageLibraryAsync uses PHPicker (needs no permission and no
    // NSPhotoLibraryUsageDescription). Requesting it crashed the app (TCC/SIGABRT) on builds missing
    // that Info.plist key.
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setSaving(true);
    setError(null);
    try {
      const tok = await getToken();
      const filename = asset.fileName ?? 'avatar.jpg';
      const contentType = asset.mimeType ?? 'image/jpeg';
      const ref = await api.uploadFile(tok, asset.uri, filename, contentType);
      setAvatarUrl(ref.fileUrl);
      setSaved(false);
    } catch {
      setError(t('Could not upload that image. Try another.'));
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    const name = displayName.trim();
    if (!name) {
      setError(t('Name is required.'));
      return;
    }
    const h = handle.trim().toLowerCase();
    if (h && !/^[a-z0-9_]{3,32}$/.test(h)) {
      setError(t('Username must be 3 to 32 letters, numbers, or underscores.'));
      return;
    }
    const birthDate = bYear && bMonth && bDay
      ? `${bYear}-${bMonth.padStart(2, '0')}-${bDay.padStart(2, '0')}`
      : undefined;
    const num = phoneNumber.trim();
    const phone = num ? `${phoneDial.trim()} ${num}`.trim() : undefined;

    const input: UpdateProfileInput = {
      displayName: name,
      ...(h ? { handle: h } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      bio: bio.trim(),
      location: { city: city.trim(), country: country.trim() },
      ...(language ? { languagesNative: [language] } : {}),
      ...(birthDate ? { birthDate } : {}),
      showBirthYear,
      ...(gender ? { gender } : {}),
      ...(phone ? { phone } : {}),
    };

    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const tok = await getToken();
      await api.updateMyProfile(tok, input);
      await api.setStatusMessage(tok, personalMsg.trim(), name).catch(() => {});
      setSaved(true);
      // Brief pause so user sees the confirmation, then go back.
      setTimeout(() => router.back(), 1100);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'save_failed';
      setError(/handle_taken|409/.test(m) ? t('That username is taken. Try another.') : m);
    } finally {
      setSaving(false);
    }
  };

  const initial = displayName.trim().slice(0, 1).toUpperCase() || '?';

  // .ob-input fill is surface-sunken; the 2px border is grape while focused, else
  // the standard border token.
  const fieldBorder = (key: string): string => (focused === key ? th.grape : th.border);

  const monthLabel = MONTHS.find((m) => m.value === bMonth)?.label ?? '';
  const genderLabel = GENDERS.find((g) => g.value === gender)?.label ?? GENDERS[0]!.label;
  const langLabel = LANGUAGES.find((l) => l.value === language)?.label ?? '';

  if (loading) {
    return (
      <View style={[styles.root, { backgroundColor: th.bg, alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={th.grape} size="large" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={[styles.root, { backgroundColor: th.bg }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header: surface bg, 1px bottom border, safe-area top. */}
      <View style={[styles.header, { backgroundColor: th.surface, borderBottomColor: th.border, paddingTop: insets.top + 14 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.backBtn} accessibilityLabel={t('Back')}>
          <ChevronLeft color={th.ink} size={22} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Edit profile')}</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 48 }]}
        showsVerticalScrollIndicator={false}
      >

        {/* Avatar */}
        <View style={{ alignItems: 'center', marginBottom: 26 }}>
          <TouchableOpacity onPress={() => void pickAvatar()} activeOpacity={0.85} style={{ position: 'relative' }}>
            {avatarUrl ? (
              <Image source={{ uri: mediaUrl(avatarUrl) }} style={[styles.avatar, shadows.sm]} />
            ) : (
              <View style={[styles.avatar, { backgroundColor: th.grape, alignItems: 'center', justifyContent: 'center' }, shadows.sm]}>
                <Text style={styles.avatarInitial}>{initial}</Text>
              </View>
            )}
            <View style={[styles.cameraOverlay, { backgroundColor: th.grape, borderColor: th.surface }]}>
              <Camera color="#fff" size={16} />
            </View>
          </TouchableOpacity>
          <Text style={[styles.tapHint, { color: th.fg3 }]}>{t('Tap to change photo')}</Text>
        </View>

        {/* Name */}
        <View style={styles.field}>
          <FieldLabel>{t('Name')}</FieldLabel>
          <TextInput
            value={displayName}
            onChangeText={setDisplayName}
            onFocus={() => setFocused('name')}
            onBlur={() => setFocused(null)}
            style={[styles.input, { color: th.ink, borderColor: fieldBorder('name'), backgroundColor: th.surfaceSunken }]}
            placeholder={t('Your name')}
            placeholderTextColor={th.fg3}
            autoCapitalize="words"
            autoCorrect={false}
          />
        </View>

        {/* Handle */}
        <View style={styles.field}>
          <FieldLabel>{t('Username')}</FieldLabel>
          <View style={[styles.handleRow, { borderColor: fieldBorder('handle'), backgroundColor: th.surfaceSunken }]}>
            <Text style={[styles.handleAt, { color: th.fg3 }]}>@</Text>
            <TextInput
              value={handle}
              onChangeText={(v) => setHandle(v.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
              onFocus={() => setFocused('handle')}
              onBlur={() => setFocused(null)}
              style={[styles.handleInput, { color: th.ink }]}
              placeholder={t('yourname')}
              placeholderTextColor={th.fg3}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={32}
            />
          </View>
          <Text style={[styles.hint, { color: th.fg3 }]}>{t('People find you by @handle. Your name can change; this stays yours.')}</Text>
        </View>

        {/* Personal message */}
        <View style={styles.field}>
          <FieldLabel>{t('Personal message')}</FieldLabel>
          <TextInput
            value={personalMsg}
            onChangeText={setPersonalMsg}
            onFocus={() => setFocused('personalMsg')}
            onBlur={() => setFocused(null)}
            style={[styles.input, { color: th.ink, borderColor: fieldBorder('personalMsg'), backgroundColor: th.surfaceSunken }]}
            placeholder={t('A short status or mood, shown under your name')}
            placeholderTextColor={th.fg3}
            maxLength={140}
          />
        </View>

        {/* Bio */}
        <View style={styles.field}>
          <FieldLabel>{t('Biography')}</FieldLabel>
          <TextInput
            value={bio}
            onChangeText={setBio}
            onFocus={() => setFocused('bio')}
            onBlur={() => setFocused(null)}
            style={[styles.textarea, { color: th.ink, borderColor: fieldBorder('bio'), backgroundColor: th.surfaceSunken }]}
            placeholder={t('A little about you. Shows on your profile card.')}
            placeholderTextColor={th.fg3}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
          />
        </View>

        {/* Nationality + Language */}
        <View style={[styles.grid2, styles.field]}>
          <View style={{ flex: 1 }}>
            <FieldLabel>{t('Nationality')}</FieldLabel>
            <PickerRow
              label={t('Country')}
              value={country}
              placeholder={t('Select')}
              onPress={() => setShowCountrySheet(true)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <FieldLabel>{t('Language')}</FieldLabel>
            <PickerRow
              label={t('Spoken')}
              value={langLabel}
              placeholder={t('Select')}
              onPress={() => setShowLangPicker(true)}
            />
          </View>
        </View>
        <Text style={[styles.hint, { color: th.fg3, marginTop: -10, marginBottom: 18 }]}>
          {t('Your language helps translation pick the right source. Pick a country and we suggest the language.')}
        </Text>

        {/* City */}
        <View style={styles.field}>
          <FieldLabel>{t('City (optional)')}</FieldLabel>
          <TextInput
            value={city}
            onChangeText={setCity}
            onFocus={() => setFocused('city')}
            onBlur={() => setFocused(null)}
            style={[styles.input, { color: th.ink, borderColor: fieldBorder('city'), backgroundColor: th.surfaceSunken }]}
            placeholder={t('City')}
            placeholderTextColor={th.fg3}
            autoCapitalize="words"
          />
        </View>

        {/* Birthday */}
        <View style={styles.field}>
          <FieldLabel>{t('Birthday')}</FieldLabel>
          <View style={styles.grid3}>
            <View style={{ flex: 1 }}>
              <PickerRow label={t('Month')} value={monthLabel} placeholder={t('Month')} onPress={() => setShowMonthPicker(true)} />
            </View>
            <View style={{ flex: 1 }}>
              <PickerRow label={t('Day')} value={bDay} placeholder={t('Day')} onPress={() => setShowDayPicker(true)} />
            </View>
            <View style={{ flex: 1 }}>
              <PickerRow label={t('Year')} value={bYear} placeholder={t('Year')} onPress={() => setShowYearPicker(true)} />
            </View>
          </View>
          <View style={[styles.birthYearToggle, { backgroundColor: th.surface, borderColor: th.border }]}>
            <ToggleRow
              label={t('Show my birth year on my profile')}
              value={showBirthYear}
              onChange={setShowBirthYear}
            />
          </View>
        </View>

        {/* Gender */}
        <View style={styles.field}>
          <FieldLabel>{t('Gender')}</FieldLabel>
          <PickerRow
            label={t('Gender')}
            value={genderLabel}
            onPress={() => setShowGenderPicker(true)}
          />
          <Text style={[styles.hint, { color: th.fg3 }]}>{t('Used only to address you correctly in languages with honorifics.')}</Text>
        </View>

        {/* Phone */}
        <View style={styles.field}>
          <FieldLabel>{t('Phone number')}</FieldLabel>
          <View style={styles.phoneRow}>
            <TextInput
              value={phoneDial}
              onChangeText={(v) => setPhoneDial(v.replace(/[^\d+]/g, ''))}
              onFocus={() => setFocused('dial')}
              onBlur={() => setFocused(null)}
              style={[styles.input, styles.dialInput, { color: th.ink, borderColor: fieldBorder('dial'), backgroundColor: th.surfaceSunken }]}
              placeholder="+1"
              placeholderTextColor={th.fg3}
              keyboardType="phone-pad"
              aria-label={t('Country code')}
            />
            <TextInput
              value={phoneNumber}
              onChangeText={(v) => setPhoneNumber(v.replace(/[^\d ]/g, ''))}
              onFocus={() => setFocused('phone')}
              onBlur={() => setFocused(null)}
              style={[styles.input, { flex: 1, color: th.ink, borderColor: fieldBorder('phone'), backgroundColor: th.surfaceSunken }]}
              placeholder={t('Phone number')}
              placeholderTextColor={th.fg3}
              keyboardType="phone-pad"
            />
          </View>
          <Text style={[styles.hint, { color: th.fg3 }]}>{t('For account recovery. Never shown to others.')}</Text>
        </View>

        {/* Error / saved */}
        {error ? (
          <View style={[styles.banner, { backgroundColor: th.coralSoft, borderColor: th.coral }]}>
            <Text style={[styles.bannerText, { color: th.coral }]}>{error}</Text>
          </View>
        ) : null}
        {saved ? (
          <View style={[styles.banner, { backgroundColor: th.mintSoft, borderColor: th.mint }]}>
            <Text style={[styles.bannerText, { color: th.grapeDeep }]}>{t('Saved.')}</Text>
          </View>
        ) : null}

        {/* Save button: web .primary is grape with a chunky hard shadow
            (0 4px 0 grapeDeep), radius 16, white bold label. */}
        <TouchableOpacity
          style={[
            styles.saveBtn,
            { backgroundColor: saving ? th.fg4 : th.grape },
            !saving && { ...styles.saveShadow, shadowColor: th.grapeDeep },
          ]}
          onPress={() => void save()}
          disabled={saving}
          activeOpacity={0.85}
        >
          {saving ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.saveText}>{t('Save')}</Text>
          )}
        </TouchableOpacity>
      </ScrollView>

      {/* Pickers (rendered on top of everything) */}
      {showMonthPicker && (
        <BottomPicker
          title={t('Month')}
          options={MONTHS}
          value={bMonth}
          onSelect={setBMonth}
          onClose={() => setShowMonthPicker(false)}
        />
      )}
      {showDayPicker && (
        <BottomPicker
          title={t('Day')}
          options={DAYS}
          value={bDay}
          onSelect={setBDay}
          onClose={() => setShowDayPicker(false)}
        />
      )}
      {showYearPicker && (
        <BottomPicker
          title={t('Year')}
          options={YEARS}
          value={bYear}
          onSelect={setBYear}
          onClose={() => setShowYearPicker(false)}
        />
      )}
      {showGenderPicker && (
        <BottomPicker
          title={t('Gender')}
          options={GENDERS}
          value={gender}
          onSelect={setGender}
          onClose={() => setShowGenderPicker(false)}
        />
      )}
      {showLangPicker && (
        <BottomPicker
          title={t('Language')}
          options={LANGUAGES}
          value={language}
          onSelect={setLanguage}
          onClose={() => setShowLangPicker(false)}
        />
      )}
      {showCountrySheet && (
        <CountrySheet
          value={country}
          onSelect={setCountry}
          onClose={() => setShowCountrySheet(false)}
        />
      )}
    </KeyboardAvoidingView>
  );
}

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
  scroll: { paddingTop: 26, paddingHorizontal: 16 },
  field: { marginBottom: 18 },

  // Avatar. Web edit avatar is rounded-full (circular). Keep the white ring +
  // soft shadow; a grape camera badge sits at the corner as the native affordance.
  avatar: { width: 96, height: 96, borderRadius: 48, borderWidth: 2.5, borderColor: '#fff' },
  avatarInitial: { color: '#fff', fontSize: 34, fontFamily: fonts.displaySemiBold },
  cameraOverlay: {
    position: 'absolute',
    bottom: -2, right: -2,
    width: 32, height: 32,
    borderRadius: 16,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tapHint: { fontSize: 12.5, fontFamily: fonts.bodyMedium, marginTop: 10 },

  // Labels + inputs. Web .ob-input: surface-sunken fill, 2px border, radius 14,
  // border turns grape on focus. Labels are sentence-case (text-xs font-medium ink),
  // not uppercase.
  fieldLabel: { fontSize: 12, fontFamily: fonts.bodySemiBold, marginBottom: 6 },
  input: { borderWidth: 2, borderRadius: 14, paddingHorizontal: 14, height: 50, fontSize: 15, fontFamily: fonts.body },
  textarea: { borderWidth: 2, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: fonts.body, minHeight: 88 },
  handleRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderRadius: 14, overflow: 'hidden', height: 50 },
  handleAt: { fontSize: 16, fontFamily: fonts.bodyMedium, paddingLeft: 14 },
  handleInput: { flex: 1, fontSize: 15, fontFamily: fonts.body, paddingHorizontal: 6, height: 50 },
  hint: { fontSize: 12, fontFamily: fonts.body, lineHeight: 17, marginTop: 6 },

  // Picker rows
  pickerRow: {
    borderWidth: 2,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickerRowLabel: { fontSize: 11, fontFamily: fonts.bodyBold, textTransform: 'uppercase', letterSpacing: 0.4 },
  pickerRowRight: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1, marginLeft: 10 },
  pickerRowValue: { fontSize: 14, fontFamily: fonts.bodyMedium, flexShrink: 1, textAlign: 'right' },

  // Toggle (matches the web .mini-toggle: 44x24 track, 20px white knob, mint ON).
  toggleLabel: { fontSize: 14.5, fontFamily: fonts.bodySemiBold },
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
  birthYearToggle: { marginTop: 12, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13 },

  // Grids
  grid2: { flexDirection: 'row', gap: 10 },
  grid3: { flexDirection: 'row', gap: 8 },
  phoneRow: { flexDirection: 'row', gap: 8 },
  dialInput: { width: 76 },

  // Banners + save
  banner: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 14 },
  bannerText: { fontSize: 13, fontFamily: fonts.bodyMedium },
  saveBtn: { borderRadius: 16, height: 52, alignItems: 'center', justifyContent: 'center', marginTop: 4, marginBottom: 12 },
  // Chunky hard shadow (0 4px 0 grapeDeep). shadowColor is set inline from the theme.
  saveShadow: {
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  saveText: { color: '#fff', fontSize: 16, fontFamily: fonts.bodyBold },
});
