/**
 * Wedding-day crew group creator for NarraTalk mobile.
 *
 * NarraGraph composes the right people for a wedding (couple, families, the
 * vendor team, the planner) and the backend creates a group conversation from
 * that composition. This screen is the thin entry point: you give it a Wedding
 * ID (and an optional group title), it calls api.weddingAutoCreate, and on
 * success it drops you straight into the new group.
 *
 * The Wedding ID input carries a note that it will auto-fill from your weddings
 * once NarraWedding is connected; for now it is entered by hand.
 *
 * Design: matches the app's design system (Fredoka + Manrope, blush palette,
 * indigo-tinted soft shadows). The header / back button and the field / button
 * shapes mirror app/settings.tsx.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useApiToken } from '../src/lib/auth';
import { api } from '../src/lib/api';
import { useTheme, fonts, radii, shadows } from '../src/theme';
import { t } from '../src/lib/i18n';

export default function WeddingGroupScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  // Group Events can cover different occasions. "Wedding day" is the only event topic for now, so the
  // Topic field is static; it becomes a real picker (and gets back its state) once more topics exist.
  const [weddingId, setWeddingId] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // On success we briefly show the crew size before navigating into the group.
  const [memberCount, setMemberCount] = useState<number | null>(null);

  const trimmedId = weddingId.trim();
  const canSubmit = trimmedId.length > 0 && !busy;

  const create = useCallback(async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setMemberCount(null);
    try {
      const tok = await getToken();
      const res = await api.weddingAutoCreate(tok, {
        weddingId: trimmedId,
        ...(title.trim() ? { title: title.trim() } : {}),
      });
      setMemberCount(res.composition.memberCount);
      // Replace so the back button returns to chats, not this form.
      router.replace(`/conversation/${res.conversation.id}` as never);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      // The backend returns 404 no_crew_found_for_wedding when NarraGraph has no
      // crew composed for that wedding yet.
      if (msg.includes('no_crew_found_for_wedding') || msg.includes(' 404')) {
        setError(t('No crew found for that wedding yet.'));
      } else {
        setError(t('Could not create the group. Please try again.'));
      }
      setBusy(false);
    }
  }, [canSubmit, getToken, trimmedId, title, router]);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: th.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header: surface bg, 1px bottom border, safe-area top. Mirrors settings.tsx. */}
      <View style={[styles.header, { backgroundColor: th.surface, borderBottomColor: th.border, paddingTop: insets.top + 14 }]}>
        <TouchableOpacity
          onPress={() => { if (router.canGoBack()) router.back(); }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.backBtn}
          accessibilityLabel={t('Back')}
        >
          <ChevronLeft color={th.ink} size={22} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Group Events')}</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Mascot lockup + explainer */}
        <View style={styles.hero}>
          <View style={[styles.heroGlyph, { backgroundColor: th.grapeSoft }]}>
            <RingsGlyph color={th.grape} size={34} />
          </View>
          <Text style={[styles.explainer, { color: th.fg2 }]}>
            {t('Pull together everyone for the big day. We compose the crew (the couple, families, and your vendor team) and start the group for you.')}
          </Text>
        </View>

        {/* Topic: a plain select field, matching the Wedding ID / Group title inputs below (no pill, no
            selected-card). One event type for now; the chevron signals it becomes a real picker once
            more event topics exist. */}
        <Text style={[styles.fieldLabel, { color: th.ink }]}>{t('Topic')}</Text>
        <TouchableOpacity
          onPress={() => {}}
          activeOpacity={0.7}
          style={[styles.input, styles.topicSelect, { borderColor: th.border, backgroundColor: th.surface }]}
        >
          <Text style={[styles.topicSelectText, { color: th.ink }]}>{t('Wedding day')}</Text>
          <ChevronDown color={th.fg3} size={18} />
        </TouchableOpacity>

        {/* Wedding ID */}
        <Text style={[styles.fieldLabel, { color: th.ink, marginTop: 18 }]}>{t('Wedding ID')}</Text>
        <TextInput
          value={weddingId}
          onChangeText={setWeddingId}
          placeholder={t('Paste the wedding ID')}
          placeholderTextColor={th.fg3}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          style={[styles.input, { borderColor: th.border, color: th.ink, backgroundColor: th.surface }]}
        />
        <Text style={[styles.fieldNote, { color: th.fg3 }]}>
          {t('This will auto-fill from your weddings once NarraWedding is connected.')}
        </Text>

        {/* Optional title */}
        <Text style={[styles.fieldLabel, { color: th.ink, marginTop: 18 }]}>{t('Group title (optional)')}</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder={t('Wedding day')}
          placeholderTextColor={th.fg3}
          autoCorrect={false}
          editable={!busy}
          style={[styles.input, { borderColor: th.border, color: th.ink, backgroundColor: th.surface }]}
        />

        {/* Error */}
        {error ? (
          <View style={[styles.errorBanner, { backgroundColor: th.coralSoft, borderColor: th.coral }]}>
            <Text style={[styles.errorText, { color: th.coral }]}>{error}</Text>
          </View>
        ) : null}

        {/* Success crew-size note (shown briefly before navigation) */}
        {memberCount !== null && !error ? (
          <Text style={[styles.successNote, { color: th.fg2 }]}>
            {t('Crew composed')} {'·'} {memberCount} {memberCount === 1 ? t('person') : t('people')}
          </Text>
        ) : null}

        {/* Create */}
        <TouchableOpacity
          onPress={() => void create()}
          disabled={!canSubmit}
          style={[styles.createBtn, { backgroundColor: canSubmit ? th.grape : th.fg4 }, canSubmit ? shadows.sm : null]}
          activeOpacity={0.85}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.createBtnText}>{t('Create group')}</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------
// Inline SVG icons (no native dep, matching the app's inline-SVG convention)
// ---------------------------------------------------------------------------

function ChevronLeft({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M15 18 9 12l6-6" />
    </Svg>
  );
}

/** Down chevron for the Topic select field. */
function ChevronDown({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

/** Two interlocking rings (wedding). */
function RingsGlyph({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 14.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z" />
      <Path d="M15 18.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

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

  scroll: { paddingTop: 20, paddingHorizontal: 16 },

  // Hero: mascot-palette glyph + explainer line.
  hero: { alignItems: 'center', gap: 14, marginBottom: 24 },
  heroGlyph: { width: 72, height: 72, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  explainer: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', lineHeight: 20, paddingHorizontal: 8 },

  // Topic: a plain select field that matches the inputs (no pill, no selected-card). Layers row layout
  // onto styles.input so the border/padding/shape are identical to the Wedding ID / Group title fields.
  topicSelect: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topicSelectText: { fontSize: 15, fontFamily: fonts.bodyMedium },

  // Fields. Rounded bordered inputs on the surface, matching the delete-account modal input.
  fieldLabel: { fontSize: 12.5, fontFamily: fonts.bodySemiBold, marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: fonts.bodyMedium,
  },
  fieldNote: { fontSize: 12, fontFamily: fonts.body, lineHeight: 17, marginTop: 8 },

  // Error banner. Mirrors settings.tsx.
  errorBanner: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 11, marginTop: 18 },
  errorText: { fontSize: 13, fontFamily: fonts.bodyMedium },

  successNote: { fontSize: 13, fontFamily: fonts.bodyMedium, textAlign: 'center', marginTop: 18 },

  // Create button. Filled grape primary, full width.
  createBtn: {
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
  },
  createBtnText: { color: '#fff', fontSize: 15, fontFamily: fonts.bodyBold },
});
