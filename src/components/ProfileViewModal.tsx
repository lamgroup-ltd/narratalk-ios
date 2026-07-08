/**
 * ProfileViewModal -- mobile parity of apps/narratalk-web/src/components/ProfileViewModal.tsx.
 *
 * Shows another person's profile: avatar (tap for fullscreen lightbox), display name,
 * @handle, verification badge, location, status message, bio, and a Message button.
 *
 * Usage: render when the user taps the other person's name/avatar in a conversation header.
 * Pass `identityId` and `bearer`. The component resolves the profile internally via
 * api.resolveChatProfiles so it can be dropped anywhere without external data fetching.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  TouchableWithoutFeedback,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { api, mediaUrl, type ChatProfileDto } from '../lib/api';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';

// --- Helpers mirroring web profile-cache.ts avatarColor / avatarInitials ---

const AVATAR_COLORS = [
  '#C98BB0', '#8E6B5A', '#2F5FCC', '#E63950', '#6C3FC7',
  '#E05A3A', '#009973', '#C4785A', '#344C7A', '#A0845C',
];

function avatarColor(identityId: string): string {
  let hash = 0;
  for (let i = 0; i < identityId.length; i++) {
    hash = (hash * 31 + identityId.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] as string;
}

function avatarInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] as string).slice(0, 2).toUpperCase();
  const first = (parts[0] as string)[0] ?? '';
  const last = (parts[parts.length - 1] as string)[0] ?? '';
  return (first + last).toUpperCase();
}

/** Mirrors web VerifiedBadge tier logic: any verified tier gets a checkmark. */
function verificationLabel(tier: string): string {
  switch (tier) {
    case 'official': return 'official';
    case 'business': return 'business';
    case 'vendor': return 'vendor';
    case 'professional': return 'pro';
    case 'individual': return 'id';
    default: return '';
  }
}

interface ProfileViewModalProps {
  /** The NarraID of the person whose profile to display. */
  identityId: string;
  /** API bearer token for the current session. */
  bearer: string;
  /** Called when the modal should be dismissed. */
  onClose: () => void;
}

