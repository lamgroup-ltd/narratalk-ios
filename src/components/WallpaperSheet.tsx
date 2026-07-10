/**
 * Per-chat wallpaper picker (settings program slice 3c). WhatsApp's wallpaper feature,
 * NarraTalk-sized: a curated row of soft tints instead of a photo browser, one tap to
 * apply, one tap to go back to the theme default. Follows ConversationMediaSheet's
 * modal shape. The choice is client-local (see src/lib/wallpaper.ts); the caller owns
 * persistence so this sheet stays a dumb swatch grid.
 */

import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { WALLPAPERS } from '../lib/wallpaper';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';

export function WallpaperSheet({
  visible,
  current,
  onPick,
  onClose,
}: {
  visible: boolean;
  /** Active wallpaper key, or null for the theme default. */
  current: string | null;
  onPick: (key: string | null) => void;
  onClose: () => void;
}) {
  const th = useTheme();
  if (!visible) return null;

  const pick = (key: string | null): void => {
    void Haptics.selectionAsync();
    onPick(key);
  };

  const swatches: { key: string | null; name: string; color: string }[] = [
    { key: null, name: 'Default', color: th.chatBg },
    ...WALLPAPERS,
  ];

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={wpStyles.backdrop} onPress={onClose} />
      <View style={[wpStyles.sheet, { backgroundColor: th.bg }]}>
        <View style={wpStyles.grabber} />
        <View style={wpStyles.head}>
          <Text style={[wpStyles.title, { color: th.ink }]}>{t('Wallpaper')}</Text>
          <TouchableOpacity onPress={onClose} activeOpacity={0.75}>
            <Text style={{ color: th.grape, fontWeight: '700', fontSize: 15 }}>{t('Done')}</Text>
          </TouchableOpacity>
        </View>
        <View style={wpStyles.grid}>
          {swatches.map((w) => {
            const active = current === w.key;
            return (
              <Pressable key={w.key ?? 'default'} onPress={() => pick(w.key)} style={wpStyles.cell}>
                <View
                  style={[
                    wpStyles.swatch,
                    { backgroundColor: w.color, borderColor: active ? th.grape : th.border },
                    active && wpStyles.swatchActive,
                  ]}
                >
                  {active ? <Text style={{ color: th.grape, fontSize: 18, fontWeight: '800' }}>✓</Text> : null}
                </View>
                <Text style={{ fontSize: 12, fontWeight: active ? '700' : '500', color: active ? th.grape : th.fg2 }}>
                  {t(w.name)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={{ fontSize: 12, color: th.fg3, paddingHorizontal: 20, paddingBottom: 20, textAlign: 'center' }}>
          {t('Wallpaper applies to this chat, on this device only.')}
        </Text>
      </View>
    </Modal>
  );
}

const wpStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(74, 58, 85, 0.35)' },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 8,
    maxHeight: '70%',
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(74, 58, 85, 0.18)',
    marginBottom: 10,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 14,
  },
  title: { fontSize: 17, fontWeight: '800' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 14,
    paddingBottom: 14,
  },
  cell: {
    width: '25%',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
  },
  swatch: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchActive: { borderWidth: 2.5 },
});
