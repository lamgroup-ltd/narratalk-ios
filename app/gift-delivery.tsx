/**
 * "Where should this go?" (ADR-0041). The consent screen.
 *
 * Someone sent you a real thing. Before it can ship, one question has to be
 * answered by you and only you: which address. This screen asks it.
 *
 * What makes this different from every other checkout on earth: the person
 * who paid is not part of this conversation. They are not shown here, they
 * are not told your answer, and the substrate has no endpoint that would
 * tell them. They gave; you decide where; the courier is handed the address
 * exactly once and only after you say so.
 *
 * The lower section is the receipt half of the same promise. Once an address
 * has gone to a courier you can see that it happened and when, because a
 * record of your own address being used belongs to you.
 *
 * Nothing here can be done on your behalf. Approval and refusal are both
 * human-session only at the substrate.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import {
  listAddresses,
  listDeliverToGrants,
  approveDeliverToGrant,
  revokeDeliverToGrant,
  pendingGrants,
  releasedGrants,
  isCommerceUnavailable,
  type Address,
  type DeliverToGrant,
} from '../src/lib/commerce';
import { useTheme } from '../src/theme';
import { t } from '../src/lib/i18n';

export default function GiftDeliveryScreen() {
  const router = useRouter();
  const th = useTheme();
  const insets = useSafeAreaInsets();

  const [grants, setGrants] = useState<DeliverToGrant[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [g, a] = await Promise.all([listDeliverToGrants(), listAddresses()]);
      setGrants(g);
      setAddresses(a);
      setUnavailable(false);
    } catch (e) {
      if (isCommerceUnavailable(e)) setUnavailable(true);
      else Alert.alert(t('Could not load deliveries'), t('Please try again in a moment.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = useCallback(
    async (grant: DeliverToGrant, address: Address) => {
      setBusyId(grant.id);
      try {
        await approveDeliverToGrant(grant.id, address.id);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        await load();
      } catch {
        Alert.alert(t('Could not confirm that'), t('Please try again.'));
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  const refuse = useCallback(
    (grant: DeliverToGrant) => {
      Alert.alert(
        t('Turn down this delivery?'),
        t('No address will be shared. The sender is told the gift could not be delivered, not why.'),
        [
          { text: t('Keep it'), style: 'cancel' },
          {
            text: t('Turn down'),
            style: 'destructive',
            onPress: async () => {
              setBusyId(grant.id);
              try {
                await revokeDeliverToGrant(grant.id);
                await load();
              } catch {
                Alert.alert(t('Could not do that'), t('Please try again.'));
              } finally {
                setBusyId(null);
              }
            },
          },
        ],
      );
    },
    [load],
  );

  const pending = pendingGrants(grants);
  const released = releasedGrants(grants);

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
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Deliveries')}</Text>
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
            {t('Sending real things to each other is still being built.')}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          {pending.length === 0 ? (
            <View style={[styles.card, { backgroundColor: th.surface, borderColor: th.border }]}>
              <Text style={[styles.emptyBody, { color: th.fg2 }]}>
                {t('Nothing is waiting on you right now.')}
              </Text>
            </View>
          ) : (
            <>
              <Text style={[styles.sectionTitle, { color: th.ink }]}>
                {t('Waiting on you')}
              </Text>
              <Text style={[styles.lede, { color: th.fg2 }]}>
                {t(
                  'Someone sent you something. Pick where it should go. They will not be shown the address.',
                )}
              </Text>

              {pending.map((g) => (
                <View
                  key={g.id}
                  style={[styles.card, { backgroundColor: th.surface, borderColor: th.border }]}
                >
                  <Text style={[styles.cardTitle, { color: th.ink }]}>
                    {t('A gift is on hold')}
                  </Text>
                  <Text style={[styles.cardMeta, { color: th.fg3 }]}>
                    {t('Choose by')} {formatDay(g.expires_at)}
                  </Text>

                  {addresses.length === 0 ? (
                    <>
                      <Text style={[styles.cardBody, { color: th.fg2 }]}>
                        {t('You need an address before this can be delivered.')}
                      </Text>
                      <TouchableOpacity
                        onPress={() => router.push('/addresses' as never)}
                        style={[styles.primaryBtn, { backgroundColor: th.grape }]}
                      >
                        <Text style={styles.primaryBtnText}>{t('Add an address')}</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      <Text style={[styles.cardBody, { color: th.fg2 }]}>{t('Send it to:')}</Text>
                      {addresses.map((a) => (
                        <Pressable
                          key={a.id}
                          disabled={busyId === g.id}
                          onPress={() => approve(g, a)}
                          style={({ pressed }) => [
                            styles.choice,
                            {
                              backgroundColor: pressed ? th.surfaceSunken : 'transparent',
                              borderColor: th.border,
                            },
                          ]}
                        >
                          <Text style={[styles.choiceLabel, { color: th.ink }]}>{a.label}</Text>
                          <Text style={[styles.choiceLine, { color: th.fg3 }]} numberOfLines={1}>
                            {[a.content.line1, a.content.city].filter(Boolean).join(', ')}
                          </Text>
                        </Pressable>
                      ))}
                    </>
                  )}

                  <TouchableOpacity
                    disabled={busyId === g.id}
                    onPress={() => refuse(g)}
                    style={styles.refuseBtn}
                  >
                    <Text style={[styles.refuseText, { color: th.coral }]}>
                      {busyId === g.id ? t('Working') : t('Turn this down')}
                    </Text>
                  </TouchableOpacity>
                </View>
              ))}
            </>
          )}

          {released.length > 0 && (
            <>
              <Text style={[styles.sectionTitle, { color: th.ink, marginTop: 24 }]}>
                {t('Already sent to a courier')}
              </Text>
              <Text style={[styles.lede, { color: th.fg2 }]}>
                {t('Your record of when one of your addresses was used, and for what.')}
              </Text>
              {released.map((g) => (
                <View
                  key={g.id}
                  style={[styles.card, { backgroundColor: th.surface, borderColor: th.border }]}
                >
                  <Text style={[styles.cardTitle, { color: th.ink }]}>
                    {g.status === 'fulfilled' ? t('Delivered') : t('On its way')}
                  </Text>
                  <Text style={[styles.cardMeta, { color: th.fg3 }]}>
                    {t('Address released')} {formatDay(g.released_at ?? g.approved_at)}
                  </Text>
                </View>
              ))}
            </>
          )}

          <Text style={[styles.footnote, { color: th.fg3 }]}>
            {t(
              'You can change your mind any time before the courier collects it. After that it is out of our hands, and we say so rather than pretending otherwise.',
            )}
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

function formatDay(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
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
  sectionTitle: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  lede: { fontSize: 14, lineHeight: 20, marginBottom: 14 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, marginBottom: 12 },
  cardTitle: { fontSize: 16, fontWeight: '600' },
  cardMeta: { fontSize: 12, marginTop: 3 },
  cardBody: { fontSize: 14, lineHeight: 20, marginTop: 12, marginBottom: 8 },
  choice: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 11, marginBottom: 8 },
  choiceLabel: { fontSize: 15, fontWeight: '600' },
  choiceLine: { fontSize: 13, marginTop: 2 },
  primaryBtn: { borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 6 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  refuseBtn: { paddingVertical: 10, alignItems: 'center', marginTop: 2 },
  refuseText: { fontSize: 14 },
  emptyTitle: { fontSize: 18, fontWeight: '600', marginBottom: 8, textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  footnote: { fontSize: 12, lineHeight: 17, marginTop: 20 },
});
