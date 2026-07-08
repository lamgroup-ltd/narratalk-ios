/**
 * First-run onboarding. Shown once when the user's profile has no language set.
 * Step 1: name + language (required, drives translation).
 * Step 2: nationality, city, birthday, gender, phone (optional but personalize the experience).
 *
 * On complete:
 * - Saves to NarraGraph via PUT /v1/profile/me + PATCH /v1/preferences.
 * - Sets the app UI language to the user's chosen language (req 4).
 * - Sets the default theme from gender: male->Business, female/unset->Blush (req 2).
 *
 * Visual: matched to the WEB OnboardingModal (apps/narratalk-web/src/components/OnboardingModal.tsx).
 * A centered card on a dark scrim, butterfly + title + subtitle header, ".ob-input" style fields
 * (surface-sunken fill, 2px border, grape on focus), inline picker fields for the web's native
 * <select>s (language / gender / birthday), and the chunky ".primary" grape button with its hard
 * "0 4px 0 grape-deep" offset. The LOGIC (save, locale, theme, step nav, validation, redirect) is
 * unchanged from the prior version.
 */
import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  Platform, KeyboardAvoidingView, Pressable, FlatList, Modal,
  TextInput, ActivityIndicator, useWindowDimensions,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApiToken } from '../src/lib/auth';
import { useSetTheme, genderTheme, useTheme, fonts, type Theme } from '../src/theme';
import { ButterflyMark } from '../src/components/icons';
import { setLocale, chatLangToLocale, t } from '../src/lib/i18n';
import { LANGUAGE_GROUPS, LANGUAGES } from '@narratalk/domain';
import { searchCountries } from '@narratalk/domain';

const BASE = 'https://narratalk.app';

// Genders: order + labels match the web (Prefer not to say first, "Female" / "Male"). Non-binary and
// Prefer-not-to-say are kept so non-binary / LGBTQ users are never forced into the binary; the value
// (female/male/nonbinary) drives the honorific/address logic, the label is only what is displayed.
const GENDERS = [
  { value: '', label: 'Prefer not to say' },
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'nonbinary', label: 'Non-binary' },
] as const;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const NOW_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 100 }, (_, i) => String(NOW_YEAR - i));
const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));

// ── Local icons (kept local to this screen; icons.tsx is off-limits) ──────────

/** Small check, drawn into the picker's selected-row badge. */
function CheckGlyph({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="m5 13 4 4L19 7" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Chevron used as the select-field affordance and the picker back button. */
function Chevron({ size = 18, color, dir = 'down' }: { size?: number; color: string; dir?: 'down' | 'left' }) {
  const d = dir === 'left' ? 'm15 6-6 6 6 6' : 'm6 9 6 6 6-6';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={d} stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// ── ob-input field (mirrors .ob-input in design.css) ──────────────────────────
// surface-sunken fill, 2px border, radius 14, padding 12/14, ink text; grape
// border + surface fill on focus.
function ObInput({
  value, onChangeText, placeholder, onFocus, onBlur,
  keyboardType, maxLength, autoCapitalize, autoCorrect, inputMode, style, textStyle,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  keyboardType?: React.ComponentProps<typeof TextInput>['keyboardType'];
  maxLength?: number;
  autoCapitalize?: React.ComponentProps<typeof TextInput>['autoCapitalize'];
  autoCorrect?: boolean;
  inputMode?: React.ComponentProps<typeof TextInput>['inputMode'];
  style?: object;
  textStyle?: object;
}) {
  const thm = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={thm.fg3}
      keyboardType={keyboardType}
      maxLength={maxLength}
      autoCapitalize={autoCapitalize}
      autoCorrect={autoCorrect}
      inputMode={inputMode}
      onFocus={() => { setFocused(true); onFocus?.(); }}
      onBlur={() => { setFocused(false); onBlur?.(); }}
      style={[
        obStyles.input,
        {
          color: thm.ink,
          backgroundColor: focused ? thm.surface : thm.surfaceSunken,
          borderColor: focused ? thm.grape : thm.border,
        },
        style,
        textStyle,
      ]}
    />
  );
}

// A tappable field shaped like .ob-input, standing in for a native <select>.
function ObSelect({
  label, placeholder, onPress, thm, style,
}: {
  label: string;
  placeholder: boolean;
  onPress: () => void;
  thm: Theme;
  style?: object;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        obStyles.input,
        obStyles.selectRow,
        { backgroundColor: thm.surfaceSunken, borderColor: thm.border },
        pressed && { opacity: 0.7 },
        style,
      ]}
    >
      <Text numberOfLines={1} style={[obStyles.selectText, { color: placeholder ? thm.fg3 : thm.ink }]}>
        {label}
      </Text>
      <Chevron color={thm.fg3} size={18} />
    </Pressable>
  );
}

