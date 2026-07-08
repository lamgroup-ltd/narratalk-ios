/**
 * Channels tab: Discord-style Spaces list.
 *
 * Layout:
 *   - "My Spaces" section: spaces the caller belongs to.
 *   - A "+ New" button opens a single sheet with two tabs (Create / Browse
 *     public), mirroring the web SpacesModal exactly.
 *
 * Tapping a space navigates to app/space/[id].tsx, which lists that space's channels.
 * Channels carry a conversationId, so the existing conversation/[id] thread handles messages.
 *
 * Visual source of truth is the WEB app (apps/narratalk-web/src/panels/Spaces.tsx
 * + design.css). Space rows reuse the chat-list row language (.crow): transparent
 * row, radius-lg, grape-soft pressed state, 52px squircle avatar, .ppl role badge
 * (grape on grape-soft). Header mirrors the Chat List wordmark + .iconbtn actions.
 * Primary actions use .btn-new (grape pill, 2px white border, chunky 0 4px 0
 * grape-deep shadow). The sheet uses the .chip segmented tabs (active = ink bg +
 * cream text). No confirmation prompts (CLAUDE.md #5).
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  Modal,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  Alert,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useApiToken } from '../../src/lib/auth';
import { api, type SpaceDto } from '../../src/lib/api';
import { useTheme, fonts, spacing, radii, shadows } from '../../src/theme';
import { Avatar } from '../../src/components/Avatar';
import { SearchIcon, CloseCircleIcon, AddIcon } from '../../src/components/icons';
import { t } from '../../src/lib/i18n';

function spaceInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] as string).slice(0, 2).toUpperCase();
  const first = (parts[0] as string)[0] ?? '';
  const last = (parts[parts.length - 1] as string)[0] ?? '';
  return (first + last).toUpperCase();
}

// --- Local icons (do not edit shared icons.tsx) ---

// Hash glyph (matches the web <Hash /> from lucide). Used for the header
// wordmark badge and the empty-state illustration.
function HashIcon({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
    </Svg>
  );
}

// --- Channels sheet (Create / Browse public), mirrors web SpacesModal ---

function ChannelsSheet({
  visible,
  onClose,
  onChanged,
}: {
  visible: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const theme = useTheme();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<'create' | 'browse'>('create');

  // Create state
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');
  const [busy, setBusy] = useState(false);

  // Browse state
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SpaceDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);

  const search = useCallback(async (query: string) => {
    setLoading(true);
    try {
      const bearer = await getToken();
      setResults(await api.discoverSpaces(bearer, query || undefined));
    } catch {
      // swallow
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  // Discover when the browse tab opens (matches web: effect keyed on tab + q).
  useEffect(() => {
    if (!visible || tab !== 'browse') return;
    void search(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, tab]);

  const handleQueryChange = (text: string) => {
    setQ(text);
    void search(text);
  };

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const bearer = await getToken();
      await api.createSpace(bearer, { name: trimmed, visibility });
      setName('');
      setVisibility('private');
      onChanged();
      onClose();
    } catch {
      // Keep the sheet open for retry, but SAY it failed; a mute Create button reads as broken.
      Alert.alert(t('Could not create space'), t('Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (id: string) => {
    setJoining(id);
    try {
      const bearer = await getToken();
      await api.joinSpace(bearer, id);
      onChanged();
      onClose();
    } catch {
      // Without this the sheet just sat there; the user could not tell joined from failed.
      Alert.alert(t('Could not join'), t('The space may be private, or the connection failed. Try again.'));
    } finally {
      setJoining(null);
    }
  };

  const s = styles(theme);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={onClose} />
        <View style={[s.sheet, s.sheetTall, { paddingBottom: spacing[6] + insets.bottom }]}>
          <View style={s.sheetHandle} />
          <View style={s.sheetHeader}>
            <Text style={s.sheetTitle}>{t('Channels')}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel={t('Close')}>
              <CloseCircleIcon size={22} color={theme.fg3} />
            </TouchableOpacity>
          </View>

          {/* Segmented tabs (.tabs): surface-sunken track, active pill = surface + shadow. */}
          <View style={[s.tabsTrack, { backgroundColor: theme.surfaceSunken }]}>
            {(['create', 'browse'] as const).map((tabKey) => {
              const active = tab === tabKey;
              return (
                <TouchableOpacity
                  key={tabKey}
                  onPress={() => setTab(tabKey)}
                  style={[s.tab, active && [s.tabActive, { backgroundColor: theme.surface }]]}
                  activeOpacity={0.8}
                >
                  <Text style={[s.tabText, { color: active ? theme.ink : theme.fg2 }]}>
                    {tabKey === 'create' ? t('Create') : t('Browse public')}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {tab === 'create' ? (
            <View>
              <TextInput
                style={s.field}
                placeholder={t('Space name')}
                placeholderTextColor={theme.fg3}
                value={name}
                onChangeText={setName}
                autoCapitalize="none"
                returnKeyType="done"
                onSubmitEditing={() => void handleCreate()}
              />
              {/* Visibility picker (web: gold border/bg active -> grape/grape-soft here). */}
              <View style={s.visibilityRow}>
                {(['private', 'public'] as const).map((v) => {
                  const active = visibility === v;
                  return (
                    <TouchableOpacity
                      key={v}
                      style={[
                        s.visibilityBtn,
                        { borderColor: active ? theme.grape : theme.border },
                        active && { backgroundColor: theme.grapeSoft },
                      ]}
                      onPress={() => setVisibility(v)}
                      activeOpacity={0.75}
                    >
                      <Text style={[s.visibilityBtnText, { color: active ? theme.grapeDeep : theme.fg2 }]}>
                        {v === 'private' ? t('Private (invite only)') : t('Public (discoverable)')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity
                style={[s.primaryBtn, { backgroundColor: theme.grape, shadowColor: theme.grapeDeep }, (!name.trim() || busy) && { opacity: 0.5 }]}
                onPress={() => void handleCreate()}
                disabled={!name.trim() || busy}
                activeOpacity={0.85}
              >
                {busy ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={s.primaryBtnText}>{t('Create channel')}</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ flex: 1 }}>
              <View style={[s.searchField, { backgroundColor: theme.surfaceSunken }]}>
                <SearchIcon size={16} color={theme.fg3} />
                <TextInput
                  style={s.searchFieldInput}
                  placeholder={t('Search public spaces')}
                  placeholderTextColor={theme.fg3}
                  value={q}
                  onChangeText={handleQueryChange}
                  autoCapitalize="none"
                  returnKeyType="search"
                />
                {q.length > 0 && (
                  <TouchableOpacity onPress={() => handleQueryChange('')} hitSlop={8}>
                    <CloseCircleIcon size={16} color={theme.fg3} />
                  </TouchableOpacity>
                )}
              </View>
              {loading ? (
                <ActivityIndicator color={theme.grape} style={{ marginTop: spacing[6] }} />
              ) : results.length === 0 ? (
                <Text style={s.emptyText}>{t('No public spaces to show.')}</Text>
              ) : (
                <FlatList
                  data={results}
                  keyExtractor={(item) => item.id}
                  style={{ flex: 1 }}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ paddingBottom: spacing[4], paddingTop: spacing[1] }}
                  renderItem={({ item }) => (
                    <View style={s.discoverRow}>
                      <Avatar
                        color={theme.grape}
                        initial={spaceInitials(item.name)}
                        uri={item.iconUrl}
                        size={46}
                        radius={15}
                      />
                      <View style={s.spaceInfo}>
                        <Text style={s.discoverName} numberOfLines={1}>{item.name}</Text>
                        <Text style={s.spaceMeta}>{item.memberCount ?? 0} {t('members')}</Text>
                      </View>
                      <TouchableOpacity
                        style={[s.joinBtn, { backgroundColor: theme.grape, shadowColor: theme.grapeDeep }, joining === item.id && { opacity: 0.5 }]}
                        onPress={() => void handleJoin(item.id)}
                        disabled={joining === item.id}
                        activeOpacity={0.85}
                      >
                        <Text style={s.joinBtnText}>{t('Join')}</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                />
              )}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// --- Main Channels tab ---

export default function ChannelsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();

  const [spaces, setSpaces] = useState<SpaceDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const bearer = await getToken();
      const fresh = await api.listMySpaces(bearer);
      // Identity-preserving so an unchanged focus reload does not repaint the list.
      setSpaces((prev) => (JSON.stringify(prev) === JSON.stringify(fresh) ? prev : fresh));
    } catch {
      // keep whatever we had
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);

  // Refresh on focus: the tab stays mounted under a pushed space screen, so leaving or
  // deleting a space then backing out otherwise kept the dead space listed (and tappable)
  // until a manual pull-to-refresh. Mirrors the chats tab's focus reload.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const handleRefresh = () => {
    setRefreshing(true);
    void load();
  };

  const s = styles(theme);

  if (loading) {
    return (
      <View style={[s.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={theme.grape} size="large" />
      </View>
    );
  }

  return (
    <View style={s.root}>
      {/* Header: surface bg, 1px bottom border, safe-area top. Mirrors the Chat
          List .side-head + .chats-head: Fredoka wordmark on the left, .btn-new
          primary pill on the right. */}
      <View style={[s.header, { paddingTop: insets.top + 12 }]}>
        <View style={s.headerRow}>
          <View style={s.brand}>
            <View style={[s.brandGlyph, { backgroundColor: theme.grapeSoft }]}>
              <HashIcon size={19} color={theme.grape} />
            </View>
            <Text style={[s.headerTitle, { color: theme.ink }]} numberOfLines={1}>{t('Channels')}</Text>
          </View>
          {/* "+ New" -> opens the Channels sheet (Create / Browse). */}
          <TouchableOpacity
            onPress={() => setSheetOpen(true)}
            style={[s.btnNew, { backgroundColor: theme.grape, shadowColor: theme.grapeDeep }]}
            activeOpacity={0.85}
            hitSlop={6}
            accessibilityLabel={t('Add or browse channels')}
          >
            <AddIcon size={15} color="#fff" strokeWidth={2.6} />
            <Text style={s.btnNewText}>{t('New')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* My Spaces list */}
      {spaces.length === 0 ? (
        <View style={s.emptyWrap}>
          <View style={[s.emptyArt, { backgroundColor: theme.grapeSoft }]}>
            <HashIcon size={34} color={theme.grape} />
          </View>
          <Text style={[s.emptyTitle, { color: theme.ink }]}>{t('No channels yet.')}</Text>
          <Text style={[s.emptyHint, { color: theme.fg3 }]}>{t('Create a space or browse public ones to join.')}</Text>
          <TouchableOpacity
            style={[s.btnNew, { backgroundColor: theme.grape, shadowColor: theme.grapeDeep, marginTop: spacing[5] }]}
            onPress={() => setSheetOpen(true)}
            activeOpacity={0.85}
          >
            <AddIcon size={16} color="#fff" strokeWidth={2.6} />
            <Text style={s.btnNewText}>{t('New space')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={spaces}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingHorizontal: spacing[3], paddingBottom: insets.bottom + spacing[4] }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.grape} />
          }
          ListHeaderComponent={
            <Text style={[s.sectionHeading, { color: theme.fg3 }]}>{t('My Spaces')}</Text>
          }
          renderItem={({ item }) => {
            const roleLabel =
              item.myRole === 'owner' ? t('Owner') : item.myRole === 'admin' ? t('Admin') : null;
            return (
              // Row mirrors .crow: transparent, radius-lg, grape-soft when pressed.
              <Pressable
                style={({ pressed }) => [s.crow, pressed && { backgroundColor: theme.grapeSoft }]}
                onPress={() => router.push(`/space/${item.id}` as never)}
              >
                <Avatar
                  color={theme.grape}
                  initial={spaceInitials(item.name)}
                  uri={item.iconUrl}
                  size={52}
                  radius={17}
                />
                <View style={s.spaceInfo}>
                  <View style={s.spaceTopRow}>
                    <Text style={[s.spaceName, { color: theme.ink }]} numberOfLines={1}>{item.name}</Text>
                    {roleLabel ? (
                      <View style={[s.ppl, { backgroundColor: theme.grapeSoft }]}>
                        <Text style={[s.pplText, { color: theme.grape }]}>{roleLabel}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[s.spaceMeta, { color: theme.fg2 }]} numberOfLines={1}>
                    {item.visibility === 'public' ? t('Public space') : t('Private space')}
                    {item.memberCount ? ` · ${item.memberCount} ${t('members')}` : ''}
                  </Text>
                  {item.description ? (
                    <Text style={[s.spaceDesc, { color: theme.fg2 }]} numberOfLines={1}>{item.description}</Text>
                  ) : null}
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <ChannelsSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onChanged={() => { void load(); }}
      />
    </View>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function styles(theme: any) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg },

    // Header (.side-head): surface bg, 1px bottom border. Wordmark + .btn-new.
    header: {
      paddingBottom: 12,
      paddingHorizontal: 16,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
      backgroundColor: theme.surface,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, minWidth: 0 },
    brandGlyph: {
      width: 34,
      height: 34,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // .chats-head h2: Fredoka 600 / 22 / ink (wordmark scale on this tab).
    headerTitle: {
      fontFamily: fonts.displaySemiBold,
      fontSize: 26,
      letterSpacing: -0.3,
      flexShrink: 1,
    },

    // .btn-new: grape pill, 2px #fff border, white 700/13, hard 0 4px 0 grape-deep.
    btnNew: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: radii.pill,
      borderWidth: 2,
      borderColor: '#fff',
      paddingHorizontal: 16,
      paddingVertical: 9,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    btnNewText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#fff' },

    // Section heading (uppercase label).
    sectionHeading: {
      fontFamily: fonts.bodyBold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      paddingHorizontal: spacing[1],
      paddingTop: spacing[4],
      paddingBottom: spacing[2],
    },

    // .crow row: transparent, gap 12, padding 12, radius-lg. No card border/shadow.
    crow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[3],
      borderRadius: radii.lg,
      backgroundColor: 'transparent',
    },
    spaceInfo: { flex: 1, minWidth: 0 },
    spaceTopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    // .crow .name: weight 800 / 15.
    spaceName: { fontFamily: fonts.bodyExtraBold, fontSize: 15, flexShrink: 1 },
    // .crow .preview .txt: 13 / fg-2.
    spaceMeta: { fontFamily: fonts.body, fontSize: 13, color: theme.fg2, marginTop: 3 },
    spaceDesc: { fontFamily: fonts.body, fontSize: 13, marginTop: 2 },
    // .crow .ppl: 10 / 800, grape on grape-soft, pill, padding 2x7, +letter-spacing.
    ppl: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: radii.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pplText: { fontFamily: fonts.bodyExtraBold, fontSize: 10, letterSpacing: 0.4 },

    // Empty state
    emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, backgroundColor: theme.bg },
    emptyArt: {
      width: 76,
      height: 76,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing[4],
    },
    emptyTitle: { fontFamily: fonts.displaySemiBold, fontSize: 19, textAlign: 'center' },
    emptyHint: { fontFamily: fonts.body, fontSize: 14, textAlign: 'center', marginTop: spacing[2], lineHeight: 20 },

    // Sheet (Channels: Create / Browse)
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: {
      backgroundColor: theme.bg,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
      paddingHorizontal: spacing[4],
    },
    sheetTall: { maxHeight: '82%', flexShrink: 1 },
    sheetHandle: {
      width: 38,
      height: 5,
      borderRadius: 3,
      backgroundColor: theme.borderStrong,
      alignSelf: 'center',
      marginTop: 10,
      marginBottom: spacing[2],
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing[3],
    },
    sheetTitle: { fontFamily: fonts.displaySemiBold, fontSize: 19, color: theme.ink },

    // .tabs segmented control: surface-sunken track, active pill = surface + shadow.
    tabsTrack: {
      flexDirection: 'row',
      borderRadius: radii.pill,
      padding: 5,
      marginBottom: spacing[4],
    },
    tab: { flex: 1, paddingVertical: 9, borderRadius: radii.pill, alignItems: 'center' },
    tabActive: { ...shadows.xs },
    tabText: { fontFamily: fonts.bodyBold, fontSize: 14 },

    // .field-style text input (rounded, bordered).
    field: {
      height: 48,
      borderRadius: radii.md,
      borderWidth: 1.5,
      borderColor: theme.border,
      paddingHorizontal: 14,
      fontFamily: fonts.body,
      fontSize: 15,
      color: theme.ink,
      backgroundColor: theme.surface,
      marginBottom: spacing[3],
    },
    searchField: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      height: 46,
      borderRadius: radii.pill,
      paddingHorizontal: 16,
      marginBottom: spacing[3],
    },
    searchFieldInput: { flex: 1, fontFamily: fonts.body, fontSize: 15, color: theme.ink, padding: 0 },

    // Discover row inside the sheet (web: bordered bubble; here a clean row + avatar).
    discoverRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: spacing[2],
    },
    discoverName: { fontFamily: fonts.bodyExtraBold, fontSize: 15, color: theme.ink },

    // .btn-new shaped join button.
    joinBtn: {
      borderRadius: radii.pill,
      borderWidth: 2,
      borderColor: '#fff',
      paddingHorizontal: 16,
      paddingVertical: 8,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    joinBtnText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 13 },

    emptyText: { fontFamily: fonts.body, fontSize: 14, color: theme.fg3, textAlign: 'center', marginTop: spacing[6] },

    // Visibility picker
    visibilityRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: spacing[4],
    },
    visibilityBtn: {
      flex: 1,
      borderWidth: 1.5,
      borderRadius: radii.md,
      paddingVertical: 11,
      paddingHorizontal: 8,
      alignItems: 'center',
    },
    visibilityBtnText: { fontFamily: fonts.bodySemiBold, fontSize: 12, textAlign: 'center' },

    // Primary CTA in the sheet (.btn-new shape, full width).
    primaryBtn: {
      borderRadius: radii.pill,
      borderWidth: 2,
      borderColor: '#fff',
      paddingVertical: 13,
      alignItems: 'center',
      marginTop: spacing[1],
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    primaryBtnText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 15 },
  });
}