export function ProfileViewModal({ identityId, bearer, onClose }: ProfileViewModalProps) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [profile, setProfile] = useState<ChatProfileDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState(false);
  const [messageBusy, setMessageBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Load the profile on mount.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const results = await api.resolveChatProfiles(bearer, [identityId]);
        if (!cancelled) setProfile(results[0] ?? null);
      } catch {
        // leave null; UI shows skeleton state
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [bearer, identityId]);

  const handleMessage = useCallback(async () => {
    if (messageBusy) return;
    setMessageBusy(true);
    try {
      const convo = await api.createConversation(bearer, {
        type: 'direct',
        memberIdentityIds: [identityId],
        skipRequestGate: true,
      });
      onClose();
      router.push(`/conversation/${convo.id}` as never);
    } catch {
      // ignore; stay open so the user can try again
    } finally {
      setMessageBusy(false);
    }
  }, [bearer, identityId, messageBusy, onClose, router]);

  // Safety actions reachable straight from the profile card (no need to open a thread first).
  const handleBlock = useCallback(() => {
    Alert.alert(
      t('Block this person?'),
      t('They will not be able to message you, and you will not see their messages.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Block'),
          style: 'destructive',
          onPress: () => {
            setActionBusy(true);
            void api
              .blockIdentity(bearer, identityId)
              .then(() => onClose())
              .catch(() => {})
              .finally(() => setActionBusy(false));
          },
        },
      ],
    );
  }, [bearer, identityId, onClose]);

  const handleReport = useCallback(() => {
    Alert.alert(
      t('Report this person?'),
      t('Our team will review this account. They will not be told.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Report'),
          style: 'destructive',
          onPress: () => {
            setActionBusy(true);
            void api
              .fileReport(bearer, { targetType: 'account', targetId: identityId, reason: 'spam' })
              .then(() => onClose())
              .catch(() => {})
              .finally(() => setActionBusy(false));
          },
        },
      ],
    );
  }, [bearer, identityId, onClose]);

  const s = ss(theme, insets.top);

  const name = profile?.displayName ?? '…';
  const avatarUrl = profile?.avatarUrl;
  const badgeLabel = profile ? verificationLabel(profile.verificationTier) : '';

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent={Platform.OS === 'android'}
    >
      {/* Scrim */}
      <TouchableWithoutFeedback onPress={onClose} accessibilityLabel={t('Close')}>
        <View style={s.scrim} />
      </TouchableWithoutFeedback>

      {/* Card */}
      <View style={s.card} pointerEvents="box-none">
        {/* Close button */}
        <TouchableOpacity
          style={s.closeBtn}
          onPress={onClose}
          hitSlop={10}
          accessibilityLabel={t('Close')}
        >
          <Text style={s.closeBtnText}>{'×'}</Text>
        </TouchableOpacity>

        <ScrollView
          style={s.scroll}
          contentContainerStyle={s.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {loading ? (
            <ActivityIndicator color={theme.primary} style={{ marginVertical: 32 }} />
          ) : (
            <>
              {/* Avatar -- tappable when a real image is present */}
              <TouchableOpacity
                onPress={() => { if (avatarUrl) setLightbox(true); }}
                activeOpacity={avatarUrl ? 0.8 : 1}
                style={s.avatarWrap}
                accessibilityLabel={avatarUrl ? t('View photo') : undefined}
              >
                {avatarUrl ? (
                  <Image
                    source={{ uri: mediaUrl(avatarUrl) }}
                    style={s.avatarImage}
                    resizeMode="cover"
                    accessibilityLabel={name}
                  />
                ) : (
                  <View style={[s.avatarFallback, { backgroundColor: avatarColor(identityId) }]}>
                    <Text style={s.avatarInitials}>{avatarInitials(name)}</Text>
                  </View>
                )}
              </TouchableOpacity>

              {/* Name + verification badge */}
              <View style={s.nameRow}>
                <Text style={s.displayName} numberOfLines={2}>{name}</Text>
                {badgeLabel ? (
                  <View style={[s.verBadge, { backgroundColor: theme.primary }]}>
                    <Text style={s.verBadgeText}>{badgeLabel}</Text>
                  </View>
                ) : null}
              </View>

              {/* Handle */}
              {profile?.handle ? (
                <Text style={[s.handle, { color: theme.fg3 }]}>@{profile.handle}</Text>
              ) : null}

              {/* Location */}
              {profile?.location ? (
                <Text style={[s.location, { color: theme.fg3 }]}>{profile.location}</Text>
              ) : null}

              {/* Status message */}
              {profile?.statusMessage ? (
                <View style={s.statusRow}>
                  <Text style={[s.statusQuote, { color: theme.primary }]}>{'“'}</Text>
                  <Text style={[s.statusText, { color: theme.fg2 }]} numberOfLines={2}>
                    {profile.statusMessage}
                  </Text>
                </View>
              ) : null}

              {/* Bio */}
              {profile?.bio ? (
                <Text style={[s.bio, { color: theme.fg2 }]}>{profile.bio}</Text>
              ) : (
                <Text style={[s.bioEmpty, { color: theme.fg3 }]}>{t('No biography yet.')}</Text>
              )}

              {/* Message button */}
              <TouchableOpacity
                style={[s.messageBtn, { backgroundColor: theme.primary }, messageBusy && s.messageBtnBusy]}
                onPress={() => void handleMessage()}
                disabled={messageBusy}
                activeOpacity={0.85}
                accessibilityLabel={t('Message')}
              >
                {messageBusy ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={s.messageBtnText}>{t('Message')}</Text>
                )}
              </TouchableOpacity>

              {/* Safety actions: block or report without having to open a conversation first. */}
              <View style={s.safetyRow}>
                <TouchableOpacity
                  style={[s.safetyBtn, { borderColor: theme.border }]}
                  onPress={handleBlock}
                  disabled={actionBusy}
                  activeOpacity={0.75}
                >
                  <Text style={[s.safetyBtnText, { color: theme.fg2 }]}>{t('Block')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.safetyBtn, { borderColor: theme.border }]}
                  onPress={handleReport}
                  disabled={actionBusy}
                  activeOpacity={0.75}
                >
                  <Text style={[s.safetyBtnText, { color: theme.coral }]}>{t('Report')}</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </ScrollView>
      </View>

      {/* Fullscreen lightbox */}
      {lightbox && avatarUrl ? (
        <TouchableWithoutFeedback onPress={() => setLightbox(false)} accessibilityLabel={t('Close photo')}>
          <View style={s.lightbox}>
            <Image
              source={{ uri: mediaUrl(avatarUrl) }}
              style={s.lightboxImage}
              resizeMode="contain"
              accessibilityLabel={name}
            />
          </View>
        </TouchableWithoutFeedback>
      ) : null}
    </Modal>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ss(theme: any, topInset: number) {
  return StyleSheet.create({
    scrim: {
      ...StyleSheet.absoluteFill,
      backgroundColor: 'rgba(20,16,24,0.55)',
    },
    card: {
      position: 'absolute',
      top: Math.max(topInset + 52, 80),
      left: '5%',
      right: '5%',
      maxHeight: '70%',
      backgroundColor: theme.surface,
      borderRadius: 20,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.18,
      shadowRadius: 20,
      elevation: 12,
      overflow: 'hidden',
    },
    closeBtn: {
      position: 'absolute',
      top: 12,
      right: 14,
      zIndex: 10,
      padding: 4,
    },
    closeBtnText: {
      fontSize: 22,
      color: theme.fg3,
      lineHeight: 24,
      fontWeight: '400',
    },
    scroll: { flex: 1 },
    scrollContent: {
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 24,
      paddingBottom: 20,
    },

    avatarWrap: { marginBottom: 12 },
    avatarImage: {
      width: 96,
      height: 96,
      borderRadius: 16,
    },
    avatarFallback: {
      width: 96,
      height: 96,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarInitials: {
      fontSize: 32,
      fontWeight: '700',
      color: '#fff',
    },

    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
      justifyContent: 'center',
      marginBottom: 4,
    },
    displayName: {
      fontSize: 18,
      fontWeight: '700',
      color: theme.ink,
      textAlign: 'center',
    },
    verBadge: {
      borderRadius: 10,
      paddingHorizontal: 6,
      paddingVertical: 2,
      marginLeft: 4,
    },
    verBadgeText: {
      fontSize: 10,
      color: '#fff',
      fontWeight: '700',
      textTransform: 'uppercase',
    },

    handle: {
      fontSize: 13,
      marginBottom: 2,
    },
    location: {
      fontSize: 12,
      marginBottom: 6,
    },

    statusRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      marginVertical: 6,
      gap: 4,
      maxWidth: '100%',
    },
    statusQuote: {
      fontSize: 18,
      lineHeight: 22,
    },
    statusText: {
      fontSize: 13,
      fontStyle: 'italic',
      flex: 1,
      lineHeight: 18,
    },

    bio: {
      fontSize: 13,
      lineHeight: 20,
      textAlign: 'center',
      marginTop: 8,
      marginBottom: 16,
    },
    bioEmpty: {
      fontSize: 12,
      marginTop: 8,
      marginBottom: 16,
    },

    messageBtn: {
      width: '100%',
      borderRadius: 24,
      paddingVertical: 12,
      alignItems: 'center',
      marginTop: 4,
    },
    messageBtnBusy: { opacity: 0.6 },
    safetyRow: { flexDirection: 'row', gap: 10, marginTop: 10, width: '100%' },
    safetyBtn: { flex: 1, borderRadius: 22, borderWidth: 1, paddingVertical: 10, alignItems: 'center' },
    safetyBtnText: { fontSize: 14, fontWeight: '600' },
    messageBtnText: {
      color: '#fff',
      fontSize: 15,
      fontWeight: '700',
    },

    // Lightbox
    lightbox: {
      ...StyleSheet.absoluteFill,
      backgroundColor: 'rgba(0,0,0,0.88)',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 200,
    },
    lightboxImage: {
      width: '100%',
      height: '80%',
    },
  });
}
