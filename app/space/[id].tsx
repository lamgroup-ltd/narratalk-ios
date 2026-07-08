/**
 * Space detail screen: lists channels inside a space.
 *
 * Each ChannelDto carries a conversationId. Tapping a channel navigates to
 * conversation/[conversationId], reusing the existing thread screen unchanged.
 * This mirrors what the web does: onSelectChannel(ch.conversationId) opens the chat panel.
 *
 * Voice channels (kind: 'voice') are shown but tapping them does nothing in V1
 * (voice/video calls come via LiveKit, not yet wired in the mobile client).
 *
 * Visual source of truth is the WEB ChannelsPanel (apps/narratalk-web/src/panels/
 * Spaces.tsx + design.css). Channel rows reuse the chat-list row language (.crow):
 * transparent row, radius-lg, grape-soft pressed/active state, a small Hash glyph,
 * name in weight 800. Header mirrors the Conversation header (.convo-top): back
 * affordance, 52px squircle space avatar, title + meta, .iconbtn actions. The
 * create-channel control + management menu use the same .btn-new / sheet language
 * as the rest of the app. No confirmation prompts on the happy path (CLAUDE.md #5).
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  Pressable,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Modal,
  Alert,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  KeyboardAvoidingView,
  RefreshControl,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApiToken } from '../../src/lib/auth';
import { api, type ChannelDto, type SpaceDto } from '../../src/lib/api';
import { useTheme, fonts, spacing, radii } from '../../src/theme';
import { Avatar } from '../../src/components/Avatar';
import { AddIcon, CloseCircleIcon, MoreIcon } from '../../src/components/icons';
import { t } from '../../src/lib/i18n';
import Svg, { Path } from 'react-native-svg';

// Hash glyph matching the web <Hash />.
function HashIcon({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
    </Svg>
  );
}

// Volume glyph for voice channels.
function VoiceIcon({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M11 5 6 9H2v6h4l5 4V5z" />
      <Path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <Path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </Svg>
  );
}

// Back chevron (matches the Conversation header back affordance).
function BackChevron({ color, size = 26 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="m15 6-6 6 6 6" />
    </Svg>
  );
}

function spaceInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] as string).slice(0, 2).toUpperCase();
  const first = (parts[0] as string)[0] ?? '';
  const last = (parts[parts.length - 1] as string)[0] ?? '';
  return (first + last).toUpperCase();
}

export default function SpaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const getToken = useApiToken();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const [channels, setChannels] = useState<ChannelDto[]>([]);
  const [space, setSpace] = useState<SpaceDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Create channel form
  const [createChOpen, setCreateChOpen] = useState(false);
  const [newChName, setNewChName] = useState('');
  const [newChBusy, setNewChBusy] = useState(false);

  // Management overflow menu
  const [overflowOpen, setOverflowOpen] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const bearer = await getToken();
      // Load channels and space metadata in parallel.
      const [chans, mySpaces] = await Promise.all([
        api.listChannels(bearer, id),
        api.listMySpaces(bearer).catch(() => [] as SpaceDto[]),
      ]);
      setChannels(chans);
      const found = mySpaces.find((s) => s.id === id);
      if (found) setSpace(found);
    } catch {
      // keep whatever we had
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id, getToken]);

  useEffect(() => { void load(); }, [load]);

  const handleRefresh = () => {
    setRefreshing(true);
    void load();
  };

  const handleChannelPress = (ch: ChannelDto) => {
    if (ch.kind === 'voice') return; // V1: voice calls not yet wired in mobile
    router.push(`/conversation/${ch.conversationId}` as never);
  };

  const handleCreateChannel = async () => {
    const name = newChName.trim().replace(/\s+/g, '-').toLowerCase();
    if (!name || !id) return;
    setNewChBusy(true);
    try {
      const bearer = await getToken();
      const ch = await api.createChannel(bearer, id, { name });
      setNewChName('');
      setCreateChOpen(false);
      await load();
      // Navigate straight into the new channel.
      router.push(`/conversation/${ch.conversationId}` as never);
    } catch {
      // Keep the form open for retry, but say it failed (a mute Add button reads as broken).
      Alert.alert(t('Could not create channel'), t('Check your connection and try again.'));
    } finally {
      setNewChBusy(false);
    }
  };

  const handleLeave = () => {
    Alert.alert(
      t('Leave space'),
      t('You will no longer see this space or its channels.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Leave'),
          style: 'destructive',
          onPress: async () => {
            try {
              const bearer = await getToken();
              await api.leaveSpace(bearer, id);
              router.back();
            } catch {
              // The user CONFIRMED leaving; nothing happening reads as a broken button.
              // (Owner gets 409 by design, but the menu only offers Leave to non-owners.)
              Alert.alert(t('Could not leave'), t('Check your connection and try again.'));
            }
          },
        },
      ],
    );
    setOverflowOpen(false);
  };

  const handleDelete = () => {
    Alert.alert(
      t('Delete space'),
      t('This will permanently delete the space and all its channels. This cannot be undone.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              const bearer = await getToken();
              await api.deleteSpace(bearer, id);
              router.back();
            } catch {
              // Confirmed destructive action; failure must be visible, the space is still live.
              Alert.alert(t('Could not delete'), t('The space was not deleted. Check your connection and try again.'));
            }
          },
        },
      ],
    );
    setOverflowOpen(false);
  };

  const s = ss(theme);
  const canManage = space?.myRole === 'owner' || space?.myRole === 'admin';
  const spaceName = space?.name || t('Channels');

  if (loading) {
    return (
      <View style={[s.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={theme.grape} size="large" />
      </View>
    );
  }

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      {/* Header (.convo-top): surface bg, 1px bottom border, back + avatar + meta + actions. */}
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} style={s.backBtn} hitSlop={8} accessibilityLabel={t('Back')}>
          <BackChevron color={theme.grape} size={26} />
        </TouchableOpacity>

        {/* Space icon (squircle, .crow .av scale at this density). */}
        <Avatar
          color={theme.grape}
          initial={spaceInitials(spaceName)}
          uri={space?.iconUrl}
          size={40}
          radius={14}
        />

        <View style={s.headerCenter}>
          <Text style={[s.headerTitle, { color: theme.ink }]} numberOfLines={1}>{spaceName}</Text>
          {space ? (
            <Text style={[s.headerSub, { color: theme.fg3 }]} numberOfLines={1}>
              {space.visibility === 'public' ? t('Public space') : t('Private space')}
              {space.memberCount ? ` · ${space.memberCount} ${t('members')}` : ''}
            </Text>
          ) : null}
        </View>

        {/* Create channel (.iconbtn, owner/admin only). */}
        {canManage ? (
          <TouchableOpacity
            onPress={() => setCreateChOpen(true)}
            style={[s.iconbtn, { backgroundColor: theme.surfaceSunken }]}
            hitSlop={8}
            activeOpacity={0.7}
            accessibilityLabel={t('New channel')}
          >
            <AddIcon size={19} color={theme.fg2} strokeWidth={2.4} />
          </TouchableOpacity>
        ) : null}

        {/* Management overflow (.iconbtn). */}
        <TouchableOpacity
          onPress={() => setOverflowOpen(true)}
          style={[s.iconbtn, { backgroundColor: theme.surfaceSunken }]}
          hitSlop={8}
          activeOpacity={0.7}
          accessibilityLabel={t('Space options')}
        >
          <MoreIcon size={19} color={theme.fg2} />
        </TouchableOpacity>
      </View>

      {/* Channel list */}
      {channels.length === 0 ? (
        <View style={s.emptyWrap}>
          <View style={[s.emptyArt, { backgroundColor: theme.grapeSoft }]}>
            <HashIcon color={theme.grape} size={32} />
          </View>
          <Text style={[s.emptyTitle, { color: theme.ink }]}>{t('No channels yet.')}</Text>
          {canManage ? (
            <TouchableOpacity
              style={[s.btnNew, { backgroundColor: theme.grape, shadowColor: theme.grapeDeep, marginTop: spacing[4] }]}
              onPress={() => setCreateChOpen(true)}
              activeOpacity={0.85}
            >
              <AddIcon size={16} color="#fff" strokeWidth={2.6} />
              <Text style={s.btnNewText}>{t('Add a channel')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={channels}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingHorizontal: spacing[3], paddingBottom: insets.bottom + spacing[4] }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.grape} />
          }
          ListHeaderComponent={<Text style={[s.sectionHeading, { color: theme.fg3 }]}>{t('Channels')}</Text>}
          renderItem={({ item }) => {
            const isVoice = item.kind === 'voice';
            return (
              // Row mirrors the web channel row: hash glyph + name, grape-soft on press.
              <Pressable
                style={({ pressed }) => [
                  s.crow,
                  isVoice && s.crowVoice,
                  pressed && !isVoice && { backgroundColor: theme.grapeSoft },
                ]}
                onPress={() => handleChannelPress(item)}
              >
                {isVoice ? (
                  <VoiceIcon color={theme.fg3} size={18} />
                ) : (
                  <HashIcon color={theme.fg3} size={18} />
                )}
                <View style={s.channelInfo}>
                  <Text style={[s.channelName, { color: isVoice ? theme.fg2 : theme.ink }]} numberOfLines={1}>
                    {item.name}
                  </Text>
                  {item.topic ? (
                    <Text style={[s.channelTopic, { color: theme.fg3 }]} numberOfLines={1}>{item.topic}</Text>
                  ) : null}
                </View>
                {isVoice ? (
                  <View style={[s.voicePill, { backgroundColor: theme.surfaceSunken }]}>
                    <Text style={[s.voicePillText, { color: theme.fg3 }]}>{t('Voice')}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          }}
        />
      )}

      {/* Create channel bottom sheet */}
      <Modal visible={createChOpen} animationType="slide" transparent onRequestClose={() => setCreateChOpen(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setCreateChOpen(false)} />
          <View style={[s.sheet, { paddingBottom: spacing[6] + insets.bottom }]}>
            <View style={s.sheetHandle} />
            <View style={s.sheetHeader}>
              <Text style={s.sheetTitle}>{t('New channel')}</Text>
              <TouchableOpacity onPress={() => setCreateChOpen(false)} hitSlop={8}>
                <CloseCircleIcon size={22} color={theme.fg3} />
              </TouchableOpacity>
            </View>
            <TextInput
              style={s.field}
              placeholder={t('new-channel')}
              placeholderTextColor={theme.fg3}
              value={newChName}
              onChangeText={setNewChName}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={() => void handleCreateChannel()}
              autoFocus
            />
            <TouchableOpacity
              style={[s.primaryBtn, { backgroundColor: theme.grape, shadowColor: theme.grapeDeep }, (!newChName.trim() || newChBusy) && { opacity: 0.5 }]}
              onPress={() => void handleCreateChannel()}
              disabled={!newChName.trim() || newChBusy}
              activeOpacity={0.85}
            >
              {newChBusy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={s.primaryBtnText}>{t('Create channel')}</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Management overflow modal */}
      {overflowOpen ? (
        <Modal transparent animationType="fade" onRequestClose={() => setOverflowOpen(false)}>
          <TouchableWithoutFeedback onPress={() => setOverflowOpen(false)}>
            <View style={s.menuOverlay}>
              <TouchableWithoutFeedback>
                <View style={[s.menuCard, { paddingBottom: spacing[3] + insets.bottom }]}>
                  <View style={s.sheetHandle} />
                  {/* Leave space (everyone except the owner, who deletes instead) */}
                  {space?.myRole !== 'owner' ? (
                    <TouchableOpacity style={s.menuItem} onPress={handleLeave} activeOpacity={0.75}>
                      <Text style={[s.menuItemText, { color: theme.ink }]}>{t('Leave space')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {/* Delete space (owner only) */}
                  {space?.myRole === 'owner' ? (
                    <>
                      <View style={[s.menuDivider, { backgroundColor: theme.border }]} />
                      <TouchableOpacity style={s.menuItem} onPress={handleDelete} activeOpacity={0.75}>
                        <Text style={[s.menuItemText, { color: theme.coral }]}>{t('Delete space')}</Text>
                      </TouchableOpacity>
                    </>
                  ) : null}
                  {/* Cancel */}
                  <View style={[s.menuDivider, { backgroundColor: theme.border }]} />
                  <TouchableOpacity
                    style={s.menuItem}
                    onPress={() => setOverflowOpen(false)}
                    activeOpacity={0.75}
                  >
                    <Text style={[s.menuItemText, { color: theme.fg2 }]}>{t('Cancel')}</Text>
                  </TouchableOpacity>
                </View>
              </TouchableWithoutFeedback>
            </View>
          </TouchableWithoutFeedback>
        </Modal>
      ) : null}
    </View>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ss(theme: any) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg },

    // Header (.convo-top): surface bg, 1px bottom border, gap 12.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 10,
      paddingVertical: Platform.OS === 'ios' ? 10 : 12,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
      backgroundColor: theme.surface,
    },
    backBtn: { width: 30, height: 38, alignItems: 'center', justifyContent: 'center' },

    headerCenter: { flex: 1, justifyContent: 'center', minWidth: 0 },
    // .convo-top name: weight 800 / 16.
    headerTitle: { fontFamily: fonts.bodyExtraBold, fontSize: 16 },
    headerSub: { fontFamily: fonts.bodyMedium, fontSize: 11, marginTop: 1 },

    // .iconbtn: 38x38, radius 12, surface-sunken bg.
    iconbtn: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },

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

    // Channel row (.crow language): transparent, gap 10, radius-lg, no card border.
    crow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: spacing[3],
      paddingVertical: 11,
      borderRadius: radii.lg,
      backgroundColor: 'transparent',
    },
    crowVoice: { opacity: 0.7 },
    channelInfo: { flex: 1, minWidth: 0 },
    // .crow .name: weight 800 / 15.
    channelName: { fontFamily: fonts.bodyExtraBold, fontSize: 15 },
    channelTopic: { fontFamily: fonts.body, fontSize: 12, marginTop: 2 },
    voicePill: { height: 24, paddingHorizontal: 10, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
    voicePillText: { fontFamily: fonts.bodySemiBold, fontSize: 11 },

    // Empty state
    emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, backgroundColor: theme.bg },
    emptyArt: {
      width: 72,
      height: 72,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing[4],
    },
    emptyTitle: { fontFamily: fonts.displaySemiBold, fontSize: 19, textAlign: 'center' },

    // .btn-new: grape pill, 2px #fff border, white 700/13, hard 0 4px 0 grape-deep.
    btnNew: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: radii.pill,
      borderWidth: 2,
      borderColor: '#fff',
      paddingHorizontal: 16,
      paddingVertical: 10,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    btnNewText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 14 },

    // Create channel sheet
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: {
      backgroundColor: theme.bg,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
      paddingHorizontal: spacing[4],
    },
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
      marginBottom: spacing[4],
    },
    primaryBtn: {
      borderRadius: radii.pill,
      borderWidth: 2,
      borderColor: '#fff',
      paddingVertical: 13,
      alignItems: 'center',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    primaryBtnText: { color: '#fff', fontFamily: fonts.bodyBold, fontSize: 15 },

    // Management overflow
    menuOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.4)',
      justifyContent: 'flex-end',
    },
    menuCard: {
      backgroundColor: theme.surface,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
      overflow: 'hidden',
    },
    menuItem: {
      paddingHorizontal: 20,
      paddingVertical: 16,
    },
    menuItemText: { fontFamily: fonts.bodySemiBold, fontSize: 16, textAlign: 'center' },
    menuDivider: { height: 1, marginHorizontal: 16 },
  });
}
