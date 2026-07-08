/**
 * New chat screen.
 * Visually mirrors the web NewChatPanel (apps/narratalk-web/src/panels/NewChatPanel.tsx):
 * a single scrolling column with picked-recipient chips, a "Find people" search
 * (input + Find button), tappable person rows (white bordered bubbles with a
 * round avatar and a "+ Add" / "Added" affordance), a "Your friends" list when
 * not searching, an optional group name, and a sticky footer with a summary and
 * the grape primary action.
 *
 * Behavior is preserved from the previous build:
 * 1. Shows the caller's confirmed friends (listConnections + resolveChatProfiles).
 * 2. Search (findPerson, min 2 chars) via the Find button, the keyboard search
 *    key, or a 350ms debounce as you type.
 * 3. Tap a person to add them. One person -> direct chat, several -> group.
 * 4. Optional group name when more than one person is picked.
 * 5. Create calls createConversation and navigates to the thread. The server's
 *    find-or-create logic returns the existing DM if one already exists.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Line } from 'react-native-svg';
import { useApiToken } from '../src/lib/auth';
import { api, type PersonResult, type ChatProfileDto } from '../src/lib/api';
import { useTheme, fonts, radii } from '../src/theme';
import { Avatar } from '../src/components/Avatar';
import { SearchIcon } from '../src/components/icons';
import { t } from '../src/lib/i18n';

function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

// Avatar tile color, derived from the name so rows feel distinct (matches the
// playful palette: grape, blush, lilac, peach, mint roll over the alphabet).
function tileColor(theme: ReturnType<typeof useTheme>, name: string): string {
  const palette = [theme.grape, theme.blush, theme.lilac, theme.peach, theme.mint, theme.coral];
  const code = (name.trim().charCodeAt(0) || 0) % palette.length;
  return palette[code] ?? theme.grape;
}

// ---------------------------------------------------------------------------
// Local icons (kept local per the reskin rules: do not edit icons.tsx).
// ---------------------------------------------------------------------------

/** Small X for removing a picked chip (web: lucide <X size={14} />). */
function ChipCloseIcon({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1={6} y1={6} x2={18} y2={18} stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      <Line x1={18} y1={6} x2={6} y2={18} stroke={color} strokeWidth={2.4} strokeLinecap="round" />
    </Svg>
  );
}

/** Two interlocking rings (the Group Events / event lockup). */
function RingsGlyph({ size = 22, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 14.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z" />
      <Path d="M15 18.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z" />
    </Svg>
  );
}

/** Right chevron for the Group Events row. */
function ChevronRight({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="m9 18 6-6-6-6" />
    </Svg>
  );
}

