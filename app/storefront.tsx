/**
 * Storefront: send someone a real thing (ADR-0040, sender side).
 *
 * The premise this screen exists for: your mother is nine thousand
 * kilometres away and it is nine at night there. You cannot bring her
 * dinner. You can buy it and have it arrive at her door, and she decides
 * where her door is without you ever being told.
 *
 * CHECKOUT IS A MOCK right now. No money moves. The banner says so in the
 * clearest words available, because a payment screen that looks real and
 * is not real is the single most dishonest thing this app could do. When
 * Stripe Connect is wired, src/lib/storefront.ts swaps one line and the
 * banner comes out.
 *
 * What the sender sees after paying: "waiting for them to choose where it
 * goes". Never an address. That is enforced in the data shape, not here.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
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
  backend,
  formatMinor,
  sendFailureOf,
  statusLabel,
  type StorefrontItem,
  type SentGift,
} from '../src/lib/storefront';
import { api, type ChatProfileDto } from '../src/lib/api';
import { useApiToken } from '../src/lib/auth';
import { useTheme } from '../src/theme';
import { t } from '../src/lib/i18n';

export default function StorefrontScreen() {
  const router = useRouter();
  const th = useTheme();
  const insets = useSafeAreaInsets();

  const [items, setItems] = useState<StorefrontItem[]>([]);
  const [sent, setSent] = useState<SentGift[]>([]);
  const [loading, setLoading] = useState(true);
  const [composing, setComposing] = useState<StorefrontItem | null>(null);

  const load = useCallback(async () => {
    try {
      const [i, s] = await Promise.all([backend.listItems(), backend.listSentGifts()]);
      setItems(i);
      setSent(s);
    } catch {
      Alert.alert(t('Could not load the shop'), t('Please try again in a moment.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Send something')}</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.grape} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          {backend.isMock && (
            <View style={[styles.mockBanner, { backgroundColor: th.coralSoft, borderColor: th.coral }]}>
              <Text style={[styles.mockTitle, { color: th.coral }]}>{t('Practice mode')}</Text>
              <Text style={[styles.mockBody, { color: th.coral }]}>
                {t(
                  'Nothing here charges you and nothing gets delivered. This is the real screen with the payment turned off, so you can see how sending will feel.',
                )}
              </Text>
            </View>
          )}

          <Text style={[styles.lede, { color: th.fg2 }]}>
            {t('Pay for it here. They choose where it goes, and you are never shown their address.')}
          </Text>

          {items.map((item) => (
            <Pressable
              key={item.id}
              disabled={!item.available}
              onPress={() => setComposing(item)}
              style={({ pressed }) => [
                styles.item,
                {
                  backgroundColor: pressed ? th.surfaceSunken : th.surface,
                  borderColor: th.border,
                  opacity: item.available ? 1 : 0.5,
                },
              ]}
            >
              <Text style={styles.itemEmoji}>{item.emoji}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.itemTitle, { color: th.ink }]}>{item.title}</Text>
                <Text style={[styles.itemBlurb, { color: th.fg2 }]} numberOfLines={2}>
                  {item.blurb}
                </Text>
                <Text style={[styles.itemSeller, { color: th.fg3 }]}>{item.seller_name}</Text>
              </View>
              <Text style={[styles.itemPrice, { color: th.ink }]}>
                {item.available
                  ? formatMinor(item.price_minor, item.currency)
                  : t('Sold out')}
              </Text>
            </Pressable>
          ))}

          {sent.length > 0 && (
            <>
              <Text style={[styles.sectionTitle, { color: th.ink }]}>{t('Things you sent')}</Text>
              {sent.map((g) => (
                <View
                  key={g.id}
                  style={[styles.sentCard, { backgroundColor: th.surface, borderColor: th.border }]}
                >
                  <Text style={[styles.sentTitle, { color: th.ink }]}>
                    {g.item_title} {t('for')} {g.recipient_name}
                  </Text>
                  <Text style={[styles.sentStatus, { color: th.grape }]}>
                    {t(statusLabel(g.status))}
                  </Text>
                  {g.note ? (
                    <Text style={[styles.sentNote, { color: th.fg3 }]} numberOfLines={2}>
                      {'"'}
                      {g.note}
                      {'"'}
                    </Text>
                  ) : null}
                </View>
              ))}
            </>
          )}
        </ScrollView>
      )}

      <GiftComposer
        item={composing}
        onClose={() => setComposing(null)}
        onSent={() => {
          setComposing(null);
          void load();
        }}
      />
    </View>
  );
}

/**
 * Pick who it is for, say something, pay. Three steps in one sheet because
 * sending a bowl of soup to your mother should not feel like filing taxes.
 */