const obStyles = StyleSheet.create({
  // .ob-input: padding 12/14, radius 14, 2px border, font 15.
  input: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 2,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontFamily: fonts.body,
    fontSize: 15,
  },
  selectRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  selectText: { flex: 1, fontFamily: fonts.body, fontSize: 15, paddingRight: 8 },
});

// ── .primary button (grape, hard 0 4px 0 grape-deep offset) ───────────────────
function PrimaryBtn({
  label, onPress, disabled, loading, style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: object;
}) {
  const thm = useTheme();
  const off = !!disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        primaryStyles.btn,
        {
          backgroundColor: thm.grape,
          // Chunky hard offset: 0 4px 0 grape-deep (RN: offset {0,4}, radius 0, opacity 1).
          shadowColor: thm.grapeDeep,
          shadowOffset: { width: 0, height: pressed ? 1 : 4 },
          shadowOpacity: 1,
          shadowRadius: 0,
          elevation: pressed ? 1 : 4,
        },
        pressed && !off && primaryStyles.pressed,
        off && primaryStyles.off,
        style,
      ]}
    >
      {loading
        ? <ActivityIndicator color="#fff" />
        : <Text style={primaryStyles.label}>{label}</Text>}
    </Pressable>
  );
}

const primaryStyles = StyleSheet.create({
  // .primary: padding 14, radius 16, font 16 bold, white text.
  btn: {
    width: '100%',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
  },
  label: { fontFamily: fonts.bodyBold, color: '#fff', fontSize: 16 },
  pressed: { transform: [{ translateY: 2 }] },
  off: { opacity: 0.5 },
});