export default function NewChatScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  // --- Search state ---
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PersonResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- Friends list ---
  const [friends, setFriends] = useState<PersonResult[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(true);
  const [myId, setMyId] = useState<string | null>(null);

  // --- Selection + create state ---
  const [picked, setPicked] = useState<PersonResult[]>([]);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load confirmed friends on mount.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const bearer = await getToken();
        const [me, conns] = await Promise.all([
          api.whoami(bearer),
          api.listConnections(bearer, false), // confirmed only
        ]);
        if (cancelled) return;
        setMyId(me.identityId);

        const otherIds = conns.map((c) =>
          c.identityA === me.identityId ? c.identityB : c.identityA,
        );
        if (otherIds.length === 0) {
          setFriends([]);
          return;
        }

        const profs: ChatProfileDto[] = await api.resolveChatProfiles(bearer, otherIds).catch(() => []);
        const pm = new Map(profs.map((p) => [p.identityId, p]));
        const list: PersonResult[] = otherIds.map((id) => {
          const p = pm.get(id);
          const item: PersonResult = {
            identityId: id,
            displayName: p?.displayName ?? `${id.slice(0, 8)}...`,
            verificationTier: p?.verificationTier ?? 'unverified',
          };
          if (p?.avatarUrl) item.avatarUrl = p.avatarUrl;
          if (p?.handle) item.handle = p.handle;
          return item;
        });
        if (!cancelled) setFriends(list);
      } catch {
        // Non-fatal: empty friends list.
      } finally {
        if (!cancelled) setFriendsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [getToken]);

  // Run a search now (Find button, keyboard search key, or debounce tail).
  const runSearch = useCallback(async (q: string) => {
    if (q.trim().length < 2) {
      setSearchResults([]);
      setSearched(false);
      return;
    }
    setSearching(true);
    try {
      const bearer = await getToken();
      const results = await api.findPerson(bearer, q);
      setSearchResults(results);
      setSearched(true);
    } catch {
      setSearchResults([]);
      setSearched(true);
    } finally {
      setSearching(false);
    }
  }, [getToken]);

  const onQueryChange = (text: string) => {
    setQuery(text);
    setError(null);
    setSearched(false);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (text.trim().length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = setTimeout(() => { void runSearch(text); }, 350);
  };

  // Immediate search for the Find button / keyboard return.
  const submitSearch = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    void runSearch(query);
  }, [query, runSearch]);

  // Add / remove a person from the selection. (Web: pick / unpick.)
  const pick = useCallback((p: PersonResult) => {
    setPicked((prev) => (prev.some((x) => x.identityId === p.identityId) ? prev : [...prev, p]));
    setQuery('');
    setSearchResults([]);
    setSearched(false);
    setSearching(false);
    setError(null);
  }, []);

  const unpick = useCallback((id: string) => {
    setPicked((prev) => prev.filter((p) => p.identityId !== id));
  }, []);

  const togglePick = useCallback((p: PersonResult) => {
    if (picked.some((x) => x.identityId === p.identityId)) {
      unpick(p.identityId);
    } else {
      pick(p);
    }
  }, [picked, pick, unpick]);

  // Create the conversation (direct if 1, group if more). Mirrors the web panel.
  const create = useCallback(async () => {
    if (creating || picked.length === 0) {
      if (picked.length === 0) setError(t('Add at least one person.'));
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const bearer = await getToken();
      const type = picked.length === 1 ? 'direct' : 'group';
      const input: Parameters<typeof api.createConversation>[1] = {
        type,
        memberIdentityIds: picked.map((p) => p.identityId),
        skipRequestGate: true,
      };
      if (title.trim().length > 0) input.title = title.trim();
      const conv = await api.createConversation(bearer, input);
      // replace so the back stack doesn't put "new-chat" between chats and the conversation.
      router.replace(`/conversation/${conv.id}` as never);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not start conversation.'));
    } finally {
      setCreating(false);
    }
  }, [creating, picked, title, getToken, router]);

  // Search results take priority while there's an active query (web: results.length).
  const hasResults = searchResults.length > 0;
  const showFriends = !hasResults;
  const isGroup = picked.length > 1;
  const canFind = !searching && query.trim().length >= 2;

  const s = styles(theme);

  // A single tappable person row (used for both search results and friends).
  // Web: white card, 1px border, rounded-bubble, w-10 round avatar, name +
  // @handle/location, and a gold "+ Add" / "Added" label on the right.
  const renderRow = (p: PersonResult) => {
    if (p.identityId === myId) return null;
    const chosen = picked.some((x) => x.identityId === p.identityId);
    return (
      <Pressable
        key={p.identityId}
        onPress={() => togglePick(p)}
        style={({ pressed }) => [
          s.row,
          chosen && s.rowChosen,
          pressed && { backgroundColor: theme.surfaceSunken },
        ]}
      >
        <Avatar
          color={tileColor(theme, p.displayName)}
          initial={initial(p.displayName)}
          uri={p.avatarUrl}
          size={40}
        />
        <View style={s.rowBody}>
          <Text style={s.name} numberOfLines={1}>{p.displayName}</Text>
          {p.handle ? (
            <Text style={s.handle} numberOfLines={1}>@{p.handle}</Text>
          ) : p.location ? (
            <Text style={s.handle} numberOfLines={1}>{p.location}</Text>
          ) : null}
        </View>
        <Text style={s.addLabel}>{chosen ? t('Added') : t('+ Add')}</Text>
      </Pressable>
    );
  };

  return (
    <View style={s.root}>
      {/* Header: title left, plain "Cancel" right, 1px bottom border, safe-area top. */}
      <View style={[s.header, { paddingTop: insets.top + 12 }]}>
        <Text style={s.title}>{isGroup ? t('New group') : t('New chat')}</Text>
        <TouchableOpacity
          onPress={() => router.back()}
          style={s.cancelBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          activeOpacity={0.6}
        >
          <Text style={s.cancel}>{t('Cancel')}</Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={s.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={insets.top + 8}
      >
        <ScrollView
          style={s.flex}
          contentContainerStyle={s.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {/* Group Events: auto-composed event groups (Wedding day, more to come) live in the + flow
              now, not Settings. Tapping opens the Group Events screen with its topic picker. */}
          <TouchableOpacity
            onPress={() => router.push('/wedding-group' as never)}
            activeOpacity={0.85}
            style={s.eventCard}
          >
            <View style={s.eventIcon}>
              <RingsGlyph size={22} color={theme.grape} />
            </View>
            <View style={s.eventBody}>
              <Text style={s.eventTitle}>{t('Group Events')}</Text>
              <Text style={s.eventSub} numberOfLines={1}>{t('Auto-create a group for a wedding day or event.')}</Text>
            </View>
            <ChevronRight size={20} color={theme.fg3} />
          </TouchableOpacity>

          {/* Picked recipients (group builder). */}
          {picked.length > 0 ? (
            <View style={s.chipWrap}>
              {picked.map((p) => (
                <View key={p.identityId} style={s.chip}>
                  <Avatar
                    color={tileColor(theme, p.displayName)}
                    initial={initial(p.displayName)}
                    uri={p.avatarUrl}
                    size={24}
                  />
                  <Text style={s.chipText} numberOfLines={1}>{p.displayName}</Text>
                  <TouchableOpacity
                    onPress={() => unpick(p.identityId)}
                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                    accessibilityLabel={`${t('Remove')} ${p.displayName}`}
                  >
                    <ChipCloseIcon size={14} color={theme.grapeDeep} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          ) : null}

          {/* Find people: search field + Find button. */}
          <View style={s.section}>
            <Text style={s.sectionLabel}>{t('Find people')}</Text>
            <View style={s.searchRow}>
              <View style={s.searchBox}>
                <SearchIcon size={17} color={theme.fg3} />
                <TextInput
                  style={s.searchInput}
                  value={query}
                  onChangeText={onQueryChange}
                  onSubmitEditing={submitSearch}
                  placeholder={t('@handle, email, or phone')}
                  placeholderTextColor={theme.fg3}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                />
              </View>
              <TouchableOpacity
                onPress={submitSearch}
                disabled={!canFind}
                activeOpacity={0.85}
                style={[s.findBtn, !canFind && s.findBtnDisabled]}
              >
                {searching ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={s.findBtnText}>{t('Find')}</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Search results, or the "no match" hint after a search. */}
            {hasResults ? (
              <View style={s.list}>
                {searchResults.map(renderRow)}
              </View>
            ) : searched && !searching ? (
              <Text style={s.hint}>
                {t('No match. Find people by exact @handle, email, or phone for now. Name search, photos, and suggestions arrive with NarraGraph.')}
              </Text>
            ) : null}
          </View>

          {/* Your friends: tap to add. Hidden while showing search results. */}
          {showFriends ? (
            friendsLoading ? (
              <View style={s.section}>
                <Text style={s.sectionLabel}>{t('Your friends')}</Text>
                <View style={s.loadingRow}>
                  <ActivityIndicator color={theme.grape} />
                </View>
              </View>
            ) : friends.length > 0 ? (
              <View style={s.section}>
                <Text style={s.sectionLabel}>{t('Your friends')}</Text>
                <View style={s.list}>
                  {friends.map(renderRow)}
                </View>
              </View>
            ) : (
              <Text style={[s.hint, s.hintLoose]}>
                {t('No friends yet. Search above by @handle, email, or phone, or open Discover to add friends.')}
              </Text>
            )
          ) : null}

          {/* Group name (only when building a group). */}
          {isGroup ? (
            <View style={s.section}>
              <Text style={s.sectionLabel}>{t('Group name (optional)')}</Text>
              <TextInput
                style={s.groupNameInput}
                value={title}
                onChangeText={setTitle}
                placeholder={t('Wedding crew, TL Portraitz brief, ...')}
                placeholderTextColor={theme.fg3}
                returnKeyType="done"
              />
            </View>
          ) : null}

          {/* Error. */}
          {error ? (
            <View style={s.errorBox}>
              <Text style={s.errorText}>{error}</Text>
            </View>
          ) : null}
        </ScrollView>

        {/* Footer: summary + grape primary action with the chunky hard shadow. */}
        <View style={[s.footer, { paddingBottom: insets.bottom + 12 }]}>
          <Text style={s.summary} numberOfLines={1}>
            {picked.length === 0
              ? t('add people')
              : picked.length === 1
                ? t('direct chat')
                : `${t('group')} - ${picked.length} ${t('people')}`}
          </Text>
          <TouchableOpacity
            onPress={() => void create()}
            disabled={creating || picked.length === 0}
            activeOpacity={0.85}
            style={[
              s.cta,
              picked.length > 0 ? s.ctaOn : s.ctaOff,
            ]}
          >
            {creating ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={s.ctaText}>
                {isGroup ? t('Create group') : t('Start chat')}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function styles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.bg,
    },
    flex: { flex: 1 },

    // Header (web: px-4 py-3 border-b, title left + Cancel right).
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
      backgroundColor: theme.surface,
    },
    title: {
      fontFamily: fonts.displaySemiBold,
      fontSize: 19,
      color: theme.ink,
    },
    cancelBtn: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radii.bubble,
    },
    cancel: {
      fontSize: 14,
      fontFamily: fonts.bodyMedium,
      color: theme.fg3,
    },

    // Scroll body (web: p-4 space-y-4).
    scrollContent: {
      padding: 16,
      paddingBottom: 24,
    },
    section: {
      marginBottom: 18,
    },

    // Group Events entry card (web parity: a tappable card that opens the event-group composer).
    eventCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radii.bubble,
      paddingHorizontal: 12,
      paddingVertical: 12,
      marginBottom: 18,
    },
    eventIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      backgroundColor: theme.grapeSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    eventBody: { flex: 1, minWidth: 0 },
    eventTitle: {
      fontFamily: fonts.bodySemiBold,
      fontSize: 15,
      color: theme.ink,
    },
    eventSub: {
      fontFamily: fonts.body,
      fontSize: 12,
      color: theme.fg3,
      marginTop: 1,
    },

    // Selected chips (web: rounded-full bg-gold-50 border-gold-200).
    chipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 18,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: theme.grapeSoft,
      borderWidth: 1,
      borderColor: theme.borderStrong,
      borderRadius: radii.pill,
      paddingLeft: 4,
      paddingRight: 9,
      paddingVertical: 4,
      maxWidth: 220,
    },
    chipText: {
      fontFamily: fonts.bodySemiBold,
      fontSize: 13,
      color: theme.ink,
      flexShrink: 1,
    },

    // Section labels (web: text-[11px] uppercase tracking-wide text-gold-600).
    sectionLabel: {
      fontFamily: fonts.bodyBold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      color: theme.grapeDeep,
      marginBottom: 8,
    },

    // Search (web: input flex-1 + navy Find button).
    searchRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 8,
    },
    searchBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      minHeight: 44,
      backgroundColor: theme.surface,
      borderRadius: radii.bubble,
      paddingHorizontal: 14,
      borderWidth: 1,
      borderColor: theme.border,
    },
    searchInput: {
      flex: 1,
      fontFamily: fonts.body,
      fontSize: 15,
      color: theme.ink,
      padding: 0,
    },
    findBtn: {
      minWidth: 64,
      paddingHorizontal: 18,
      borderRadius: radii.bubble,
      backgroundColor: theme.grape,
      alignItems: 'center',
      justifyContent: 'center',
    },
    findBtnDisabled: {
      opacity: 0.5,
    },
    findBtnText: {
      fontFamily: fonts.bodyBold,
      fontSize: 14,
      color: '#fff',
    },

    // Person rows (web: white card, 1px border, rounded-bubble).
    list: {
      marginTop: 8,
      gap: 6,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: radii.bubble,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
    },
    rowChosen: {
      opacity: 0.6,
    },
    rowBody: { flex: 1, minWidth: 0 },
    name: {
      fontFamily: fonts.bodySemiBold,
      fontSize: 14,
      color: theme.ink,
    },
    handle: {
      fontFamily: fonts.body,
      fontSize: 12,
      color: theme.fg3,
      marginTop: 1,
    },
    addLabel: {
      fontFamily: fonts.bodyBold,
      fontSize: 12,
      color: theme.grapeDeep,
      flexShrink: 0,
    },

    // Group name (web: input rounded-bubble border).
    groupNameInput: {
      minHeight: 44,
      backgroundColor: theme.surface,
      borderRadius: radii.bubble,
      paddingHorizontal: 14,
      paddingVertical: 10,
      fontFamily: fonts.body,
      fontSize: 15,
      color: theme.ink,
      borderWidth: 1,
      borderColor: theme.border,
    },

    // Hints + loading.
    hint: {
      fontFamily: fonts.body,
      fontSize: 12,
      color: theme.fg3,
      marginTop: 8,
      lineHeight: 18,
    },
    hintLoose: {
      marginTop: 0,
      marginBottom: 18,
    },
    loadingRow: {
      paddingVertical: 18,
      alignItems: 'flex-start',
    },

    // Error (web: text-red-600 bg-red-50 rounded-bubble).
    errorBox: {
      backgroundColor: theme.coralSoft,
      borderRadius: radii.bubble,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 4,
    },
    errorText: {
      fontFamily: fonts.bodyMedium,
      fontSize: 13,
      color: theme.coral,
    },

    // Footer (web: border-t bg-white p-3, summary left, primary right).
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: theme.border,
      backgroundColor: theme.surface,
    },
    summary: {
      flex: 1,
      fontFamily: fonts.bodySemiBold,
      fontSize: 12,
      color: theme.fg3,
    },
    // Grape chunky primary, matching .btn-new / .primary (0 4px 0 grape-deep
    // hard shadow + 2px white ring), per the reskin token map.
    cta: {
      borderRadius: radii.bubble,
      minHeight: 46,
      minWidth: 120,
      paddingHorizontal: 22,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: '#fff',
    },
    ctaOn: {
      backgroundColor: theme.grape,
      shadowColor: theme.grapeDeep,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    ctaOff: {
      backgroundColor: theme.fg4,
    },
    ctaText: {
      color: '#fff',
      fontFamily: fonts.bodyBold,
      fontSize: 15,
    },
  });
}
