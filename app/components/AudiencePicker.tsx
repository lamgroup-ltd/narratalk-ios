/**
 * AudiencePicker: a multi-select sheet of the user's connections, used by the
 * Story composer's "Custom..." audience option. On confirm it returns the chosen
 * NarraID identity ids, which the composer passes as createStory's
 * { audienceKind: 'custom_list', customAudience: [...ids] }.
 *
 * Mirrors the ForwardModal / group "Add people" picker UX (transparent Modal,
 * scrim + rounded bottom sheet, tappable rows with a check). It loads connections
 * via api.listConnections and resolves names/avatars via api.resolveChatProfiles
 * (the Connection rows carry only identity ids). The "other party" of each
 * connection is whichever side is not the current user.
 *
 * No native module is added; this is plain RN + the existing API client.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  Image,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useApiToken } from '../../src/lib/auth';
import { api, mediaUrl, type ChatProfileDto } from '../../src/lib/api';
import { useTheme, fonts, radii } from '../../src/theme';

export interface AudiencePickerProps {
  visible: boolean;
  // Ids already chosen (so reopening the sheet keeps the prior selection).
  initialSelected: string[];
  onClose: () => void;
  onConfirm: (identityIds: string[]) => void;
}

// Avatar fallback palette (mirrors the composer/ForwardModal local palette).
const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

type Row = { id: string; profile?: ChatProfileDto };

function CheckGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

function Av({ row, size = 40 }: { row: Row; size?: number }) {
  const color = AV_COLORS[hashIndex(row.id, AV_COLORS.length)] ?? '#C9A0DE';
  if (row.profile?.avatarUrl) {
    return <Image source={{ uri: mediaUrl(row.profile.avatarUrl) }} style={{ width: size, height: size, borderRadius: size / 2 }} />;
  }
  const initial = ((row.profile?.displayName || '?')[0] ?? '?').toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontFamily: fonts.bodyBold, fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

export default function AudiencePicker({ visible, initialSelected, onClose, onConfirm }: AudiencePickerProps) {
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const t = useTheme();

  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set(initialSelected));
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Re-seed the selection from the caller every time the sheet opens.
  useEffect(() => {
    if (visible) setSelected(new Set(initialSelected));
    // initialSelected is a stable snapshot the caller passes per-open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const tok = await getToken();
      const [me, connections] = await Promise.all([
        api.whoami(tok),
        api.listConnections(tok),
      ]);
      const myId = me.identityId;
      // The "other party" of each connection (dedup in case of duplicates).
      const otherIds = Array.from(
        new Set(
          connections
            .map((c) => (c.identityA === myId ? c.identityB : c.identityA))
            .filter((id) => id && id !== myId),
        ),
      );
      let profileMap = new Map<string, ChatProfileDto>();
      if (otherIds.length > 0) {
        try {
          const resolved = await api.resolveChatProfiles(tok, otherIds);
          profileMap = new Map(resolved.map((p) => [p.identityId, p]));
        } catch {
          // Names fall back to the avatar initial; non-fatal.
        }
      }
      const built: Row[] = otherIds.map((id) => ({ id, profile: profileMap.get(id) }));
      built.sort((a, b) => (a.profile?.displayName || a.id).localeCompare(b.profile?.displayName || b.id));
      setRows(built);
    } catch {
      setError('Could not load your connections. Try again.');
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => (r.profile?.displayName || r.id).toLowerCase().includes(q));
  }, [rows, query]);

  const count = selected.size;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 12 }]}>
          <View style={[styles.grab, { backgroundColor: t.borderStrong }]} />

          <View style={styles.head}>
            <Text style={[styles.title, { color: t.ink }]}>Choose people</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} activeOpacity={0.7}>
              <Text style={[styles.cancel, { color: t.fg2 }]}>Cancel</Text>
            </TouchableOpacity>
          </View>

          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search connections"
            placeholderTextColor={t.fg3}
            style={[styles.search, { backgroundColor: t.surfaceSunken, color: t.fg1, borderColor: t.border }]}
            autoCorrect={false}
            autoCapitalize="none"
          />

          <ScrollView
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {loading ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color={t.grape} />
              </View>
            ) : error ? (
              <View style={styles.stateBox}>
                <Text style={[styles.stateTxt, { color: t.coral }]}>{error}</Text>
              </View>
            ) : filtered.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={[styles.stateTxt, { color: t.fg3 }]}>
                  {rows.length === 0 ? 'No connections yet.' : 'No matches.'}
                </Text>
              </View>
            ) : (
              filtered.map((row) => {
                const on = selected.has(row.id);
                return (
                  <TouchableOpacity
                    key={row.id}
                    onPress={() => toggle(row.id)}
                    activeOpacity={0.7}
                    style={styles.row}
                  >
                    <Av row={row} />
                    <Text style={[styles.rowName, { color: t.fg1 }]} numberOfLines={1}>
                      {row.profile?.displayName || row.id.slice(0, 8)}
                    </Text>
                    <View
                      style={[
                        styles.checkbox,
                        on
                          ? { backgroundColor: t.grape, borderColor: t.grape }
                          : { backgroundColor: 'transparent', borderColor: t.borderStrong },
                      ]}
                    >
                      {on ? <CheckGlyph size={15} color="#fff" /> : null}
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>

          <TouchableOpacity
            onPress={() => onConfirm(Array.from(selected))}
            disabled={count === 0}
            activeOpacity={0.9}
            style={[
              styles.confirm,
              count > 0 ? { backgroundColor: t.grape } : { backgroundColor: t.grape, opacity: 0.5 },
            ]}
          >
            <Text style={styles.confirmTxt}>
              {count > 0 ? `Done · ${count} selected` : 'Select people'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(20,12,25,0.45)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '82%',
    borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl,
    paddingTop: 8, paddingHorizontal: 18,
  },
  grab: { width: 40, height: 5, borderRadius: 999, alignSelf: 'center', marginTop: 4, marginBottom: 12 },

  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  title: { fontSize: 18, fontFamily: fonts.displaySemiBold },
  cancel: { fontSize: 15, fontFamily: fonts.bodyMedium },

  search: {
    borderRadius: radii.md, borderWidth: 1,
    paddingHorizontal: 14, paddingVertical: 10,
    fontFamily: fonts.body, fontSize: 14, marginBottom: 8,
  },

  list: { flexGrow: 0 },
  stateBox: { paddingVertical: 36, alignItems: 'center', justifyContent: 'center' },
  stateTxt: { fontFamily: fonts.bodyMedium, fontSize: 14 },

  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  rowName: { flex: 1, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  checkbox: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2,
    alignItems: 'center', justifyContent: 'center',
  },

  confirm: {
    marginTop: 10, paddingVertical: 14, borderRadius: radii.lg,
    alignItems: 'center', justifyContent: 'center',
  },
  confirmTxt: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 15 },
});