function GiftComposer({
  item,
  onClose,
  onSent,
}: {
  item: StorefrontItem | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const th = useTheme();
  const getToken = useApiToken();

  const [people, setPeople] = useState<ChatProfileDto[]>([]);
  const [recipient, setRecipient] = useState<ChatProfileDto | null>(null);
  const [note, setNote] = useState('');
  const [paying, setPaying] = useState(false);
  const [loadingPeople, setLoadingPeople] = useState(false);

  useEffect(() => {
    if (!item) {
      setRecipient(null);
      setNote('');
      return;
    }
    // Recipients come from the people you already talk to. You cannot send a
    // gift to a stranger from here, which is deliberate: this is for the
    // people already in your life.
    let cancelled = false;
    setLoadingPeople(true);
    (async () => {
      try {
        const tok = await getToken();
        const convos = await api.listConversations(tok);
        const ids = Array.from(
          new Set(convos.flatMap((c) => c.memberIds ?? []).filter(Boolean)),
        ).slice(0, 40);
        if (ids.length === 0) {
          if (!cancelled) setPeople([]);
          return;
        }
        const profiles = await api.resolveChatProfiles(tok, ids);
        if (!cancelled) setPeople(profiles);
      } catch {
        if (!cancelled) setPeople([]);
      } finally {
        if (!cancelled) setLoadingPeople(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item, getToken]);

  const pay = useCallback(async () => {
    if (!item || !recipient || paying) return;
    setPaying(true);
    try {
      await backend.placeGift({
        item,
        recipient_identity_id: recipient.identityId,
        recipient_name: recipient.displayName,
        note: note.trim(),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        backend.isMock ? t('Practice gift sent') : t('Sent'),
        backend.isMock
          ? t('No money moved. In the real thing, they would now be asked where it should go.')
          : t('They will be asked where it should go. You will not be shown the address.'),
      );
      onSent();
    } catch (e) {
      // "Please try again" is wrong for most of these: retrying will never
      // make a stranger reachable and will never switch payments on. Say what
      // actually happened, and only suggest retrying when retrying can work.
      switch (sendFailureOf(e)) {
        case 'not_reachable':
          Alert.alert(
            t('You can only send to people you talk to'),
            t('Start a conversation with them first, then send this.'),
          );
          break;
        case 'gone':
          Alert.alert(
            t('That is no longer available'),
            t('The seller took it down. Pick something else.'),
          );
          break;
        case 'payments_off':
          Alert.alert(
            t('Sending is not switched on yet'),
            t('Nothing was charged. This is on our side, not yours.'),
          );
          break;
        default:
          Alert.alert(t('Could not send that'), t('Please try again.'));
      }
    } finally {
      setPaying(false);
    }
  }, [item, recipient, note, paying, onSent]);

  return (
    <Modal
      visible={item !== null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={{ flex: 1, backgroundColor: th.bg }}>
        <View style={styles.sheetHead}>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={[styles.sheetCancel, { color: th.fg2 }]}>{t('Cancel')}</Text>
          </Pressable>
          <Text style={[styles.sheetTitle, { color: th.ink }]}>{t('Send it')}</Text>
          <View style={{ width: 54 }} />
        </View>

        {item && (
          <ScrollView contentContainerStyle={styles.sheetBody}>
            <View style={[styles.summary, { backgroundColor: th.surface, borderColor: th.border }]}>
              <Text style={styles.summaryEmoji}>{item.emoji}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.itemTitle, { color: th.ink }]}>{item.title}</Text>
                <Text style={[styles.itemSeller, { color: th.fg3 }]}>{item.seller_name}</Text>
              </View>
              <Text style={[styles.itemPrice, { color: th.ink }]}>
                {formatMinor(item.price_minor, item.currency)}
              </Text>
            </View>

            <Text style={[styles.fieldLabel, { color: th.fg2 }]}>{t('Who is it for?')}</Text>
            {loadingPeople ? (
              <ActivityIndicator color={th.grape} style={{ marginVertical: 12 }} />
            ) : people.length === 0 ? (
              <Text style={[styles.emptyBody, { color: th.fg3 }]}>
                {t('Start a conversation with someone first.')}
              </Text>
            ) : (
              <FlatList
                horizontal
                data={people}
                keyExtractor={(p) => p.identityId}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
                renderItem={({ item: p }) => {
                  const on = recipient?.identityId === p.identityId;
                  return (
                    <Pressable
                      onPress={() => setRecipient(p)}
                      style={[
                        styles.person,
                        {
                          backgroundColor: on ? th.grape : th.surface,
                          borderColor: on ? th.grape : th.border,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.personName, { color: on ? '#FFFFFF' : th.ink }]}
                        numberOfLines={1}
                      >
                        {p.displayName}
                      </Text>
                    </Pressable>
                  );
                }}
              />
            )}

            <Text style={[styles.fieldLabel, { color: th.fg2, marginTop: 18 }]}>
              {t('Say something')}
            </Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={t('Optional. They see this with the gift.')}
              placeholderTextColor={th.fg3}
              multiline
              style={[
                styles.noteInput,
                { backgroundColor: th.surface, borderColor: th.border, color: th.ink },
              ]}
            />

            <TouchableOpacity
              disabled={!recipient || paying}
              onPress={pay}
              style={[
                styles.payBtn,
                {
                  backgroundColor: recipient && !paying ? th.grape : th.surfaceSunken,
                },
              ]}
            >
              <Text
                style={[styles.payBtnText, { color: recipient && !paying ? '#FFFFFF' : th.fg3 }]}
              >
                {paying
                  ? t('Sending')
                  : backend.isMock
                    ? `${t('Practice send')} ${formatMinor(item.price_minor, item.currency)}`
                    : `${t('Pay')} ${formatMinor(item.price_minor, item.currency)}`}
              </Text>
            </TouchableOpacity>

            <Text style={[styles.footnote, { color: th.fg3 }]}>
              {backend.isMock
                ? t('Practice mode: your card is not touched and nothing ships.')
                : t(
                    'Your card details go straight to our payment provider. NarraNetwork never sees or stores them.',
                  )}
            </Text>
          </ScrollView>
        )}
      </View>
    </Modal>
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { paddingHorizontal: 16, paddingBottom: 48 },
  mockBanner: { borderRadius: 14, borderWidth: 1, padding: 12, marginBottom: 14 },
  mockTitle: { fontSize: 14, fontWeight: '700', marginBottom: 3 },
  mockBody: { fontSize: 13, lineHeight: 18 },
  lede: { fontSize: 14, lineHeight: 20, marginBottom: 14 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 10,
  },
  itemEmoji: { fontSize: 30 },
  itemTitle: { fontSize: 16, fontWeight: '600' },
  itemBlurb: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  itemSeller: { fontSize: 12, marginTop: 3 },
  itemPrice: { fontSize: 15, fontWeight: '600' },
  sectionTitle: { fontSize: 20, fontWeight: '700', marginTop: 24, marginBottom: 10 },
  sentCard: { borderRadius: 16, borderWidth: 1, padding: 14, marginBottom: 10 },
  sentTitle: { fontSize: 15, fontWeight: '600' },
  sentStatus: { fontSize: 13, marginTop: 4 },
  sentNote: { fontSize: 13, marginTop: 6, fontStyle: 'italic' },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  sheetCancel: { fontSize: 16 },
  sheetTitle: { fontSize: 17, fontWeight: '600' },
  sheetBody: { paddingHorizontal: 16, paddingBottom: 40 },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 18,
  },
  summaryEmoji: { fontSize: 28 },
  fieldLabel: { fontSize: 13, marginBottom: 8 },
  person: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 9, maxWidth: 160 },
  personName: { fontSize: 14, fontWeight: '600' },
  noteInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  payBtn: { borderRadius: 14, paddingVertical: 15, alignItems: 'center', marginTop: 20 },
  payBtnText: { fontSize: 16, fontWeight: '700' },
  emptyBody: { fontSize: 14, lineHeight: 20 },
  footnote: { fontSize: 12, lineHeight: 17, marginTop: 14, textAlign: 'center' },
});
