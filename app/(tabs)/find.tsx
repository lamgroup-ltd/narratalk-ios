/**
 * Find tab: visual mirror of the WEB DiscoverPanel (apps/narratalk-web/src/panels/DiscoverPanel.tsx).
 *
 * The web is the source of truth. Layout + tokens match it 1:1 (token map: navy -> ink,
 * gold -> grape, cream-50 -> surface, cream/cream-100 -> bg, cream-200 -> border). The web
 * panel uses the legacy navy/gold/cream Tailwind bridge, which in the Girly theme resolves to
 * ink (#4A3A55) / grape (#C98BB0) / surface (#FFF) / bg (#FFF7F5) / border (#F1E5E5).
 *
 * Sections, in web order:
 *   1. Header: "Friends & people" + QR icon button (web header QrCode button -> /qr screen here).
 *   2. Invite row: grape "Invite friends to NarraTalk" button + square outline QR button + hint.
 *   3. Find from contacts: full-width outline button + hint (matches web contacts section).
 *   4. Search: bordered input + ink "Find" button; bare divided result rows.
 *   5. Invite CTA (email/phone that matches no one).
 *   6. Friend requests (Accept / Decline).
 *   7. People you may know (suggestions from NarraGraph).
 *   8. Friends list (Message button).
 *
 * The QR add-friend experience (scan + my code) lives in app/qr.tsx. The header QR button pushes there.
 *
 * Person rows use the shared circular Avatar (src/components/Avatar.tsx, now circular).
 * Action buttons mirror the web `btn`/`connectButton` exactly: Message/Find = ink bg + cream
 * text; Connect/Accept = grape bg + cream text; Decline = outline; "Requested"/"You" = muted text.
 */
import React, {
  useState, useEffect, useCallback, useRef, useMemo,
} from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ActivityIndicator, ScrollView,
  Share, Alert,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ContactsLegacy from 'expo-contacts/legacy';
import { requestPermissionsAsync as requestContactsPermissionsAsync } from 'expo-contacts';
import * as Crypto from 'expo-crypto';
import { useApiToken } from '../../src/lib/auth';
import { api, type Connection, type Suggestion, type ChatProfileDto, type PersonResult } from '../../src/lib/api';
import { useTheme, fonts, radii } from '../../src/theme';
import { Avatar } from '../../src/components/Avatar';
import { t } from '../../src/lib/i18n';
import { useRouter, useFocusEffect } from 'expo-router';

function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

/**
 * QR glyph (local to this screen so we never touch the shared icons file).
 * Three finder squares + scattered modules, stroke-based to match the icon set.
 */
function QrGlyph({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={3.5} y={3.5} width={6} height={6} rx={1.6} stroke={color} strokeWidth={1.9} />
      <Rect x={14.5} y={3.5} width={6} height={6} rx={1.6} stroke={color} strokeWidth={1.9} />
      <Rect x={3.5} y={14.5} width={6} height={6} rx={1.6} stroke={color} strokeWidth={1.9} />
      <Path d="M14.5 14.5h2.5v2.5M20.5 14.5v6M14.5 20.5h2.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Person row (shared by search, contacts, requests, suggestions, friends).
// Web `Row`: flex justify-between, py-2. Avatar w-10 h-10 (40px) rounded-full,
// name text-sm (14) font-medium ink, sub text-[11px] navy-400 (fg3).
// ---------------------------------------------------------------------------

function PersonRow({
  profile,
  name,
  sub,
  right,
}: {
  profile?: ChatProfileDto | null;
  name: string;
  sub?: string;
  right: React.ReactNode;
}) {
  const t_ = useTheme();
  return (
    <View style={rowStyles.row}>
      <View style={rowStyles.left}>
        <Avatar
          color={t_.ink}
          initial={initial(name)}
          uri={profile?.avatarUrl ?? undefined}
          size={40}
        />
        <View style={rowStyles.nameBlock}>
          <Text style={[rowStyles.name, { color: t_.ink }]} numberOfLines={1}>{name}</Text>
          {sub ? <Text style={[rowStyles.sub, { color: t_.fg3 }]} numberOfLines={1}>{sub}</Text> : null}
        </View>
      </View>
      <View style={rowStyles.rightSlot}>{right}</View>
    </View>
  );
}

const rowStyles = StyleSheet.create({
  // web .Row: flex items-center justify-between gap-3 py-2
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  // web left cluster: gap-3 (12)
  left: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, gap: 12 },
  nameBlock: { flex: 1, minWidth: 0 },
  // web: text-sm font-medium navy -> 14 / Manrope 500 / ink
  name: { fontSize: 14, fontFamily: fonts.bodyMedium },
  // web: text-[11px] navy-400 -> 11 / fg3
  sub: { fontSize: 11, marginTop: 2, fontFamily: fonts.body },
  // web right slot: gap-2 (8)
  rightSlot: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 8 },
});

