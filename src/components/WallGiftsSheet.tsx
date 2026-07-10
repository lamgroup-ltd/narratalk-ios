/**
 * Photowall gifts tray (refinement slice D; the design handoff's GiftsTray).
 *
 * The fridge ritual: someone close leaves something FOR your wall (a photo, a note,
 * a card), and it waits here until you place it with your own hands or quietly pass.
 * Pending gifts show who left them and why; Place drops the gift near the middle of
 * the door (the server turns it into a real wall item), Dismiss lets it go. The
 * footer sends a photo gift of your own. Modal shape follows ConversationMediaSheet.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { api, mediaUrl, type WallGiftDto, type ChatProfileDto } from '../lib/api';
import { useApiToken } from '../lib/auth';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';

export function WallGiftsSheet({
  visible,
  wallId,
  onClose,
  onGiftsChanged,
  onPlaced,
}: {
  visible: boolean;
  wallId: string;
  onClose: () => void;
  /** Pending-count changed (badge refresh). */
  onGiftsChanged: (pendingCount: number) => void;
  /** A gift became a wall item (the screen refreshes and pops it in). */
  onPlaced: (itemId: string) => void;
}) {
  const th = useTheme();
  const getToken = useApiToken();
  const [gifts, setGifts] = useState<WallGiftDto[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const tok = await getToken();
      const rows = await api.listWallGifts(tok, wallId);
      const pending = rows.filter((g) => g.state === 'pending');
      setGifts(pending);
      onGiftsChanged(pending.length);
      const ids = Array.from(new Set(pending.map((g) => g.senderIdentityId)));
      if (ids.length > 0) {
        const resolved = await api.resolveChatProfiles(tok, ids).catch(() => [] as ChatProfileDto[]);
        setProfiles(new Map(resolved.map((r) => [r.identityId, r])));
      }
    } catch {
      setGifts([]);
    } finally {
      setLoading(false);
    }
  }, [wallId, getToken, onGiftsChanged]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const place = useCallback(
    async (gift: WallGiftDto): Promise<void> => {
      setBusyId(gift.id);
      try {
        const tok = await getToken();
        // Near the middle of the door, a hand's-width of randomness, a human tilt.
        const res = await api.placeWallGift(tok, wallId, gift.id, {
          x: 480 + Math.round(Math.random() * 240 - 120),
          y: 700 + Math.round(Math.random() * 240 - 120),
          w: 240,
          h: 300,
          rot: Math.round(Math.random() * 8 - 4),
        });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onPlaced(res.id);
        await load();
      } catch {
        /* stays in the tray; try again */
      } finally {
        setBusyId(null);
      }
    },
    [wallId, getToken, onPlaced, load],
  );

  const dismiss = useCallback(
    async (gift: WallGiftDto): Promise<void> => {
      setBusyId(gift.id);
      try {
        const tok = await getToken();
        await api.dismissWallGift(tok, wallId, gift.id);
        await load();
      } catch {
        /* stays; try again */
      } finally {
        setBusyId(null);
      }
    },
    [wallId, getToken, load],
  );

  const sendPhotoGift = useCallback(async (): Promise<void> => {
    setSending(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.85 });
      const asset = result.assets?.[0];
      if (!asset) return;
      const tok = await getToken();
      const fileRef = await api.uploadFile(tok, asset.uri, asset.uri.split('/').pop() ?? 'photo.jpg', asset.mimeType ?? 'image/jpeg');
      await api.sendWallGift(tok, wallId, { kind: 'photo', media: { url: fileRef.fileUrl } });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await load();
    } catch {
      /* quiet; the picker cancel lands here too */
    } finally {
      setSending(false);
    }
  }, [wallId, getToken, load]);

  if (!visible) return null;

  const giftPreviewUrl = (g: WallGiftDto): string | null => {
    const u = typeof g.media?.['url'] === 'string' ? (g.media['url'] as string) : '';
    return u ? mediaUrl(u) ?? null : null;
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={giftStyles.backdrop} onPress={onClose} />
      <View style={[giftStyles.sheet, { backgroundColor: th.bg }]}>
        <View style={giftStyles.grabber} />
        <View style={giftStyles.head}>
          <Text style={[giftStyles.title, { color: th.ink }]}>{t('Gifts')}</Text>
          <TouchableOpacity onPress={onClose} activeOpacity={0.75}>
            <Text style={{ color: th.grape, fontWeight: '700', fontSize: 15 }}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        {loading ? (
          <View style={{ paddingVertical: 36, alignItems: 'center' }}>
            <ActivityIndicator color={th.grape} />
          </View>
        ) : gifts.length === 0 ? (
          <Text style={{ textAlign: 'center', color: th.fg3, paddingVertical: 36, fontSize: 13 }}>
            {t('No gifts waiting. Send one to someone’s wall!')}
          </Text>
        ) : (
          <FlatList
            data={gifts}
            keyExtractor={(g) => g.id}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8 }}
            renderItem={({ item: g }) => {
              const from = g.fromLabel || profiles.get(g.senderIdentityId)?.displayName || g.senderIdentityId.slice(0, 6);
              const url = giftPreviewUrl(g);
              return (
                <View style={[giftStyles.row, { borderColor: th.border }]}>
                  {url ? (
                    <Image source={{ uri: url }} style={giftStyles.thumb} contentFit="cover" cachePolicy="memory-disk" transition={0} />
                  ) : (
                    <View style={[giftStyles.thumb, { backgroundColor: th.grapeSoft, alignItems: 'center', justifyContent: 'center' }]}>
                      <Text style={{ fontSize: 22 }}>🎁</Text>
                    </View>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: th.fg1 }} numberOfLines={1}>
                      {t('From')} {from}
                    </Text>
                    {g.message ? (
                      <Text style={{ fontSize: 12, color: th.fg2, marginTop: 2 }} numberOfLines={2}>
                        {g.message}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                      <Pressable
                        disabled={busyId === g.id}
                        onPress={() => void place(g)}
                        style={[giftStyles.actionBtn, { backgroundColor: th.grape, opacity: busyId === g.id ? 0.5 : 1 }]}
                      >
                        <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{t('Place on wall')}</Text>
                      </Pressable>
                      <Pressable
                        disabled={busyId === g.id}
                        onPress={() => void dismiss(g)}
                        style={[giftStyles.actionBtn, { borderWidth: 1, borderColor: th.border }]}
                      >
                        <Text style={{ color: th.fg2, fontSize: 12, fontWeight: '600' }}>{t('Dismiss')}</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              );
            }}
          />
        )}
        <TouchableOpacity
          onPress={() => void sendPhotoGift()}
          disabled={sending}
          activeOpacity={0.8}
          style={[giftStyles.sendBtn, { backgroundColor: th.grapeSoft, opacity: sending ? 0.6 : 1 }]}
        >
          <Text style={{ color: th.grape, fontWeight: '800', fontSize: 14 }}>
            {sending ? t('Sending…') : t('Send a photo gift')}
          </Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const giftStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(74, 58, 85, 0.35)' },
  sheet: {
    maxHeight: '78%',
    minHeight: '45%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 8,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', marginBottom: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, marginBottom: 12 },
  title: { fontSize: 17, fontWeight: '800' },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  thumb: { width: 64, height: 64, borderRadius: 12 },
  actionBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  sendBtn: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 28,
    paddingVertical: 13,
    borderRadius: 999,
    alignItems: 'center',
  },
});
