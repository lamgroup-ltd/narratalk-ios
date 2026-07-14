/**
 * Group info / group-management screen for NarraTalk mobile.
 *
 * Reached from a group conversation's header. The [id] route param is the
 * conversationId. Shows the group identity (avatar + title + member count), the
 * active member list with owner/admin chips, and (for the owner or an admin) an
 * "Add people" picker drawn from my confirmed connections. A danger zone at the
 * bottom offers Leave (hidden for the owner, who the backend blocks from leaving)
 * and Archive.
 *
 * Data: api.getConversation + api.listConversationMembers for the roster,
 * api.resolveChatProfiles to turn identityIds into names + avatars,
 * api.listConnections for the add picker. Mutations: addConversationMembers,
 * removeConversationMember, leaveConversation, archiveConversation. My identity
 * comes from api.whoami (mirrors app/calls.tsx). My role is my member row's role,
 * and owner/admin gates the management controls (the backend also enforces via RLS).
 *
 * Design: matches the app's design system (Fredoka + Manrope, blush palette,
 * circle avatars, indigo-tinted soft shadows). The header / back button, the
 * loading / error states, and the card shapes mirror app/files/[id].tsx and
 * app/calls.tsx.
 *
 * House style: no em dashes, plain language.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Image,
  Modal,
  Alert,
  TextInput,
} from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polyline } from 'react-native-svg';

import { useApiToken } from '../../src/lib/auth';
import {
  api,
  mediaUrl,
  type ConversationSummaryDto,
  type ConversationMember,
  type ChatProfileDto,
  type Connection,
} from '../../src/lib/api';
import { useTheme, fonts, radii } from '../../src/theme';
import { t } from '../../src/lib/i18n';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Avatar fallback palette, matching app/calls.tsx and app/moments.tsx.
const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

/** Circular avatar with image or initial fallback. Mirrors app/calls.tsx `Av`. */
function Av({ profile, id, label, size = 44 }: { profile?: ChatProfileDto; id: string; label?: string; size?: number }) {
  const color = AV_COLORS[hashIndex(id, AV_COLORS.length)] ?? '#C9A0DE';
  if (profile?.avatarUrl) {
    return (
      <Image
        source={{ uri: mediaUrl(profile.avatarUrl) }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  const initial = ((label || profile?.displayName || '?')[0] ?? '?').toUpperCase();
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: color, alignItems: 'center', justifyContent: 'center',
      }}
    >
      <Text style={{ color: '#fff', fontFamily: fonts.bodyBold, fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

/** A display name for a member, falling back to a shortened identityId. */
function nameFor(id: string, profiles: Map<string, ChatProfileDto>): string {
  const p = profiles.get(id);
  return (p?.displayName || '').trim() || id.slice(0, 8);
}

/** The other party in a connection is whichever side is not me. */
function otherSide(c: Connection, myId: string): string {
  return c.identityA === myId ? c.identityB : c.identityA;
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function GroupScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = Array.isArray(id) ? id[0] : id;

  const [conv, setConv] = useState<ConversationSummaryDto | null>(null);
  const [members, setMembers] = useState<ConversationMember[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [myId, setMyId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add-people modal state.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);

  // Rename modal state.
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renaming, setRenaming] = useState(false);

  // Resolve a batch of identityIds into the profile map (non-fatal on failure).
  const resolveInto = useCallback(async (tok: string, ids: string[]) => {
    const want = Array.from(new Set(ids));
    if (want.length === 0) return;
    try {
      const resolved = await api.resolveChatProfiles(tok, want);
      setProfiles((prev) => {
        const next = new Map(prev);
        for (const p of resolved) next.set(p.identityId, p);
        return next;
      });
    } catch {
      // Names fall back to the identity short code; non-fatal.
    }
  }, []);

  const load = useCallback(async () => {
    if (!conversationId) {
      setError(t('Missing conversation.'));
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const tok = await getToken();

      const [me, conversation, memberList, conns] = await Promise.all([
        api.whoami(tok),
        api.getConversation(tok, conversationId),
        api.listConversationMembers(tok, conversationId),
        // Connections drive the add picker. Non-fatal if it fails (e.g. for a DM).
        api.listConnections(tok).catch(() => [] as Connection[]),
      ]);

      setMyId(me.identityId);
      setConv(conversation);
      setMembers(memberList);
      setConnections(conns);
      setError(null);

      // Resolve names + avatars for everyone we may render: members and the
      // other side of each connection (the add picker).
      const ids = [
        ...memberList.map((m) => m.identityId),
        ...conns.map((c) => otherSide(c, me.identityId)),
      ];
      await resolveInto(tok, ids);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not load this group.'));
    } finally {
      setLoading(false);
    }
  }, [conversationId, getToken, resolveInto]);

  // Load on mount and refresh whenever the screen regains focus (e.g. after a
  // mutation on another screen), mirroring app/calls.tsx.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Re-fetch the roster and resolve any new faces after a mutation. Keeps the
  // member list fresh without a full screen reload.
  const refreshMembers = useCallback(async () => {
    if (!conversationId) return;
    try {
      const tok = await getToken();
      const memberList = await api.listConversationMembers(tok, conversationId);
      setMembers(memberList);
      await resolveInto(tok, memberList.map((m) => m.identityId));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not refresh members.'));
    }
  }, [conversationId, getToken, resolveInto]);

  // Active members only, and a few derived flags.
  const activeMembers = useMemo(
    () => members.filter((m) => m.state === 'active'),
    [members],
  );
  const activeIds = useMemo(
    () => new Set(activeMembers.map((m) => m.identityId)),
    [activeMembers],
  );
  const myRole = useMemo(
    () => members.find((m) => m.identityId === myId)?.role,
    [members, myId],
  );
  const myState = useMemo(
    () => members.find((m) => m.identityId === myId)?.state,
    [members, myId],
  );
  const isOwnerOrAdmin = myRole === 'owner' || myRole === 'admin';
  const amActiveMember = myState === 'active';
  const isGroup = (conv?.type ?? 'group') === 'group';
  const title = (conv?.title || '').trim() || t('Group');

  // Connections I can still add: confirmed-or-not, but not already active here,
  // and never myself. Each entry is the other party's identityId.
  const addableIds = useMemo(() => {
    if (!myId) return [] as string[];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const c of connections) {
      const other = otherSide(c, myId);
      if (!other || other === myId) continue;
      if (activeIds.has(other)) continue;
      if (seen.has(other)) continue;
      seen.add(other);
      out.push(other);
    }
    return out;
  }, [connections, myId, activeIds]);

  // --- Actions ---

  const openPicker = () => {
    setSelected(new Set());
    setPickerOpen(true);
  };

  const openRename = () => {
    setRenameDraft((conv?.title || '').trim());
    setRenameOpen(true);
  };

  const confirmRename = async () => {
    if (!conversationId || renaming) return;
    const next = renameDraft.trim();
    const prev = (conv?.title || '').trim();
    if (!next || next === prev) {
      setRenameOpen(false);
      return;
    }
    try {
      setRenaming(true);
      const tok = await getToken();
      setConv((c) => (c ? { ...c, title: next } : c));
      const updated = await api.renameConversation(tok, conversationId, next);
      setConv(updated);
    } catch (e) {
      setConv((c) => (c ? { ...c, title: prev || undefined } : c));
      setError(e instanceof Error ? e.message : t('Could not rename this group.'));
    } finally {
      setRenaming(false);
      setRenameOpen(false);
    }
  };

  const toggleSelected = (personId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  };

  const confirmAdd = async () => {
    if (!conversationId || selected.size === 0 || adding) return;
    try {
      setAdding(true);
      const tok = await getToken();
      await api.addConversationMembers(tok, conversationId, Array.from(selected));
      setPickerOpen(false);
      setSelected(new Set());
      await refreshMembers();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not add people.'));
    } finally {
      setAdding(false);
    }
  };

  const confirmRemove = (member: ConversationMember) => {
    const name = nameFor(member.identityId, profiles);
    Alert.alert(
      t('Remove member'),
      t('Remove {name}?').replace('{name}', name),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Remove'),
          style: 'destructive',
          onPress: async () => {
            if (!conversationId) return;
            try {
              const tok = await getToken();
              await api.removeConversationMember(tok, conversationId, member.identityId);
              await refreshMembers();
            } catch (e) {
              setError(e instanceof Error ? e.message : t('Could not remove this member.'));
            }
          },
        },
      ],
    );
  };

  const confirmLeave = () => {
    Alert.alert(
      t('Leave group'),
      t('You will stop receiving messages from this group. You can be added back later.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Leave'),
          style: 'destructive',
          onPress: async () => {
            if (!conversationId) return;
            try {
              const tok = await getToken();
              await api.leaveConversation(tok, conversationId);
              router.replace('/(tabs)/chats' as never);
            } catch (e) {
              setError(e instanceof Error ? e.message : t('Could not leave this group.'));
            }
          },
        },
      ],
    );
  };

  const confirmArchive = () => {
    Alert.alert(
      t('Archive conversation'),
      t('This hides the conversation from your list. It comes back if there is new activity.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Archive'),
          onPress: async () => {
            if (!conversationId) return;
            try {
              const tok = await getToken();
              await api.archiveConversation(tok, conversationId);
              router.replace('/(tabs)/chats' as never);
            } catch (e) {
              setError(e instanceof Error ? e.message : t('Could not archive this conversation.'));
            }
          },
        },
      ],
    );
  };

  // --- Render ---

  const memberCountLabel = `${activeMembers.length} ${activeMembers.length === 1 ? t('member') : t('members')}`;

  return (
    <View style={[styles.root, { backgroundColor: th.bg }]}>
      {/* Header: surface bg, 1px bottom border, safe-area top. Mirrors settings.tsx. */}
      <View style={[styles.header, { backgroundColor: th.surface, borderBottomColor: th.border, paddingTop: insets.top + 14 }]}>
        <TouchableOpacity
          onPress={() => { if (router.canGoBack()) router.back(); }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.backBtn}
          accessibilityLabel={t('Back')}
        >
          <ChevronLeft color={th.ink} size={22} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: th.ink }]}>{t('Group info')}</Text>
        <View style={styles.backBtn} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={th.primary} size="large" />
        </View>
      ) : error && !conv ? (
        <View style={styles.center}>
          <Text style={[styles.errorText, { color: th.fg3 }]}>{error}</Text>
          <TouchableOpacity onPress={() => void load()} style={[styles.retryBtn, { backgroundColor: th.grape }]} activeOpacity={0.85}>
            <Text style={styles.retryText}>{t('Retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 40 }]}
        >
          {/* A) Group identity card. Tap title to rename (any member can). */}
          <View style={[styles.identity, { backgroundColor: th.surface, borderColor: th.border }]}>
            <Av id={conversationId ?? 'group'} label={title} size={84} />
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={isGroup ? openRename : undefined}
              disabled={!isGroup}
              accessibilityLabel={isGroup ? t('Rename group') : undefined}
            >
              <Text style={[styles.identityTitle, { color: th.ink, fontFamily: th.fontDisplay }]} numberOfLines={2}>
                {title}
              </Text>
            </TouchableOpacity>
            <Text style={[styles.identitySub, { color: th.fg3 }]}>{memberCountLabel}</Text>
          </View>

          {/* If a non-fatal error happened after the first load, surface it inline. */}
          {error ? (
            <Text style={[styles.inlineError, { color: th.coral }]}>{error}</Text>
          ) : null}

          {/* B) Add people (owner / admin only). */}
          {isOwnerOrAdmin ? (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={openPicker}
              style={[styles.addRow, { backgroundColor: th.surface, borderColor: th.border }]}
            >
              <View style={[styles.addIcon, { backgroundColor: th.grapeSoft }]}>
                <PlusGlyph color={th.grapeDeep} size={20} />
              </View>
              <Text style={[styles.addLabel, { color: th.ink }]}>{t('Add people')}</Text>
              <ChevronRight color={th.fg3} size={18} />
            </TouchableOpacity>
          ) : null}

          {/* C) Members section. */}
          <Text style={[styles.sectionLabel, { color: th.grape }]}>{t('Members')}</Text>
          <View style={styles.memberList}>
            {activeMembers.map((m) => {
              const profile = profiles.get(m.identityId);
              const isMe = m.identityId === myId;
              const showRemove = isOwnerOrAdmin && m.role !== 'owner' && !isMe;
              const baseName = nameFor(m.identityId, profiles);
              return (
                <View
                  key={m.identityId}
                  style={[styles.memberRow, { backgroundColor: th.surface, borderColor: th.border }]}
                >
                  <Av profile={profile} id={m.identityId} size={44} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.memberName, { color: th.ink }]} numberOfLines={1}>
                      {baseName}
                      {isMe ? <Text style={{ color: th.fg3 }}>{`  ${t('(You)')}`}</Text> : null}
                    </Text>
                  </View>
                  {/* Role chip for owner / admin (soft grape chip, mirrors the app's small chips). */}
                  {isGroup && m.role === 'owner' ? (
                    <View style={[styles.chip, { backgroundColor: th.grapeSoft }]}>
                      <Text style={[styles.chipText, { color: th.grapeDeep }]}>{t('Owner')}</Text>
                    </View>
                  ) : isGroup && m.role === 'admin' ? (
                    <View style={[styles.chip, { backgroundColor: th.grapeSoft }]}>
                      <Text style={[styles.chipText, { color: th.grapeDeep }]}>{t('Admin')}</Text>
                    </View>
                  ) : null}
                  {showRemove ? (
                    <TouchableOpacity
                      onPress={() => confirmRemove(m)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      style={[styles.removeBtn, { backgroundColor: th.coralSoft }]}
                      accessibilityLabel={t('Remove member')}
                    >
                      <CloseGlyph color={th.coral} size={15} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}
          </View>

          {/* D) Danger zone. */}
          <View style={styles.danger}>
            {amActiveMember && myRole !== 'owner' ? (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={confirmLeave}
                style={[styles.dangerBtn, { backgroundColor: th.surface, borderColor: th.border }]}
              >
                <LeaveGlyph color={th.coral} size={18} />
                <Text style={[styles.dangerText, { color: dangerColor(th) }]}>{t('Leave group')}</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={confirmArchive}
              style={[styles.dangerBtn, { backgroundColor: th.surface, borderColor: th.border }]}
            >
              <ArchiveGlyph color={th.coral} size={18} />
              <Text style={[styles.dangerText, { color: dangerColor(th) }]}>{t('Archive conversation')}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {/* Add-people picker modal. Transparent, slides up from the bottom. */}
      <Modal
        visible={pickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => { if (!adding) setPickerOpen(false); }}
      >
        <View style={styles.modalScrim}>
          <View style={[styles.sheet, { backgroundColor: th.surface, paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: th.border }]} />
            </View>
            <Text style={[styles.sheetTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('Add people')}</Text>

            {addableIds.length === 0 ? (
              <Text style={[styles.sheetEmpty, { color: th.fg3 }]}>{t('No one left to add.')}</Text>
            ) : (
              <ScrollView style={styles.sheetList} showsVerticalScrollIndicator={false}>
                {addableIds.map((personId) => {
                  const profile = profiles.get(personId);
                  const isOn = selected.has(personId);
                  return (
                    <TouchableOpacity
                      key={personId}
                      activeOpacity={0.7}
                      onPress={() => toggleSelected(personId)}
                      style={styles.pickRow}
                    >
                      <Av profile={profile} id={personId} size={40} />
                      <Text style={[styles.pickName, { color: th.ink }]} numberOfLines={1}>
                        {nameFor(personId, profiles)}
                      </Text>
                      <View
                        style={[
                          styles.check,
                          isOn
                            ? { backgroundColor: th.grape, borderColor: th.grape }
                            : { backgroundColor: 'transparent', borderColor: th.borderStrong },
                        ]}
                      >
                        {isOn ? <CheckGlyph color="#fff" size={13} /> : null}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            <View style={styles.sheetActions}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => { if (!adding) setPickerOpen(false); }}
                style={[styles.sheetCancel, { borderColor: th.border }]}
              >
                <Text style={[styles.sheetCancelText, { color: th.fg2 }]}>{t('Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={adding || selected.size === 0}
                onPress={() => void confirmAdd()}
                style={[
                  styles.sheetAdd,
                  { backgroundColor: th.grape, opacity: adding || selected.size === 0 ? 0.5 : 1 },
                ]}
              >
                {adding ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.sheetAddText}>
                    {selected.size > 0 ? `${t('Add')} (${selected.size})` : t('Add')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Rename-group modal. Any member can rename. */}
      <Modal
        visible={renameOpen}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!renaming) setRenameOpen(false); }}
      >
        <View style={[styles.modalScrim, styles.centerScrim]}>
          <View style={[styles.renameCard, { backgroundColor: th.surface }]}>
            <Text style={[styles.sheetTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>{t('Rename group')}</Text>
            <TextInput
              value={renameDraft}
              onChangeText={setRenameDraft}
              placeholder={t('Group name')}
              placeholderTextColor={th.fg3}
              maxLength={80}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => void confirmRename()}
              style={[styles.renameInput, { color: th.ink, borderColor: th.border, backgroundColor: th.surfaceSunken }]}
            />
            <View style={styles.sheetActions}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => { if (!renaming) setRenameOpen(false); }}
                style={[styles.sheetCancel, { borderColor: th.border }]}
              >
                <Text style={[styles.sheetCancelText, { color: th.fg2 }]}>{t('Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={renaming || !renameDraft.trim()}
                onPress={() => void confirmRename()}
                style={[
                  styles.sheetAdd,
                  { backgroundColor: th.grape, opacity: renaming || !renameDraft.trim() ? 0.5 : 1 },
                ]}
              >
                {renaming ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.sheetAddText}>{t('Save')}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/** Tasteful danger text color: theme coral when present, otherwise a muted red. */
function dangerColor(th: { coral?: string }): string {
  return th.coral || '#C0392B';
}

// ---------------------------------------------------------------------------
// Inline SVG icons (no native dep, matching the app's inline-SVG convention)
// ---------------------------------------------------------------------------

function ChevronLeft({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="15 18 9 12 15 6" />
    </Svg>
  );
}

function ChevronRight({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="9 18 15 12 9 6" />
    </Svg>
  );
}

function PlusGlyph({ color, size = 20 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

function CloseGlyph({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}

function CheckGlyph({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
      <Polyline points="20 6 9 17 4 12" />
    </Svg>
  );
}

function LeaveGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <Path d="M16 17l5-5-5-5M21 12H9" />
    </Svg>
  );
}

function ArchiveGlyph({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M3 7h18v3H3zM5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9M10 14h4" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    paddingBottom: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontFamily: fonts.displaySemiBold },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  errorText: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingHorizontal: 32 },
  retryBtn: { borderRadius: radii.pill, paddingVertical: 9, paddingHorizontal: 22 },
  retryText: { color: '#fff', fontSize: 14, fontFamily: fonts.bodyBold },

  scroll: { paddingHorizontal: 16, paddingTop: 16 },

  // A) Group identity card.
  identity: {
    alignItems: 'center',
    gap: 12,
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  identityTitle: { fontSize: 21, textAlign: 'center' },
  identitySub: { fontSize: 13, fontFamily: fonts.bodyMedium, marginTop: -4 },

  inlineError: { fontSize: 12.5, fontFamily: fonts.bodyMedium, textAlign: 'center', marginTop: 12 },

  // B) Add-people row.
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 16,
  },
  addIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  addLabel: { flex: 1, fontSize: 14.5, fontFamily: fonts.bodyBold },

  // Section label. Matches the files.tsx / settings.tsx section-header treatment.
  sectionLabel: {
    fontSize: 11,
    fontFamily: fonts.bodyBold,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginTop: 22,
    marginBottom: 10,
  },

  // C) Member rows: bordered rounded-bubble white card.
  memberList: { gap: 8 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  memberName: { fontSize: 14.5, fontFamily: fonts.bodyBold },

  // Soft role chip.
  chip: { borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 11, fontFamily: fonts.bodyBold, textTransform: 'uppercase', letterSpacing: 0.4 },

  removeBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },

  // D) Danger zone.
  danger: { gap: 8, marginTop: 24 },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  dangerText: { fontSize: 14.5, fontFamily: fonts.bodyBold },

  // Add-people modal.
  modalScrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: 16,
    paddingTop: 10,
    maxHeight: '80%',
  },
  sheetHandleWrap: { alignItems: 'center', paddingBottom: 8 },
  sheetHandle: { width: 40, height: 5, borderRadius: 3 },
  sheetTitle: { fontSize: 19, textAlign: 'center', marginBottom: 12 },
  sheetEmpty: { fontSize: 14, fontFamily: fonts.body, textAlign: 'center', paddingVertical: 28 },
  sheetList: { flexGrow: 0 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  pickName: { flex: 1, fontSize: 14.5, fontFamily: fonts.bodySemiBold },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },

  // Overrides modalScrim's flex-end so the rename card sits centered on screen.
  centerScrim: { justifyContent: 'center', alignItems: 'center' },
  renameCard: {
    padding: 20,
    borderRadius: radii.xl,
    width: '86%',
    maxWidth: 380,
  },
  renameInput: {
    borderWidth: 1,
    borderRadius: radii.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: fonts.body,
  },

  sheetActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  sheetCancel: {
    flex: 1,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelText: { fontSize: 14.5, fontFamily: fonts.bodyBold },
  sheetAdd: {
    flex: 1,
    borderRadius: radii.pill,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetAddText: { color: '#fff', fontSize: 14.5, fontFamily: fonts.bodyBold },
});