// ---------------------------------------------------------------------------
// Web section title: text-[11px] uppercase tracking-wide text-gold-600, mb-2.
// gold-600 maps to the grape accent in the Girly theme.
// ---------------------------------------------------------------------------

function SectionTitle({ label }: { label: string }) {
  const t_ = useTheme();
  return <Text style={[sectionStyles.title, { color: t_.grapeDeep }]}>{label.toUpperCase()}</Text>;
}

const sectionStyles = StyleSheet.create({
  title: { fontSize: 11, fontFamily: fonts.bodyBold, letterSpacing: 0.5, marginBottom: 8 },
});

// ---------------------------------------------------------------------------
// Web `btn`: rounded-bubble px-3 py-1.5 text-xs font-medium, disabled:opacity-50.
// Variants mirror the web connectButton:
//   primary (Message/Find) = navy bg + cream text  -> ink bg + bg(cream) text
//   accent  (Connect/Accept/Invite) = gold bg + cream text -> grape bg + cream text
//   outline (Decline) = border + navy-500 text -> border + fg2 text
// ---------------------------------------------------------------------------

function Btn({
  label,
  onPress,
  variant = 'accent',
  disabled,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'accent' | 'outline';
  disabled?: boolean;
}) {
  const t_ = useTheme();
  const bg =
    variant === 'primary' ? t_.ink
      : variant === 'accent' ? t_.grape
      : 'transparent';
  const textColor =
    variant === 'outline' ? t_.fg2 : t_.bg;
  const borderColor = variant === 'outline' ? t_.border : 'transparent';

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.75}
      style={[
        btnStyles.btn,
        { backgroundColor: bg, borderColor, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      <Text style={[btnStyles.label, { color: textColor }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const btnStyles = StyleSheet.create({
  // web: rounded-bubble (24) px-3 (12) py-1.5 (6) text-xs (12) font-medium
  btn: { borderRadius: radii.bubble, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1 },
  label: { fontSize: 12, fontFamily: fonts.bodyMedium },
});

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export default function FindScreen() {
  const t_ = useTheme();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  // --- identity ---
  const [myIdentityId, setMyIdentityId] = useState<string | null>(null);
  // Stable ref so refresh() can read the current identity id without being in its dep array.
  // Without this, every whoami resolution recreates the refresh callback, which causes the
  // useEffect([refresh]) to re-fire immediately, producing a duplicate resolve burst on mount.
  const myIdentityIdRef = useRef<string | null>(null);
  const [myQrLink, setMyQrLink] = useState('');

  // --- connections / suggestions ---
  const [connections, setConnections] = useState<Connection[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());

  // --- search ---
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PersonResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- busy / error ---
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // --- invite ---
  const [inviteState, setInviteState] = useState<'idle' | 'inviting' | 'done' | 'unavailable' | 'error'>('idle');
  const [inviteCopied] = useState(false);

  // --- contacts discovery ---
  // Mirrors web scanContactHashes + matchContacts flow.
  type ContactMatch = { identityId: string; displayName: string; avatarUrl?: string };
  const [contactMatches, setContactMatches] = useState<ContactMatch[]>([]);
  const [contactScanState, setContactScanState] = useState<'idle' | 'scanning' | 'denied' | 'done'>('idle');

  const inviteTarget = useMemo(() => detectInviteTarget(query), [query]);

  // ---------------------------------------------------------------------------
  // Bootstrap: whoami
  // ---------------------------------------------------------------------------

  useEffect(() => {
    (async () => {
      try {
        const bearer = await getToken();
        const me = await api.whoami(bearer);
        myIdentityIdRef.current = me.identityId;
        setMyIdentityId(me.identityId);
        setMyQrLink(`https://narratalk.app/?ref=${me.identityId}`);
      } catch { /* not fatal */ }
    })();
  }, [getToken]);

  // ---------------------------------------------------------------------------
  // Refresh connections + suggestions
  // ---------------------------------------------------------------------------

  // refresh reads myIdentityId from a ref (not state) so the callback reference stays stable.
  // If myIdentityId were a dep, every whoami resolution would produce a new callback reference,
  // which would cause the useEffect([refresh]) interval to restart and fire an extra burst of
  // resolveChatProfiles calls immediately after mount.
  const refresh = useCallback(async () => {
    try {
      const bearer = await getToken();
      const [conns, suggs] = await Promise.all([
        api.listConnections(bearer, true).catch(() => [] as Connection[]),
        api.listSuggestions(bearer).catch(() => [] as Suggestion[]),
      ]);
      setConnections(conns);
      setSuggestions(suggs);

      // Read current identity id from ref (stable, no render cycle).
      const meId = myIdentityIdRef.current;
      if (!meId && conns.length === 0 && suggs.length === 0) return;
      const ids = new Set<string>();
      for (const c of conns) {
        ids.add(meId && c.identityA === meId ? c.identityB : c.identityA);
      }
      for (const s of suggs) ids.add(s.identityId);
      const list = [...ids];
      if (list.length) {
        const ps = await api.resolveChatProfiles(bearer, list).catch(() => [] as ChatProfileDto[]);
        setProfiles(new Map(ps.map((p) => [p.identityId, p])));
      }
    } catch { /* ignore */ }
  }, [getToken]);

  // Poll connections/suggestions only while the Find tab is FOCUSED. expo-router keeps tab
  // screens mounted, so a bare setInterval kept hitting 3 endpoints every 30s even while the
  // user was on Chats/Photowall. useFocusEffect tears the interval down on blur (battery + network).
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const interval = setInterval(() => void refresh(), 30000);
      return () => clearInterval(interval);
    }, [refresh]),
  );

  // ---------------------------------------------------------------------------
  // Connection helpers (mirrors web sideOf / statusOf / connIdFor)
  // ---------------------------------------------------------------------------

  const sideOf = (c: Connection) => {
    const iAmA = c.identityA === myIdentityId;
    return {
      other: iAmA ? c.identityB : c.identityA,
      mine: iAmA ? c.confirmedByA : c.confirmedByB,
      theirs: iAmA ? c.confirmedByB : c.confirmedByA,
    };
  };

  const friends = connections.filter((c) => { const s = sideOf(c); return s.mine && s.theirs; });
  const incoming = connections.filter((c) => { const s = sideOf(c); return s.theirs && !s.mine; });

  const statusOf = (id: string): 'friend' | 'pending' | 'incoming' | 'none' => {
    const c = connections.find((x) => x.identityA === id || x.identityB === id);
    if (!c) return 'none';
    const s = sideOf(c);
    if (s.mine && s.theirs) return 'friend';
    if (s.theirs && !s.mine) return 'incoming';
    return 'pending';
  };

  const connIdFor = (id: string) =>
    connections.find((x) => x.identityA === id || x.identityB === id)?.id;

  const nameOf = (id: string, fallback?: string) =>
    profiles.get(id)?.displayName ?? fallback ?? `${id.slice(0, 8)}…`;

  const subOf = (id: string): string | undefined => {
    const p = profiles.get(id);
    return [p?.handle ? `@${p.handle}` : '', p?.location ?? ''].filter(Boolean).join(' · ') || undefined;
  };

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('action_failed'));
    } finally {
      setBusy(null);
    }
  };

  // Open a DM (find-or-create) and navigate.
  const openDm = async (targetId: string) => {
    try {
      const bearer = await getToken();
      const conv = await api.createConversation(bearer, {
        type: 'direct',
        memberIdentityIds: [targetId],
        skipRequestGate: true,
      });
      router.push(`/conversation/${conv.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not open conversation.'));
    }
  };

  // ---------------------------------------------------------------------------
  // Connect button (mirrors web connectButton)
  // ---------------------------------------------------------------------------

  const ConnectButton = ({ id }: { id: string }) => {
    if (id === myIdentityId) return <Text style={[mutedStyles.text, { color: t_.fg3 }]}>{t('You')}</Text>;
    const st = statusOf(id);
    if (st === 'friend') return <Btn label={t('Message')} variant="primary" onPress={() => void openDm(id)} />;
    if (st === 'pending') return <Text style={[mutedStyles.text, { color: t_.fg3 }]}>{t('Requested')}</Text>;
    if (st === 'incoming') {
      const cid = connIdFor(id);
      return (
        <Btn
          label={t('Accept')}
          disabled={busy === `c:${cid}`}
          onPress={() => cid && void act(`c:${cid}`, async () => {
            const bearer = await getToken();
            await api.confirmConnection(bearer, cid);
          })}
        />
      );
    }
    return (
      <Btn
        label={t('+ Connect')}
        disabled={busy === `add:${id}`}
        onPress={() => void act(`add:${id}`, async () => {
          const bearer = await getToken();
          await api.connect(bearer, id);
        })}
      />
    );
  };

  // Separate accept/decline row for the requests section.
  const RequestRow = ({ c }: { c: Connection }) => {
    const id = sideOf(c).other;
    return (
      <PersonRow
        profile={profiles.get(id) ?? null}
        name={nameOf(id)}
        sub={subOf(id)}
        right={
          <>
            <Btn
              label={t('Accept')}
              disabled={busy === `c:${c.id}`}
              onPress={() => void act(`c:${c.id}`, async () => {
                const bearer = await getToken();
                await api.confirmConnection(bearer, c.id);
              })}
            />
            <Btn
              label={t('Decline')}
              variant="outline"
              disabled={busy === `d:${c.id}`}
              onPress={() => void act(`d:${c.id}`, async () => {
                const bearer = await getToken();
                await api.declineConnection(bearer, c.id);
              })}
            />
          </>
        }
      />
    );
  };

  // ---------------------------------------------------------------------------
  // Search (debounced 400 ms)
  // ---------------------------------------------------------------------------

  const doSearch = useCallback(async (q: string) => {
    if (q.trim().length < 2) { setResults([]); setSearched(false); return; }
    setSearching(true);
    setError(null);
    try {
      const bearer = await getToken();
      const r = await api.findPerson(bearer, q);
      setResults(r);
      setSearched(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('search_failed'));
    } finally {
      setSearching(false);
    }
  }, [getToken]);

  const handleQueryChange = (text: string) => {
    setQuery(text);
    setSearched(false);
    setInviteState('idle');
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void doSearch(text), 400);
  };

  // ---------------------------------------------------------------------------
  // Invite
  // ---------------------------------------------------------------------------

  const doInvite = async () => {
    if (!inviteTarget) return;
    setInviteState('inviting');
    setError(null);
    try {
      const bearer = await getToken();
      await api.invite(
        bearer,
        inviteTarget.kind === 'email' ? { email: inviteTarget.value } : { phone: inviteTarget.value },
      );
      setInviteState('done');
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (/invites_not_configured|503/.test(m)) {
        setInviteState('unavailable');
      } else {
        setInviteState('error');
        setError(m || t('invite_failed'));
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Find from contacts (mirrors web scanContactHashes + matchContacts)
  // Hashes phone digits with SHA-256 on device; raw numbers never leave the phone.
  // ---------------------------------------------------------------------------

  const scanContacts = useCallback(async () => {
    setContactScanState('scanning');
    setContactMatches([]);
    try {
      const { status } = await requestContactsPermissionsAsync();
      if (status !== 'granted') {
        setContactScanState('denied');
        Alert.alert(
          t('Contacts access needed'),
          t('Allow NarraTalk to access your contacts to find friends.'),
        );
        return;
      }
      const { data } = await ContactsLegacy.getContactsAsync({
        fields: [ContactsLegacy.Fields.PhoneNumbers],
      });
      const set = new Set<string>();
      for (const contact of data) {
        for (const phone of (contact.phoneNumbers ?? [])) {
          const num = phone.number ?? '';
          const digits = num.replace(/\D/g, '');
          if (digits.length >= 7) {
            const hash = await Crypto.digestStringAsync(
              Crypto.CryptoDigestAlgorithm.SHA256,
              digits,
            );
            set.add(hash);
          }
        }
      }
      const hashes = Array.from(set);
      if (hashes.length === 0) {
        setContactScanState('done');
        return;
      }
      const bearer = await getToken();
      const matches = await api.matchContacts(bearer, hashes).catch(() => [] as ContactMatch[]);
      // Filter out people who are already friends.
      const friendIds = new Set(friends.map((c) => sideOf(c).other));
      const filtered = matches.filter((m) => !friendIds.has(m.identityId) && m.identityId !== myIdentityId);
      setContactMatches(filtered);
      setContactScanState('done');
    } catch {
      setContactScanState('idle');
    }
  }, [getToken, friends, myIdentityId]);

  // ---------------------------------------------------------------------------
  // Share invite link
  // ---------------------------------------------------------------------------

  const shareInvite = async () => {
    if (!myQrLink) return;
    try {
      await Share.share({
        title: 'NarraTalk',
        message: `${t('Join me on NarraTalk so we can chat across languages.')} ${myQrLink}`,
        url: myQrLink,
      });
    } catch { /* dismissed */ }
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <View style={[styles.root, { backgroundColor: t_.bg }]}>
      {/* Header: web "Friends & people" title + QR icon button. Surface bg, 1px bottom border.
          The web Close button is a modal affordance; the iOS Find tab is reached from the chat
          list's people icon, so it has no Close (the tab bar handles navigation). */}
      <View style={[styles.header, { paddingTop: insets.top + 14, backgroundColor: t_.surface, borderBottomColor: t_.border }]}>
        <View style={styles.titleBlock}>
          <Text style={[styles.title, { color: t_.ink }]} numberOfLines={1}>{t('Friends & people')}</Text>
          {incoming.length > 0 ? (
            <View style={[styles.badge, { backgroundColor: t_.grape }]}>
              <Text style={styles.badgeText}>{incoming.length}</Text>
            </View>
          ) : null}
        </View>
        {/* Header QR button removed (per Tan: there were two QR buttons; keep
            only the one in the invite row below). */}
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 28 }} keyboardShouldPersistTaps="handled">

        {/* --- Invite row (web: grape button flex-1 + square outline QR button + hint) --- */}
        <View style={styles.topSection}>
          <View style={styles.inviteRow}>
            <TouchableOpacity
              style={[styles.inviteBtn, { backgroundColor: t_.grape }]}
              onPress={() => void shareInvite()}
              activeOpacity={0.85}
            >
              <Text style={[styles.inviteBtnText, { color: t_.bg }]} numberOfLines={1}>
                {inviteCopied ? t('Invite link copied') : t('Invite friends to NarraTalk')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.inviteQrBtn, { borderColor: t_.border, backgroundColor: t_.surface }]}
              onPress={() => router.push('/qr' as never)}
              activeOpacity={0.75}
              accessibilityLabel={t('My QR code')}
            >
              <QrGlyph size={20} color={t_.ink} />
            </TouchableOpacity>
          </View>
          <Text style={[styles.hint, { color: t_.fg3 }]}>
            {t('Share your link, or let someone scan your QR. Anyone who joins becomes your friend automatically.')}
          </Text>
        </View>

        {/* --- Find from contacts (web: full-width outline button + hint) --- */}
        <View style={styles.topSection}>
          {contactScanState === 'idle' || contactScanState === 'scanning' ? (
            <TouchableOpacity
              style={[styles.contactsBtn, { borderColor: t_.border, backgroundColor: t_.surface, opacity: contactScanState === 'scanning' ? 0.5 : 1 }]}
              onPress={() => void scanContacts()}
              disabled={contactScanState === 'scanning'}
              activeOpacity={0.8}
            >
              <Text style={[styles.contactsBtnText, { color: t_.ink }]}>
                {contactScanState === 'scanning' ? t('Checking your contacts…') : t('Find friends from your contacts')}
              </Text>
            </TouchableOpacity>
          ) : null}
          {contactScanState === 'idle' ? (
            <Text style={[styles.hint, { color: t_.fg3 }]}>
              {t('Match your contacts to find people you know. Numbers are checked privately and never stored.')}
            </Text>
          ) : null}
          {contactScanState === 'denied' ? (
            <Text style={[styles.hint, { color: t_.fg3 }]}>
              {t('Allow contacts access in your phone settings to find friends this way.')}
            </Text>
          ) : null}
          {contactScanState === 'done' ? (
            contactMatches.length > 0 ? (
              <View>
                <SectionTitle label={t('From your contacts')} />
                {contactMatches.map((m, i) => (
                  <View key={m.identityId} style={i > 0 ? [styles.divider, { borderTopColor: t_.border }] : null}>
                    <PersonRow
                      profile={m.avatarUrl ? ({ identityId: m.identityId, displayName: m.displayName, avatarUrl: m.avatarUrl, verificationTier: 'none', acceptsColdMessages: true } as ChatProfileDto) : null}
                      name={m.displayName}
                      right={<ConnectButton id={m.identityId} />}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <Text style={[styles.hint, { color: t_.fg3 }]}>
                {t('No one from your contacts is on NarraTalk yet.')}
              </Text>
            )
          ) : null}
        </View>

        {/* --- Error banner (web: red-50 / red-200) --- */}
        {error ? (
          <View style={[styles.errorBanner, { backgroundColor: t_.coralSoft, borderColor: t_.coral }]}>
            <Text style={{ color: t_.grapeDeep, fontSize: 12, fontFamily: fonts.bodyMedium }}>{error}</Text>
          </View>
        ) : null}

        {/* --- Search (web: bordered input + ink "Find" button; bare divided rows) --- */}
        <View style={[styles.section, styles.sectionBorder, { borderBottomColor: t_.border }]}>
          <View style={styles.searchRow}>
            <TextInput
              value={query}
              onChangeText={handleQueryChange}
              onSubmitEditing={() => void doSearch(query)}
              placeholder={t('Search by name, @handle, email, or phone')}
              placeholderTextColor={t_.fg3}
              style={[styles.searchInput, { color: t_.ink, borderColor: t_.border, backgroundColor: t_.surface }]}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            <TouchableOpacity
              style={[styles.findBtn, { backgroundColor: t_.ink, opacity: searching || query.trim().length < 2 ? 0.5 : 1 }]}
              onPress={() => void doSearch(query)}
              disabled={searching || query.trim().length < 2}
              activeOpacity={0.8}
            >
              {searching ? (
                <ActivityIndicator color={t_.bg} size="small" />
              ) : (
                <Text style={[styles.findBtnText, { color: t_.bg }]}>{t('Find')}</Text>
              )}
            </TouchableOpacity>
          </View>

          {results.length > 0 ? (
            <View style={styles.resultsBlock}>
              {results.map((p, i) => (
                <View key={p.identityId} style={i > 0 ? [styles.divider, { borderTopColor: t_.border }] : null}>
                  <PersonRow
                    profile={p.avatarUrl ? ({ identityId: p.identityId, displayName: p.displayName, avatarUrl: p.avatarUrl, verificationTier: p.verificationTier, acceptsColdMessages: true } as ChatProfileDto) : null}
                    name={p.displayName}
                    sub={[p.handle ? `@${p.handle}` : '', p.location ?? ''].filter(Boolean).join(' · ') || undefined}
                    right={<ConnectButton id={p.identityId} />}
                  />
                </View>
              ))}
            </View>
          ) : searched && !searching && !inviteTarget ? (
            <Text style={[styles.emptyNote, { color: t_.fg3 }]}>
              {t('No match. Try a name, @handle, email, or phone.')}
            </Text>
          ) : null}

          {/* Invite CTA: email/phone with no search results (web grape-soft card) */}
          {inviteTarget && results.length === 0 && !searching && (searched || inviteState !== 'idle') ? (
            <View style={[styles.inviteCard, { backgroundColor: t_.grapeSoft, borderColor: t_.border }]}>
              {inviteState === 'done' ? (
                <Text style={{ fontSize: 11, color: t_.grapeDeep, fontFamily: fonts.bodyMedium, lineHeight: 16 }}>
                  {t('Invitation noted. When they join NarraTalk with')} {inviteTarget.value}{t(", you'll be connected automatically.")}
                </Text>
              ) : inviteState === 'unavailable' || inviteState === 'error' ? (
                <Text style={[styles.emptyNote, { color: t_.fg3, marginTop: 0 }]}>
                  {t('Could not send the invite. Please try again.')}
                </Text>
              ) : (
                <View style={styles.inviteCardRow}>
                  <Text style={{ flex: 1, fontSize: 11, color: t_.fg2, fontFamily: fonts.bodyMedium }} numberOfLines={2}>
                    {t('Not on NarraTalk yet. Invite')} {inviteTarget.value}?
                  </Text>
                  <Btn
                    label={inviteState === 'inviting' ? '…' : t('Invite')}
                    disabled={inviteState === 'inviting'}
                    onPress={() => void doInvite()}
                  />
                </View>
              )}
            </View>
          ) : null}
        </View>

        {/* --- Friend requests (web section, divided rows) --- */}
        <View style={[styles.section, styles.sectionBorder, { borderBottomColor: t_.border }]}>
          <SectionTitle label={`${t('Friend requests')}${incoming.length ? ` (${incoming.length})` : ''}`} />
          {incoming.length === 0 ? (
            <Text style={[styles.emptyNote, { color: t_.fg3 }]}>{t('No pending requests.')}</Text>
          ) : (
            incoming.map((c, i) => (
              <View key={c.id} style={i > 0 ? [styles.divider, { borderTopColor: t_.border }] : null}>
                <RequestRow c={c} />
              </View>
            ))
          )}
        </View>

        {/* --- People you may know (web section, divided rows) --- */}
        <View style={[styles.section, styles.sectionBorder, { borderBottomColor: t_.border }]}>
          <SectionTitle label={t('People you may know')} />
          {suggestions.length === 0 ? (
            <Text style={[styles.emptyNote, { color: t_.fg3 }]}>
              {t("Nothing yet. Connect with people and as the network grows we'll suggest friends of friends.")}
            </Text>
          ) : (
            suggestions.map((s, i) => (
              <View key={s.identityId} style={i > 0 ? [styles.divider, { borderTopColor: t_.border }] : null}>
                <PersonRow
                  profile={profiles.get(s.identityId) ?? null}
                  name={nameOf(s.identityId, s.displayName)}
                  sub={
                    s.reason.kind === 'mutual_connections'
                      ? `${s.reason.mutualCount} mutual ${s.reason.mutualCount === 1 ? 'friend' : 'friends'}`
                      : t('Same business')
                  }
                  right={<ConnectButton id={s.identityId} />}
                />
              </View>
            ))
          )}
        </View>

        {/* --- Friends list (web final section, divided rows) --- */}
        <View style={styles.section}>
          <SectionTitle label={`${t('Friends')}${friends.length ? ` (${friends.length})` : ''}`} />
          {friends.length === 0 ? (
            <Text style={[styles.emptyNote, { color: t_.fg3 }]}>{t('No friends yet. Find people above and connect.')}</Text>
          ) : (
            friends.map((c, i) => {
              const id = sideOf(c).other;
              return (
                <View key={c.id} style={i > 0 ? [styles.divider, { borderTopColor: t_.border }] : null}>
                  <PersonRow
                    profile={profiles.get(id) ?? null}
                    name={nameOf(id)}
                    sub={subOf(id)}
                    right={<Btn label={t('Message')} variant="primary" onPress={() => void openDm(id)} />}
                  />
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

    </View>
  );
}

// web "Requested" / "You": text-[11px] navy-400.
const mutedStyles = StyleSheet.create({
  text: { fontSize: 11, fontFamily: fonts.bodyMedium },
});

/** Detect whether a query string looks like an email or phone to show the invite CTA. */
function detectInviteTarget(q: string): { kind: 'email' | 'phone'; value: string } | null {
  const trimmed = q.trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed)) return { kind: 'email', value: trimmed };
  const digits = trimmed.replace(/[^0-9]/g, '');
  if ((trimmed.startsWith('+') || digits.length >= 7) && digits.length >= 7) return { kind: 'phone', value: trimmed };
  return null;
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: { flex: 1 },

  // Header: web modal header is text-base (16) font-semibold; here it is the
  // tab header. Surface bg + 1px bottom border, safe-area top. px-5 (20).
  header: {
    paddingBottom: 14,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleBlock: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  // web h2: text-base font-semibold. Fredoka here for the native title feel.
  title: { fontSize: 19, fontFamily: fonts.displaySemiBold, flexShrink: 1 },
  // grape count badge (matches the chats-screen requests badge).
  badge: { minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { color: '#fff', fontSize: 11, fontFamily: fonts.bodyBold },

  // web header .iconbtn: 38x38, radius 12, surface-sunken.
  iconBtn: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginLeft: 10 },

  // Top sections (invite, contacts): web px-5 pt-4 (no bottom border).
  topSection: { paddingHorizontal: 20, paddingTop: 16 },

  // Bordered sections (search, requests, suggestions, friends): web px-5 py-4 border-b.
  section: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16 },
  sectionBorder: { borderBottomWidth: 1 },

  // web .Row divide-y divide-cream-100 (border between consecutive rows).
  divider: { borderTopWidth: StyleSheet.hairlineWidth },

  // Invite row: grape flex-1 button + square outline QR button (web flex gap-2).
  inviteRow: { flexDirection: 'row', gap: 8 },
  // web: rounded-bubble (24) px-4 (16) py-2.5 (10) text-sm (14) font-semibold.
  inviteBtn: { flex: 1, borderRadius: radii.bubble, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  inviteBtnText: { fontSize: 14, fontFamily: fonts.bodySemiBold },
  // web square QR button: rounded-bubble border px-3, square-ish.
  inviteQrBtn: { width: 46, borderRadius: radii.bubble, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 10 },

  // web hint: mt-1.5 text-center text-[11px] navy-400.
  hint: { fontSize: 11, textAlign: 'center', marginTop: 6, lineHeight: 16, fontFamily: fonts.body },

  // web contacts button: w-full rounded-bubble border px-4 py-2.5 text-sm font-medium.
  contactsBtn: { borderRadius: radii.bubble, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center' },
  contactsBtnText: { fontSize: 14, fontFamily: fonts.bodyMedium },

  // web error: mx-5 mt-3 text-xs, rounded-bubble px-3 py-2.
  errorBanner: { marginHorizontal: 20, marginTop: 12, borderRadius: radii.bubble, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },

  // Search: web flex gap-2 (input + Find button).
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  // web input: flex-1 rounded-bubble border px-3 py-2 text-sm.
  searchInput: { flex: 1, borderRadius: radii.bubble, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontFamily: fonts.body, fontSize: 14 },
  // web Find button: rounded-bubble navy px-4 text-sm font-medium.
  findBtn: { borderRadius: radii.bubble, paddingHorizontal: 16, minWidth: 56, alignItems: 'center', justifyContent: 'center' },
  findBtnText: { fontSize: 14, fontFamily: fonts.bodyMedium },

  // web results: mt-1 divide-y.
  resultsBlock: { marginTop: 4 },

  // web empty notes: text-[11px] navy-400 mt-2.
  emptyNote: { fontSize: 11, marginTop: 6, lineHeight: 16, fontFamily: fonts.body },

  // web invite CTA card: mt-2 rounded-bubble bg-cream-100 border px-3 py-2.
  inviteCard: { marginTop: 8, borderRadius: radii.bubble, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  inviteCardRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
