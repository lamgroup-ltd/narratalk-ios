/**
 * RelationshipPicker (mobile): the "Set relationship" sheet.
 *
 * Husband / Wife / Boyfriend / Girlfriend (mutual: the other person confirms) and Interested
 * (private: only you can see it). Mirrors the web RelationshipSheet in ConversationActionsMenu.tsx.
 * Persistence runs through the stub seam (src/lib/relationships) until NarraGraph ships the contract
 * (docs/NarraTalk_to_NarraGraph_Relationship_Request_v1.txt).
 */
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import {
  RELATIONSHIP_CHOICES,
  RELATIONSHIP_GROUP_LABELS,
  RELATIONSHIP_GROUP_ORDER,
  type RelationshipChoice,
} from '@narratalk/domain';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';
import { applyRelationshipChoice, type RelationshipApplyState } from '../lib/relationships';

export function RelationshipPicker({
  visible,
  bearer,
  otherIdentityId,
  onClose,
}: {
  visible: boolean;
  bearer: string;
  otherIdentityId: string;
  onClose: () => void;
}): React.ReactElement | null {
  const theme = useTheme();
  const [applied, setApplied] = useState<{ choice: RelationshipChoice; state: RelationshipApplyState } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!visible) return null;

  const pick = async (choice: RelationshipChoice): Promise<void> => {
    setBusy(choice.key);
    setError(null);
    try {
      const state = await applyRelationshipChoice(bearer, otherIdentityId, choice);
      setApplied({ choice, state });
    } catch {
      setError(t('Could not save that just now. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const close = (): void => {
    setApplied(null);
    setBusy(null);
    setQuery('');
    setError(null);
    onClose();
  };

  const q = query.trim().toLowerCase();
  const matches = (c: RelationshipChoice): boolean =>
    q === '' || t(c.label).toLowerCase().includes(q) || c.label.toLowerCase().includes(q);
  const noMatches = RELATIONSHIP_CHOICES.filter(matches).length === 0;

  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <TouchableWithoutFeedback onPress={close}>
        <View style={styles.overlay}>
          <TouchableWithoutFeedback>
            <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.title, { color: theme.ink }]}>{t('Set relationship')}</Text>

              {applied ? (
                <View style={styles.donePane}>
                  <Text style={styles.doneEmoji}>{applied.choice.emoji}</Text>
                  <Text style={[styles.doneLabel, { color: theme.ink }]}>{t(applied.choice.label)}</Text>
                  <Text style={[styles.doneNote, { color: theme.fg3 }]}>
                    {applied.state === 'pending'
                      ? t('Sent. It becomes official once they confirm.')
                      : t('Saved privately. Only you can see this.')}
                  </Text>
                  <TouchableOpacity onPress={close} style={[styles.doneBtn, { backgroundColor: theme.sun }]} activeOpacity={0.85}>
                    <Text style={[styles.doneBtnText, { color: theme.ink }]}>{t('Done')}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <Text style={[styles.subtitle, { color: theme.fg3 }]}>{t('How are you two connected?')}</Text>
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t('Search relationships')}
                    placeholderTextColor={theme.fg3}
                    autoCapitalize="none"
                    style={[styles.search, { borderColor: theme.border, color: theme.ink }]}
                  />
                  <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
                    {RELATIONSHIP_GROUP_ORDER.map((group) => {
                      const items = RELATIONSHIP_CHOICES.filter((c) => c.group === group && matches(c));
                      if (items.length === 0) return null;
                      return (
                        <View key={group}>
                          <Text style={[styles.section, { color: theme.fg3 }]}>
                            {t(RELATIONSHIP_GROUP_LABELS[group])}
                          </Text>
                          {items.map((c) => (
                            <TouchableOpacity
                              key={c.key}
                              style={[styles.row, { borderColor: theme.border }]}
                              onPress={() => void pick(c)}
                              disabled={!!busy}
                              activeOpacity={0.75}
                            >
                              <Text style={styles.rowEmoji}>{c.emoji}</Text>
                              <View style={styles.rowText}>
                                <Text style={[styles.rowLabel, { color: theme.ink }]}>{t(c.label)}</Text>
                                <Text style={[styles.rowNote, { color: theme.fg3 }]}>
                                  {c.kind === 'private'
                                    ? t('Looking to date, only you can see this')
                                    : t('They confirm')}
                                </Text>
                              </View>
                              {busy === c.key ? <ActivityIndicator size="small" color={theme.fg3} /> : null}
                            </TouchableOpacity>
                          ))}
                        </View>
                      );
                    })}
                    {noMatches ? <Text style={[styles.rowNote, { color: theme.fg3 }]}>{t('No matches')}</Text> : null}
                  </ScrollView>
                  {error ? <Text style={styles.errorText}>{error}</Text> : null}
                  <Text style={[styles.footnote, { color: theme.fg3 }]}>
                    {t('Named relationships are mutual (the other person confirms). Interested is private to you.')}
                  </Text>
                </>
              )}
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 380, borderRadius: 20, borderWidth: 1, padding: 18 },
  title: { fontSize: 17, fontWeight: '700', marginBottom: 4 },
  subtitle: { fontSize: 12, marginBottom: 12 },
  search: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, marginBottom: 12 },
  scroll: { maxHeight: 420 },
  section: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4, marginBottom: 6 },
  errorText: { fontSize: 12, marginTop: 6, color: '#dc2626' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 8,
  },
  rowEmoji: { fontSize: 20 },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontSize: 15, fontWeight: '600' },
  rowNote: { fontSize: 11, marginTop: 1 },
  footnote: { fontSize: 10, marginTop: 6, lineHeight: 14 },
  donePane: { alignItems: 'center', paddingVertical: 8 },
  doneEmoji: { fontSize: 34, marginBottom: 6 },
  doneLabel: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  doneNote: { fontSize: 12, textAlign: 'center', marginBottom: 16 },
  doneBtn: { borderRadius: 999, paddingHorizontal: 22, paddingVertical: 10 },
  doneBtnText: { fontSize: 14, fontWeight: '700' },
});
