/**
 * Address book (ADR-0041). Reached from Settings.
 *
 * These addresses live in the NarraID substrate, encrypted under a key that
 * belongs to this person alone. Nobody at Lam Group can read them, and no
 * app can query "who lives at X" because the substrate deliberately has no
 * index that would answer it.
 *
 * Why they exist: so someone who loves you can send you a real thing without
 * ever being told where you live. They pay, you pick which address it goes
 * to, and the courier gets it once. That is the whole promise, and this
 * screen is where the person keeps their side of it.
 *
 * Deleting an address here is immediate. Anything already released to a
 * courier is out of our hands, which the footer says plainly rather than
 * implying a delete can un-ship a parcel.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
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
import * as Haptics from 'expo-haptics';
import {
  listAddresses,
  addAddress,
  removeAddress,
  isCommerceUnavailable,
  ADDRESS_LIMIT,
  type Address,
} from '../src/lib/commerce';
import { useTheme } from '../src/theme';
import { t } from '../src/lib/i18n';

export default function AddressesScreen() {
  const router = useRouter();
  const th = useTheme();
  const insets = useSafeAreaInsets();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await listAddresses();
      setAddresses(rows);
      setUnavailable(false);
    } catch (e) {
      // Flag off on the substrate is not an error, it is "not yet".
      if (isCommerceUnavailable(e)) setUnavailable(true);
      else Alert.alert(t('Could not load addresses'), t('Please try again in a moment.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onDelete = useCallback(
    (a: Address) => {
      Alert.alert(
        t('Remove this address?'),
        t('Gifts already on their way are not affected.'),
        [
          { text: t('Keep'), style: 'cancel' },
          {
            text: t('Remove'),
            style: 'destructive',
            onPress: async () => {
              try {
                await removeAddress(a.id);
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setAddresses((prev) => prev.filter((x) => x.id !== a.id));
              } catch {
                Alert.alert(t('Could not remove that address'), t('Please try again.'));
              }
            },
          },
        ],
      );
    },
    [],
  );

  const atLimit = addresses.length >= ADDRESS_LIMIT;

  return (
    <View style={[styles.root, { backgroundColor: th.bg, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => {
            if (router.canGoBack()) router.back();
          }}
          hitSlop={12}
        >
          <Text style={[styles.headerBack, { color: th.grape }]}>{t('Back')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Addresses')}</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.grape} />
        </View>
      ) : unavailable ? (
        <View style={styles.center}>
          <Text style={[styles.emptyTitle, { color: th.ink }]}>{t('Not open yet')}</Text>
          <Text style={[styles.emptyBody, { color: th.fg2 }]}>
            {t(
              'Sending and receiving real things is still being built. When it opens, this is where you will keep the addresses people can send to.',
            )}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={[styles.lede, { color: th.fg2 }]}>
            {t(
              'Only you can read these. When someone sends you something, you choose which address it goes to, and they are never shown it.',
            )}
          </Text>

          {addresses.length === 0 ? (
            <View style={[styles.card, { backgroundColor: th.surface, borderColor: th.border }]}>
              <Text style={[styles.emptyBody, { color: th.fg2 }]}>
                {t('No addresses saved yet.')}
              </Text>
            </View>
          ) : (
            addresses.map((a) => (
              <View
                key={a.id}
                style={[styles.card, { backgroundColor: th.surface, borderColor: th.border }]}
              >
                <View style={styles.cardHead}>
                  <Text style={[styles.cardLabel, { color: th.ink }]}>{a.label}</Text>
                  <TouchableOpacity onPress={() => onDelete(a)} hitSlop={10}>
                    <Text style={[styles.cardRemove, { color: th.coral }]}>{t('Remove')}</Text>
                  </TouchableOpacity>
                </View>
                <Text style={[styles.cardLine, { color: th.fg2 }]}>
                  {[a.content.line1, a.content.line2, a.content.city, a.content.postal_code]
                    .filter(Boolean)
                    .join(', ')}
                </Text>
                <Text style={[styles.cardCountry, { color: th.fg3 }]}>{a.country_code}</Text>
              </View>
            ))
          )}

          <TouchableOpacity
            disabled={atLimit}
            onPress={() => setComposerOpen(true)}
            style={[
              styles.addBtn,
              { backgroundColor: atLimit ? th.surfaceSunken : th.grape, opacity: atLimit ? 0.6 : 1 },
            ]}
          >
            <Text style={[styles.addBtnText, { color: atLimit ? th.fg3 : '#FFFFFF' }]}>
              {atLimit ? t('Address book is full') : t('Add an address')}
            </Text>
          </TouchableOpacity>

          <Text style={[styles.footnote, { color: th.fg3 }]}>
            {t(
              'If you ever delete your NarraNetwork account, these are destroyed with it. Not hidden, destroyed.',
            )}
          </Text>
        </ScrollView>
      )}

      <AddressComposer
        visible={composerOpen}
        onClose={() => setComposerOpen(false)}
        onSaved={(created) => {
          setComposerOpen(false);
          void load();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          return created;
        }}
      />
    </View>
  );
}

/** The add-an-address sheet. Only line1 and city are required. */
function AddressComposer({
  visible,
  onClose,
  onSaved,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: (created: { id: string }) => void;
}) {
  const th = useTheme();
  const [label, setLabel] = useState('');
  const [country, setCountry] = useState('CA');
  const [line1, setLine1] = useState('');
  const [line2, setLine2] = useState('');
  const [city, setCity] = useState('');
  const [postal, setPostal] = useState('');
  const [saving, setSaving] = useState(false);

  const canSave = label.trim().length > 0 && line1.trim().length > 0 && city.trim().length > 0;

  const save = useCallback(async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      const created = await addAddress({
        label: label.trim(),
        country_code: country.trim().toUpperCase(),
        content: {
          line1: line1.trim(),
          ...(line2.trim() ? { line2: line2.trim() } : {}),
          city: city.trim(),
          ...(postal.trim() ? { postal_code: postal.trim() } : {}),
        },
      });
      setLabel('');
      setLine1('');
      setLine2('');
      setCity('');
      setPostal('');
      onSaved(created);
    } catch (e) {
      const msg =
        e && typeof e === 'object' && 'code' in e && (e as { code?: string }).code === 'address_limit_reached'
          ? t('Your address book is full.')
          : t('Please check the address and try again.');
      Alert.alert(t('Could not save that address'), msg);
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, label, country, line1, line2, city, postal, onSaved]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: th.bg }}
      >
        <View style={styles.sheetHead}>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={[styles.sheetCancel, { color: th.fg2 }]}>{t('Cancel')}</Text>
          </Pressable>
          <Text style={[styles.sheetTitle, { color: th.ink }]}>{t('New address')}</Text>
          <Pressable onPress={save} disabled={!canSave || saving} hitSlop={10}>
            <Text
              style={[styles.sheetSave, { color: canSave && !saving ? th.grape : th.fg3 }]}
            >
              {saving ? t('Saving') : t('Save')}
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.sheetBody}>
          <Field label={t('Name it')} placeholder={t('Home')} value={label} onChange={setLabel} />
          <Field label={t('Street')} placeholder={t('123 Main Street')} value={line1} onChange={setLine1} />
          <Field label={t('Apartment or unit')} placeholder={t('Optional')} value={line2} onChange={setLine2} />
          <Field label={t('City')} placeholder={t('Edmonton')} value={city} onChange={setCity} />
          <Field label={t('Postal code')} placeholder={t('Optional')} value={postal} onChange={setPostal} />
          <Field label={t('Country')} placeholder="CA" value={country} onChange={setCountry} autoCapitalize="characters" />

          <Text style={[styles.footnote, { color: th.fg3 }]}>
            {t('This is encrypted before it is stored. Senders never see it.')}
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Field({
  label,
  placeholder,
  value,
  onChange,
  autoCapitalize,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  autoCapitalize?: 'none' | 'characters' | 'words' | 'sentences';
}) {
  const th = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: th.fg2 }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={th.fg3}
        autoCapitalize={autoCapitalize ?? 'words'}
        style={[
          styles.fieldInput,
          { backgroundColor: th.surface, borderColor: th.border, color: th.ink },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerBack: { fontSize: 16 },
  headerTitle: { fontSize: 17, fontWeight: '600' },
  headerSpacer: { width: 44 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  scroll: { paddingHorizontal: 16, paddingBottom: 48 },
  lede: { fontSize: 14, lineHeight: 20, marginBottom: 16 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, marginBottom: 10 },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardLabel: { fontSize: 16, fontWeight: '600' },
  cardRemove: { fontSize: 14 },
  cardLine: { fontSize: 14, marginTop: 4, lineHeight: 19 },
  cardCountry: { fontSize: 12, marginTop: 4 },
  addBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  addBtnText: { fontSize: 16, fontWeight: '600' },
  emptyTitle: { fontSize: 18, fontWeight: '600', marginBottom: 8, textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  footnote: { fontSize: 12, lineHeight: 17, marginTop: 20 },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  sheetCancel: { fontSize: 16 },
  sheetTitle: { fontSize: 17, fontWeight: '600' },
  sheetSave: { fontSize: 16, fontWeight: '600' },
  sheetBody: { paddingHorizontal: 16, paddingBottom: 40 },
  field: { marginBottom: 14 },
  fieldLabel: { fontSize: 13, marginBottom: 6 },
  fieldInput: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
});
