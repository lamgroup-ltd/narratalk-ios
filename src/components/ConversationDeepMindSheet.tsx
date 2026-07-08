/**
 * ConversationDeepMindSheet (mobile): per-conversation NarraDeepMind overrides.
 *
 * Turn NarraDeepMind features (translate, coach, relationship suggestions) on or off just for THIS
 * chat, overriding the global defaults (guardrail R8, docs/NarraDeepMind_Plan_v1.txt). Stored per
 * conversation in AsyncStorage for now; NarraDeepMind reads these once it ships. Mirrors the web
 * ConversationDeepMindSheet in ConversationActionsMenu.tsx.
 */
import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';
import { TRANSLATION_DISPLAY_ORDER, type TranslationDisplayMode } from '@narratalk/domain';

// NarraDeepMind preview toggles (inert until the substrate ships). Translation display is a separate,
// live control rendered above these. (Defaults: coach off, relationship on, mirroring the globals.)
const ROWS: Array<{ k: string; label: string; hint: string; def: boolean }> = [
  { k: 'coach', label: 'Communication coach', hint: 'Wording suggestions here. You always send your own words.', def: false },
  { k: 'relationship', label: 'Relationship suggestions', hint: 'Suggest how you are connected to this person.', def: true },
];

export function ConversationDeepMindSheet({
  visible,
  conversationId,
  translationDisplay,
  onTranslationDisplayChange,
  onClose,
}: {
  visible: boolean;
  conversationId: string;
  translationDisplay: TranslationDisplayMode;
  onTranslationDisplayChange: (v: TranslationDisplayMode) => void;
  onClose: () => void;
}): React.ReactElement | null {
  const th = useTheme();
  const KEY = `narratalk:dm:${conversationId}`;
  const [ov, setOv] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (alive) setOv(raw ? (JSON.parse(raw) as Record<string, boolean>) : {});
      } catch {
        if (alive) setOv({});
      }
    })();
    return () => { alive = false; };
  }, [visible, KEY]);

  if (!visible) return null;

  const set = (k: string, v: boolean): void => {
    const next = { ...ov, [k]: v };
    setOv(next);
    void AsyncStorage.setItem(KEY, JSON.stringify(next));
  };
  const reset = (): void => {
    setOv({});
    void AsyncStorage.removeItem(KEY);
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={styles.overlay}>
          <TouchableWithoutFeedback>
            <View style={[styles.card, { backgroundColor: th.surface, borderColor: th.border }]}>
              <Text style={[styles.title, { color: th.ink }]}>{t('This conversation')}</Text>

              {/* Live: how received messages render in this chat (translated / both / original). */}
              <Text style={[styles.secLabel, { color: th.ink }]}>{t('Show messages as')}</Text>
              <View style={[styles.segment, { borderColor: th.borderStrong }]}>
                {TRANSLATION_DISPLAY_ORDER.map((opt, idx) => {
                  const active = translationDisplay === opt.mode;
                  return (
                    <Pressable
                      key={opt.mode}
                      role="radio"
                      aria-checked={active}
                      onPress={() => onTranslationDisplayChange(opt.mode)}
                      style={[
                        styles.segItem,
                        idx > 0 ? { borderLeftWidth: 1, borderLeftColor: th.borderStrong } : null,
                        { backgroundColor: active ? th.grape : th.surface },
                      ]}
                    >
                      <Text style={[styles.segText, { color: active ? '#fff' : th.ink }]}>{t(opt.label)}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[styles.hint, { color: th.fg3, marginTop: 6, marginBottom: 2 }]}>
                {t(TRANSLATION_DISPLAY_ORDER.find((o) => o.mode === translationDisplay)?.hint ?? '')}
              </Text>

              <Text style={[styles.sub, { color: th.fg3, marginTop: 12 }]}>
                {t('Turn NarraDeepMind features on or off just for this chat. These override your global defaults here.')}
              </Text>
              {ROWS.map((r) => {
                const on = ov[r.k] ?? r.def;
                return (
                  <View key={r.k} style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.label, { color: th.ink }]}>{t(r.label)}</Text>
                      <Text style={[styles.hint, { color: th.fg3 }]}>{t(r.hint)}</Text>
                    </View>
                    <Pressable
                      role="switch"
                      aria-checked={on}
                      onPress={() => set(r.k, !on)}
                      style={{
                        width: 44,
                        height: 24,
                        borderRadius: 12,
                        justifyContent: 'center',
                        paddingHorizontal: 2,
                        backgroundColor: on ? th.mint : th.borderStrong,
                      }}
                    >
                      <View style={[styles.knob, { transform: [{ translateX: on ? 20 : 0 }] }]} />
                    </Pressable>
                  </View>
                );
              })}
              <TouchableOpacity onPress={reset} activeOpacity={0.7} style={{ marginTop: 12 }}>
                <Text style={{ fontSize: 13, color: th.grape, fontWeight: '600' }}>{t('Reset to my defaults')}</Text>
              </TouchableOpacity>
              <Text style={[styles.foot, { color: th.fg3 }]}>{t('Takes effect as NarraDeepMind rolls out.')}</Text>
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
  sub: { fontSize: 12, marginBottom: 12, lineHeight: 17 },
  secLabel: { fontSize: 13, fontWeight: '700', marginTop: 8, marginBottom: 6 },
  segment: { flexDirection: 'row', borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  segItem: { flex: 1, paddingVertical: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 12.5, fontWeight: '600', textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  label: { fontSize: 15, fontWeight: '600' },
  hint: { fontSize: 11, marginTop: 1, lineHeight: 15 },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff' },
  foot: { fontSize: 10, marginTop: 10, lineHeight: 14 },
});