// ── Reusable bottom-sheet option picker (for the web's <select> fields) ───────
function OptionSheet<T extends string>({
  visible, title, options, selected, onSelect, onClose, thm,
}: {
  visible: boolean;
  title: string;
  options: Array<{ value: T; label: string }>;
  selected: T;
  onSelect: (v: T) => void;
  onClose: () => void;
  thm: Theme;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={[sheet.scrim, { backgroundColor: 'rgba(46,39,64,.55)' }]} onPress={onClose}>
        <Pressable
          style={[sheet.card, { backgroundColor: thm.surface, paddingBottom: insets.bottom + 12, maxHeight: '70%' }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={sheet.header}>
            <Text style={[sheet.title, { color: thm.ink }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} style={[sheet.close, { backgroundColor: thm.surfaceSunken }]}>
              <Chevron dir="down" color={thm.fg2} size={18} />
            </Pressable>
          </View>
          <FlatList
            data={options}
            keyExtractor={(o) => o.value || '__unset__'}
            showsVerticalScrollIndicator={false}
            renderItem={({ item }) => {
              const active = item.value === selected;
              return (
                <Pressable
                  onPress={() => { onSelect(item.value); onClose(); }}
                  style={({ pressed }) => [
                    sheet.row,
                    { backgroundColor: active ? thm.grapeSoft : 'transparent' },
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text style={[sheet.rowText, { color: thm.ink, fontFamily: active ? fonts.bodyBold : fonts.bodyMedium }]}>
                    {item.label}
                  </Text>
                  {active ? (
                    <View style={[sheet.badge, { backgroundColor: thm.grape }]}>
                      <CheckGlyph color="#fff" />
                    </View>
                  ) : null}
                </Pressable>
              );
            }}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const sheet = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  card: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 14 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { fontFamily: fonts.displaySemiBold, fontSize: 18 },
  close: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, paddingHorizontal: 12, borderRadius: 12 },
  rowText: { fontSize: 15, flex: 1, paddingRight: 10 },
  badge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});

export default function Onboarding() {
  const router = useRouter();
  const getToken = useApiToken();
  const setTheme = useSetTheme();
  const thm = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();

  const [step, setStep] = useState<1 | 2>(1);

  // Step 1 fields
  const [displayName, setDisplayName] = useState('');
  const [language, setLanguage] = useState('en');
  const [showLangPicker, setShowLangPicker] = useState(false);

  // Step 2 fields
  const [gender, setGender] = useState('');
  const [genderOpen, setGenderOpen] = useState(false);
  const [countryQuery, setCountryQuery] = useState('');
  const [country, setCountry] = useState('');
  const [countryOpen, setCountryOpen] = useState(false);
  const [city, setCity] = useState('');
  const [bMonth, setBMonth] = useState('');
  const [bDay, setBDay] = useState('');
  const [bYear, setBYear] = useState('');
  const [showBirthYear, setShowBirthYear] = useState(true);
  const [bField, setBField] = useState<null | 'month' | 'day' | 'year'>(null);
  const [phoneDial, setPhoneDial] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const countryMatches = searchCountries(countryQuery);

  const selectedLang = LANGUAGES.find((l) => l.code === language);
  const genderLabel = GENDERS.find((g) => g.value === gender)?.label ?? '';

  const save = useCallback(async (finishing: boolean) => {
    if (busy) return;
    const name = displayName.trim();
    if (!name) { setError(t('Please enter your name.')); return; }
    setBusy(true);
    setError('');
    try {
      const bearer = await getToken();
      const nationality = (country || countryQuery).trim();
      const birthDate =
        bYear && bMonth && bDay
          ? `${bYear}-${bMonth.padStart(2, '0')}-${bDay.padStart(2, '0')}`
          : undefined;
      const num = phoneNumber.trim();
      const phone = num ? `${phoneDial.trim()} ${num}`.trim() : undefined;

      await fetch(`${BASE}/v1/profile/me`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          displayName: name,
          ...(language ? { languagesNative: [language] } : {}),
          location: { city: city.trim(), country: nationality },
          ...(birthDate ? { birthDate } : {}),
          showBirthYear,
          ...(gender ? { gender } : {}),
          ...(phone ? { phone } : {}),
        }),
      });

      if (language) {
        await fetch(`${BASE}/v1/preferences`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
          body: JSON.stringify({ preferredLanguage: language, autoTranslate: true }),
        });
        // Apply app UI language immediately (req 4).
        setLocale(chatLangToLocale(language));
      }

      if (finishing) {
        // Apply theme from gender (req 2).
        if (gender) setTheme(genderTheme(gender));
        router.replace('/(tabs)/chats');
      }
    } catch (err: unknown) {
      setError((err as Error)?.message || t('Save failed. Please try again.'));
    } finally {
      setBusy(false);
    }
  }, [busy, displayName, language, gender, country, countryQuery, city, bYear, bMonth, bDay, showBirthYear, phoneDial, phoneNumber, getToken, setTheme, router]);

  const monthLabel = bMonth ? t(MONTHS[Number(bMonth) - 1]) : '';

  // --- Language picker (full-screen overlay, grouped list) ---
  if (showLangPicker) {
    return (
      <View style={[styles.pickerRoot, { backgroundColor: thm.bg }]}>
        <View style={[styles.pickerHeader, { paddingTop: insets.top + 12, borderBottomColor: thm.border }]}>
          <Pressable
            onPress={() => setShowLangPicker(false)}
            hitSlop={10}
            style={({ pressed }) => [styles.pickerBackBtn, { backgroundColor: thm.surfaceSunken }, pressed && { opacity: 0.7 }]}
            accessibilityLabel={t('Back')}
          >
            <Chevron dir="left" color={thm.ink} size={20} />
          </Pressable>
          <Text style={[styles.pickerTitle, { color: thm.ink }]}>{t('Choose your language')}</Text>
        </View>
        <FlatList
          data={LANGUAGE_GROUPS}
          keyExtractor={(g: typeof LANGUAGE_GROUPS[0]) => g.group}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24 }}
          showsVerticalScrollIndicator={false}
          renderItem={({ item: grp }: { item: typeof LANGUAGE_GROUPS[0] }) => (
            <View>
              <Text style={[styles.langGroup, { color: thm.fg3 }]}>{grp.group}</Text>
              {grp.options.map((opt: typeof LANGUAGE_GROUPS[0]['options'][0]) => {
                const active = language === opt.code;
                return (
                  <Pressable
                    key={opt.code}
                    onPress={() => { setLanguage(opt.code); setShowLangPicker(false); }}
                    style={({ pressed }) => [
                      styles.langCard,
                      {
                        backgroundColor: active ? thm.grapeSoft : thm.surface,
                        borderColor: active ? thm.grape : thm.border,
                      },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Text style={[styles.langLabel, { color: thm.ink, fontFamily: active ? fonts.bodyBold : fonts.bodyMedium }]}>
                      {opt.label}
                    </Text>
                    {active ? (
                      <View style={[styles.checkBadge, { backgroundColor: thm.grape }]}>
                        <CheckGlyph color="#fff" />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}
        />
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: 'rgba(46,39,64,.55)' }]}>
      <KeyboardAvoidingView
        style={styles.center}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Centered card on the scrim, mirroring the web modal. */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: thm.surface,
              marginTop: insets.top + 12,
              marginBottom: insets.bottom + 12,
              maxHeight: winH - insets.top - insets.bottom - 24,
            },
          ]}
        >
          <ScrollView
            contentContainerStyle={styles.cardScroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Header: butterfly + title + subtitle, centered. */}
            <View style={styles.headerBlock}>
              <ButterflyMark size={40} />
              <Text style={[styles.title, { color: thm.ink }]}>
                {step === 1 ? t('Welcome to NarraTalk') : t('A few optional details')}
              </Text>
              <Text style={[styles.subtitle, { color: thm.fg2 }]}>
                {step === 1
                  ? t('Set the language you chat in. Everyone reads in theirs.')
                  : t('These help your messages translate naturally and let friends celebrate your day. Skip anything.')}
              </Text>
            </View>

            {error ? (
              <View style={[styles.errorBox, { backgroundColor: thm.coralSoft }]}>
                <Text style={[styles.errorText, { color: thm.coral }]}>{error}</Text>
              </View>
            ) : null}

            {step === 1 ? (
              <View style={styles.form}>
                <Field label={t('Your name')} thm={thm}>
                  <ObInput
                    value={displayName}
                    onChangeText={setDisplayName}
                    placeholder={t('What should we call you?')}
                    autoCapitalize="words"
                  />
                </Field>

                <Field label={t('Language you chat in')} thm={thm}>
                  <ObSelect
                    label={selectedLang?.label ?? t('Select language')}
                    placeholder={!selectedLang}
                    onPress={() => setShowLangPicker(true)}
                    thm={thm}
                  />
                </Field>

                <PrimaryBtn
                  label={`${t('Continue')}  →`}
                  onPress={() => setStep(2)}
                  disabled={!displayName.trim()}
                />
              </View>
            ) : (
              <View style={styles.form}>
                {/* Nationality */}
                <View style={{ zIndex: 5 }}>
                  <Field label={t('Nationality')} thm={thm}>
                    <ObInput
                      value={countryQuery}
                      onChangeText={(v) => { setCountryQuery(v); setCountry(''); setCountryOpen(true); }}
                      onFocus={() => setCountryOpen(true)}
                      onBlur={() => setTimeout(() => setCountryOpen(false), 150)}
                      placeholder={t('Start typing, e.g. Viet…')}
                      autoCorrect={false}
                    />
                    {countryOpen && countryMatches.length > 0 ? (
                      <View style={[styles.dropdown, { backgroundColor: thm.surface, borderColor: thm.border }]}>
                        {countryMatches.slice(0, 6).map((c) => (
                          <Pressable
                            key={c.code}
                            onPress={() => { setCountry(c.name); setCountryQuery(c.name); if (!phoneDial) setPhoneDial(c.dial); setCountryOpen(false); }}
                            style={({ pressed }) => [styles.dropdownRow, { borderBottomColor: thm.border, opacity: pressed ? 0.7 : 1 }]}
                          >
                            <Text style={[styles.dropdownName, { color: thm.ink }]}>{c.name}</Text>
                            <Text style={[styles.dropdownDial, { color: thm.fg3 }]}>{c.dial}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </Field>
                </View>

                {/* City */}
                <Field label={t('City')} thm={thm}>
                  <ObInput
                    value={city}
                    onChangeText={setCity}
                    placeholder={t('e.g. Edmonton')}
                    autoCapitalize="words"
                  />
                </Field>

                {/* Birthday: three selects + show-year checkbox (mirrors the web). */}
                <Field label={t('Birthday')} thm={thm}>
                  <View style={styles.bdayRow}>
                    <ObSelect
                      label={monthLabel || t('Month')}
                      placeholder={!bMonth}
                      onPress={() => setBField('month')}
                      thm={thm}
                      style={styles.bdayCell}
                    />
                    <ObSelect
                      label={bDay || t('Day')}
                      placeholder={!bDay}
                      onPress={() => setBField('day')}
                      thm={thm}
                      style={styles.bdayCell}
                    />
                    <ObSelect
                      label={bYear || t('Year')}
                      placeholder={!bYear}
                      onPress={() => setBField('year')}
                      thm={thm}
                      style={styles.bdayCell}
                    />
                  </View>
                  <Pressable
                    onPress={() => setShowBirthYear((v) => !v)}
                    hitSlop={6}
                    style={({ pressed }) => [styles.checkRow, pressed && { opacity: 0.7 }]}
                  >
                    <View style={[styles.checkbox, { borderColor: showBirthYear ? thm.grape : thm.border, backgroundColor: showBirthYear ? thm.grape : 'transparent' }]}>
                      {showBirthYear ? <CheckGlyph size={12} color="#fff" /> : null}
                    </View>
                    <Text style={[styles.checkLabel, { color: thm.fg2 }]}>{t('Show my birth year on my profile')}</Text>
                  </Pressable>
                </Field>

                {/* Gender */}
                <Field label={t('Gender')} thm={thm}>
                  <ObSelect
                    label={t(genderLabel)}
                    placeholder={false}
                    onPress={() => setGenderOpen(true)}
                    thm={thm}
                  />
                  <Text style={[styles.hint, { color: thm.fg3 }]}>
                    {t('Used only to address you correctly in languages with honorifics (anh/em, etc.).')}
                  </Text>
                </Field>

                {/* Phone */}
                <Field label={t('Phone number')} thm={thm}>
                  <View style={styles.phoneRow}>
                    <ObInput
                      value={phoneDial}
                      onChangeText={(v) => setPhoneDial(v.replace(/[^\d+]/g, ''))}
                      placeholder="+1"
                      keyboardType="phone-pad"
                      inputMode="tel"
                      style={styles.dialCell}
                      textStyle={{ textAlign: 'center' }}
                    />
                    <ObInput
                      value={phoneNumber}
                      onChangeText={(v) => setPhoneNumber(v.replace(/[^\d ]/g, ''))}
                      placeholder={t('Phone number')}
                      keyboardType="phone-pad"
                      inputMode="tel"
                      style={styles.phoneCell}
                    />
                  </View>
                  <Text style={[styles.hint, { color: thm.fg3 }]}>
                    {t('Include your area code. Picking a nationality fills it in. Used for account recovery later; never shown to others.')}
                  </Text>
                </Field>

                {/* Actions: Skip (text) + Start chatting (.primary), side by side. */}
                <View style={styles.actionRow}>
                  <Pressable
                    style={styles.skipBtn}
                    onPress={() => void save(true)}
                    disabled={busy}
                    hitSlop={6}
                  >
                    <Text style={[styles.skipText, { color: thm.fg2 }]}>{t('Skip for now')}</Text>
                  </Pressable>
                  <PrimaryBtn
                    label={busy ? t('Saving…') : t('Start chatting')}
                    onPress={() => void save(true)}
                    loading={busy}
                    disabled={busy}
                    style={styles.actionPrimary}
                  />
                </View>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>

      {/* Gender select sheet */}
      <OptionSheet
        visible={genderOpen}
        title={t('Gender')}
        options={GENDERS.map((g) => ({ value: g.value, label: t(g.label) }))}
        selected={gender}
        onSelect={(v) => setGender(v)}
        onClose={() => setGenderOpen(false)}
        thm={thm}
      />

      {/* Birthday month / day / year sheets */}
      <OptionSheet
        visible={bField === 'month'}
        title={t('Month')}
        options={MONTHS.map((m, i) => ({ value: String(i + 1), label: t(m) }))}
        selected={bMonth}
        onSelect={(v) => setBMonth(v)}
        onClose={() => setBField(null)}
        thm={thm}
      />
      <OptionSheet
        visible={bField === 'day'}
        title={t('Day')}
        options={DAYS.map((d) => ({ value: d, label: d }))}
        selected={bDay}
        onSelect={(v) => setBDay(v)}
        onClose={() => setBField(null)}
        thm={thm}
      />
      <OptionSheet
        visible={bField === 'year'}
        title={t('Year')}
        options={YEARS.map((y) => ({ value: y, label: y }))}
        selected={bYear}
        onSelect={(v) => setBYear(v)}
        onClose={() => setBField(null)}
        thm={thm}
      />
    </View>
  );
}

// Field label (mirrors the web's <Field>: 13px bold ink, 6px gap).
function Field({ label, children, thm }: { label: string; children: React.ReactNode; thm: Theme }) {
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: thm.ink }]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },

  // Modal card (web: max-w-md, rounded 24, surface, p-5).
  card: { width: '100%', maxWidth: 440, borderRadius: 24, overflow: 'hidden' },
  cardScroll: { padding: 20 },

  headerBlock: { alignItems: 'center', marginBottom: 16 },
  title: { fontFamily: fonts.displaySemiBold, fontSize: 21, marginTop: 6, textAlign: 'center' },
  subtitle: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, marginTop: 4, textAlign: 'center' },

  errorBox: { borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 12 },
  errorText: { fontFamily: fonts.bodyMedium, fontSize: 12, lineHeight: 17 },

  // Web uses space-y-3 (12px) between fields.
  form: { gap: 12 },
  field: { gap: 6 },
  label: { fontFamily: fonts.bodyBold, fontSize: 13 },
  hint: { fontFamily: fonts.body, fontSize: 11, lineHeight: 15, marginTop: 2 },

  // Birthday three-up grid + show-year checkbox.
  bdayRow: { flexDirection: 'row', gap: 8 },
  bdayCell: { flex: 1, width: undefined },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  checkbox: { width: 18, height: 18, borderRadius: 5, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkLabel: { fontFamily: fonts.body, fontSize: 12, flex: 1 },

  // Phone row (dial + number).
  phoneRow: { flexDirection: 'row', gap: 8 },
  dialCell: { width: 86 },
  phoneCell: { flex: 1, width: undefined },

  // Country typeahead dropdown.
  dropdown: { borderWidth: 1, borderRadius: 12, marginTop: 4, overflow: 'hidden' },
  dropdownRow: { flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  dropdownName: { fontFamily: fonts.bodyMedium, fontSize: 14 },
  dropdownDial: { fontFamily: fonts.body, fontSize: 12 },

  // Actions row (Skip + Start chatting).
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  skipBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  skipText: { fontFamily: fonts.bodySemiBold, fontSize: 14 },
  actionPrimary: { flex: 1, width: undefined },

  // Language picker overlay.
  pickerRoot: { flex: 1 },
  pickerHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  pickerBackBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  pickerTitle: { fontFamily: fonts.displaySemiBold, fontSize: 19, flex: 1 },
  langGroup: { fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 1, paddingTop: 18, paddingBottom: 8, paddingHorizontal: 4, textTransform: 'uppercase' },
  langCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 54, borderRadius: 14, borderWidth: 2, paddingHorizontal: 16, paddingVertical: 12, marginBottom: 10,
  },
  langLabel: { fontSize: 15, flex: 1, paddingRight: 10 },
  checkBadge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
