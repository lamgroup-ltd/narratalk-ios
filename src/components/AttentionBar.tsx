/**
 * AttentionBar -- the "needs your attention" bar at the top of the conversation thread.
 *
 * Mirrors apps/narratalk-web/src/components/AttentionBar.tsx behavior exactly.
 *
 * Two surfaces, shown one at a time (proposal takes priority):
 *   1. Address proposals: someone set how you two address each other, awaiting your approval.
 *      Approve / Deny / dismiss (snooze server-side). Approving writes the reciprocal terms and
 *      triggers an address-updated callback so the register re-loads.
 *   2. Relationship question: when the AI could not infer the register from the conversation, the
 *      question is raised here (never as a mid-chat interrupt, per Principle 5). The user picks a
 *      role; a sensible default address for the language is stored immediately. Prefer not to say
 *      and Ask me later (dismissible) are always offered.
 *
 * Seamless UX principle (CLAUDE.md Principle 5): a TAP is the answer. We never show a confirm
 * dialog after the user picks a relationship. The pick fires immediately in the background.
 *
 * Placement: rendered at the top of the message list (above the FlatList content) by the
 * conversation screen. It renders null when there is nothing to show.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { api, type AddressProposalDto } from '../lib/api';
import { RELATIONSHIP_ROLES, addressChoices } from '@narratalk/domain';
import { t } from '../lib/i18n';
import { useTheme } from '../theme';

// ---------------------------------------------------------------------------
// AsyncStorage shim for snooze / prefer-not-to-say (same semantics as web localStorage)
// ---------------------------------------------------------------------------

import AsyncStorage from '@react-native-async-storage/async-storage';

const pnsKey = (id: string) => `narratalk:addr-pns:${id}`;
const snoozeKey = (id: string) => `narratalk:addr-snooze:${id}`;

async function prefersNotToSay(id: string): Promise<boolean> {
  try {
    const v = await AsyncStorage.getItem(pnsKey(id));
    return v === '1';
  } catch {
    return false;
  }
}

async function isSnoozed(id: string): Promise<boolean> {
  try {
    const v = await AsyncStorage.getItem(snoozeKey(id));
    return v != null && Date.now() < Number(v);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface AttentionBarProps {
  bearer: string;
  /** The other person in this 1:1. Null for group convos (bar hides proposal filter). */
  counterpartId: string | null;
  /** The other person's first name, for the relationship question copy. */
  counterpartName: string;
  /**
   * The relational language in use (e.g. 'vi'). Empty string = language without
   * relational address = bar stays hidden for relationship questions.
   */
  relationalLang: string;
  /**
   * Called after an address is successfully set (approve or relationship pick). The
   * conversation screen uses this to reload the address register.
   */
  onAddressUpdated: () => void;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function AttentionBar({
  bearer,
  counterpartId,
  counterpartName,
  relationalLang,
  onAddressUpdated,
}: AttentionBarProps): React.JSX.Element | null {
  const theme = useTheme();
  const [proposals, setProposals] = useState<AddressProposalDto[]>([]);
  const [relAsk, setRelAsk] = useState<{ name: string; language: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Track the bearer so the load callback always has the latest without going stale.
  const bearerRef = useRef(bearer);
  bearerRef.current = bearer;

  const load = useCallback(async () => {
    const b = bearerRef.current;
    if (!b) return;
    try {
      const all = await api.listAddressProposals(b);
      // Only show the proposal from the person we are talking to (mirror web filter).
      setProposals(counterpartId ? all.filter((p) => p.fromIdentityId === counterpartId) : []);
    } catch {
      // keep what we have
    }
  }, [counterpartId]);

  // Initial load + periodic refresh (60s, same as web), so a snoozed prompt returns
  // and a fresh incoming proposal surfaces without a manual pull-to-refresh. Focus-gated:
  // a conversation buried under another pushed screen must not keep polling in the dark.
  useFocusEffect(
    useCallback(() => {
      void load();
      const interval = setInterval(() => void load(), 60_000);
      return () => clearInterval(interval);
    }, [load]),
  );

  // When the conversation changes, clear the relationship question so a stale
  // prompt from a previous conversation never bleeds into the new one.
  useEffect(() => {
    setRelAsk(null);
    setProposals([]);
    void load();
  }, [counterpartId, load]);

  // ---------------------------------------------------------------------------
  // Raise the relationship question (called by the conversation screen when the
  // AI could not infer the register from the messages).
  // ---------------------------------------------------------------------------

  // Exposed via a ref so the conversation screen can call it imperatively without
  // prop-drilling a callback that changes every render.
  // Usage: attentionBarRef.current?.raiseRelationshipAsk()
  // This is called by ConversationScreen when auto-detect concludes it cannot infer.

  const raiseRelationshipAsk = useCallback(async () => {
    if (!counterpartId || !relationalLang) return;
    const pns = await prefersNotToSay(counterpartId);
    if (pns) return;
    const snoozed = await isSnoozed(counterpartId);
    if (snoozed) return;
    const firstName = counterpartName.split(' ')[0] || counterpartName || t('them');
    setRelAsk({ name: firstName, language: relationalLang });
  }, [counterpartId, counterpartName, relationalLang]);

  // ---------------------------------------------------------------------------
  // Resolve a proposal (approve / deny / snooze)
  // ---------------------------------------------------------------------------

  const resolve = async (action: 'approve' | 'deny' | 'snooze'): Promise<void> => {
    const proposal = proposals[0];
    if (!proposal) return;
    // Optimistic remove
    setProposals((prev) => prev.filter((p) => p.id !== proposal.id));
    setBusy(true);
    try {
      const b = bearerRef.current;
      await api.resolveAddressProposal(b, proposal.id, action);
      if (action === 'approve') {
        // Approving wrote the reciprocal terms into NarraGraph; tell the screen.
        onAddressUpdated();
      }
    } catch {
      void load(); // revert on failure: reload authoritative state
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Pick a relationship (stores address + dismisses the question immediately)
  // ---------------------------------------------------------------------------

  const pickRelationship = async (roleKey: string, label: string): Promise<void> => {
    if (!relAsk || !counterpartId) return;
    const language = relAsk.language;
    const primary = addressChoices(language, roleKey)[0];
    // Close IMMEDIATELY on tap: seamless UX, no waiting, no confirm (Principle 5).
    setRelAsk(null);
    if (!primary) return;
    try {
      const b = bearerRef.current;
      await api.setAddress(b, {
        toIdentityId: counterpartId,
        language,
        addresseeTerm: primary.addresseeTerm,
        selfTerm: primary.selfTerm,
        role: primary.role,
        roleLabel: label,
      });
      onAddressUpdated();
    } catch {
      // best-effort: if it fails the chip / auto-detect re-raises it later
    }
  };

  // "Prefer not to say": never ask for this person again.
  const relPreferNotToSay = async (): Promise<void> => {
    if (counterpartId) {
      try {
        await AsyncStorage.setItem(pnsKey(counterpartId), '1');
      } catch {
        // ignore
      }
    }
    setRelAsk(null);
  };

  // "Ask me later" (or the X): hold the question for a day.
  const relAskLater = async (): Promise<void> => {
    if (counterpartId) {
      try {
        await AsyncStorage.setItem(snoozeKey(counterpartId), String(Date.now() + 86_400_000));
      } catch {
        // ignore
      }
    }
    setRelAsk(null);
  };

  // Expose raiseRelationshipAsk for the conversation screen.
  // We attach it to the component instance via an imperative ref pattern.
  // The ref is accepted via the `ref` prop (see AttentionBarHandle below).

  const s = makeStyles(theme);

  // ---------------------------------------------------------------------------
  // Render: proposal takes priority; then relationship question; else nothing.
  // ---------------------------------------------------------------------------

  const proposal = proposals[0];

  if (proposal) {
    // Strip to first name for the display label, same as web ProposalRow.
    const fromFirstName = proposal.fromIdentityId === counterpartId
      ? (counterpartName.split(' ')[0] || t('They'))
      : t('They');

    return (
      <View style={[s.bar, { backgroundColor: theme.ink }]}>
        <Text style={[s.sparkle, { color: theme.blush }]}>{'✨'}</Text>
        <Text style={[s.body, { color: '#FFF7F5' }]} numberOfLines={3}>
          {fromFirstName}{' '}{t('set how you two address each other:')}{' '}
          {t('you call them')}{' '}
          <Text style={s.bold}>{proposal.bAddresseeTerm}</Text>
          {', '}{fromFirstName}{' '}{t('calls you')}{' '}
          <Text style={s.bold}>{proposal.bSelfTerm}</Text>
          {'.'}
        </Text>
        <View style={s.actions}>
          <TouchableOpacity
            style={[s.approveBtn, { backgroundColor: theme.blush }]}
            onPress={() => void resolve('approve')}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityLabel={t('Approve')}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.ink} />
            ) : (
              <Text style={[s.approveBtnText, { color: theme.ink }]}>{'✓ '}{t('Approve')}</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={s.denyBtn}
            onPress={() => void resolve('deny')}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityLabel={t('Deny')}
          >
            <Text style={[s.denyBtnText, { color: '#C9BAD0' }]}>{t('Deny')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={s.snoozeBtn}
            onPress={() => void resolve('snooze')}
            disabled={busy}
            activeOpacity={0.7}
            accessibilityLabel={t('Dismiss for now')}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[s.snoozeBtnText, { color: '#C9BAD0' }]}>{'x'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (relAsk) {
    return (
      <View style={[s.bar, s.barRelAsk, { backgroundColor: theme.ink }]}>
        <View style={s.relAskHeader}>
          <Text style={[s.sparkle, { color: theme.blush }]}>{'✨'}</Text>
          <Text style={[s.relAskTitle, { color: '#FFF7F5' }]} numberOfLines={1}>
            {t('How is')}{' '}{relAsk.name}{' '}{t('related to you?')}
          </Text>
          <TouchableOpacity
            onPress={() => void relAskLater()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel={t('Ask me later')}
          >
            <Text style={[s.closeBtnText, { color: '#C9BAD0' }]}>{'x'}</Text>
          </TouchableOpacity>
        </View>
        <View style={s.roleGrid}>
          {RELATIONSHIP_ROLES.map((r) => (
            <TouchableOpacity
              key={r.key}
              style={[s.roleChip, { backgroundColor: 'rgba(255,247,245,0.12)' }]}
              onPress={() => void pickRelationship(r.key, r.label)}
              activeOpacity={0.75}
            >
              <Text style={[s.roleChipText, { color: '#FFF7F5' }]}>{t(r.label)}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={[s.roleChip, { backgroundColor: 'rgba(255,247,245,0.08)' }]}
            onPress={() => void relPreferNotToSay()}
            activeOpacity={0.75}
          >
            <Text style={[s.pnsText, { color: '#C9BAD0' }]}>{t('Prefer not to say')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return null;
}

// ---------------------------------------------------------------------------
// Imperative handle so the conversation screen can trigger the relationship
// question without going through event emitters (RN has no window.dispatchEvent).
// Usage:
//   const attentionBarRef = useRef<AttentionBarHandle>(null);
//   <AttentionBarImperative ref={attentionBarRef} ... />
//   attentionBarRef.current?.raiseRelationshipAsk();
// ---------------------------------------------------------------------------

export interface AttentionBarHandle {
  /** Open the relationship/address picker. force=true (an explicit user action, e.g. the 3-dots
   *  "Change relationship") bypasses the snooze / prefer-not-to-say guards the auto-ask respects. */
  raiseRelationshipAsk: (force?: boolean) => Promise<void>;
}

export const AttentionBarImperative = React.forwardRef<AttentionBarHandle, AttentionBarProps>(
  function AttentionBarImperative(props, ref) {
    const theme = useTheme();
    const [proposals, setProposals] = useState<AddressProposalDto[]>([]);
    const [relAsk, setRelAsk] = useState<{ name: string; language: string } | null>(null);
    const [busy, setBusy] = useState(false);

    const bearerRef = useRef(props.bearer);
    bearerRef.current = props.bearer;

    const load = useCallback(async () => {
      const b = bearerRef.current;
      if (!b) return;
      try {
        const all = await api.listAddressProposals(b);
        setProposals(
          props.counterpartId ? all.filter((p) => p.fromIdentityId === props.counterpartId) : [],
        );
      } catch {
        // keep what we have
      }
    }, [props.counterpartId]);

    // Focus-gated like the effect above: no polling from a buried conversation screen.
    useFocusEffect(
      useCallback(() => {
        void load();
        const interval = setInterval(() => void load(), 60_000);
        return () => clearInterval(interval);
      }, [load]),
    );

    useEffect(() => {
      setRelAsk(null);
      setProposals([]);
      void load();
    }, [props.counterpartId, load]);

    const raiseRelationshipAsk = useCallback(async (force?: boolean): Promise<void> => {
      if (!props.counterpartId || !props.relationalLang) return;
      // The auto-ask respects "prefer not to say" and snooze; an explicit user action (force)
      // always opens the picker so they can change the relationship on demand.
      if (!force) {
        if (await prefersNotToSay(props.counterpartId)) return;
        if (await isSnoozed(props.counterpartId)) return;
      }
      const firstName = props.counterpartName.split(' ')[0] || props.counterpartName || t('them');
      setRelAsk({ name: firstName, language: props.relationalLang });
    }, [props.counterpartId, props.counterpartName, props.relationalLang]);

    React.useImperativeHandle(ref, () => ({ raiseRelationshipAsk }), [raiseRelationshipAsk]);

    const resolve = async (action: 'approve' | 'deny' | 'snooze'): Promise<void> => {
      const proposal = proposals[0];
      if (!proposal) return;
      setProposals((prev) => prev.filter((p) => p.id !== proposal.id));
      setBusy(true);
      try {
        const b = bearerRef.current;
        await api.resolveAddressProposal(b, proposal.id, action);
        if (action === 'approve') props.onAddressUpdated();
      } catch {
        void load();
      } finally {
        setBusy(false);
      }
    };

    const pickRelationship = async (roleKey: string, label: string): Promise<void> => {
      if (!relAsk || !props.counterpartId) return;
      const language = relAsk.language;
      const primary = addressChoices(language, roleKey)[0];
      setRelAsk(null);
      if (!primary) return;
      try {
        const b = bearerRef.current;
        await api.setAddress(b, {
          toIdentityId: props.counterpartId,
          language,
          addresseeTerm: primary.addresseeTerm,
          selfTerm: primary.selfTerm,
          role: primary.role,
          roleLabel: label,
        });
        props.onAddressUpdated();
      } catch {
        // best-effort
      }
    };

    const relPreferNotToSay = async (): Promise<void> => {
      if (props.counterpartId) {
        try {
          await AsyncStorage.setItem(pnsKey(props.counterpartId), '1');
        } catch {
          // ignore
        }
      }
      setRelAsk(null);
    };

    const relAskLater = async (): Promise<void> => {
      if (props.counterpartId) {
        try {
          await AsyncStorage.setItem(snoozeKey(props.counterpartId), String(Date.now() + 86_400_000));
        } catch {
          // ignore
        }
      }
      setRelAsk(null);
    };

    const s = makeStyles(theme);
    const proposal = proposals[0];

    if (proposal) {
      const fromFirstName = proposal.fromIdentityId === props.counterpartId
        ? (props.counterpartName.split(' ')[0] || t('They'))
        : t('They');
      return (
        <View style={[s.bar, { backgroundColor: theme.ink }]}>
          <Text style={[s.sparkle, { color: theme.blush }]}>{'✨'}</Text>
          <Text style={[s.body, { color: '#FFF7F5' }]} numberOfLines={3}>
            {fromFirstName}{' '}{t('set how you two address each other:')}{' '}
            {t('you call them')}{' '}
            <Text style={s.bold}>{proposal.bAddresseeTerm}</Text>
            {', '}{fromFirstName}{' '}{t('calls you')}{' '}
            <Text style={s.bold}>{proposal.bSelfTerm}</Text>
            {'.'}
          </Text>
          <View style={s.actions}>
            <TouchableOpacity
              style={[s.approveBtn, { backgroundColor: theme.blush }]}
              onPress={() => void resolve('approve')}
              disabled={busy}
              activeOpacity={0.8}
              accessibilityLabel={t('Approve')}
            >
              {busy ? (
                <ActivityIndicator size="small" color={theme.ink} />
              ) : (
                <Text style={[s.approveBtnText, { color: theme.ink }]}>{'✓ '}{t('Approve')}</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={s.denyBtn}
              onPress={() => void resolve('deny')}
              disabled={busy}
              activeOpacity={0.8}
              accessibilityLabel={t('Deny')}
            >
              <Text style={[s.denyBtnText, { color: '#C9BAD0' }]}>{t('Deny')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.snoozeBtn}
              onPress={() => void resolve('snooze')}
              disabled={busy}
              activeOpacity={0.7}
              accessibilityLabel={t('Dismiss for now')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={[s.snoozeBtnText, { color: '#C9BAD0' }]}>{'x'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    if (relAsk) {
      return (
        <View style={[s.bar, s.barRelAsk, { backgroundColor: theme.ink }]}>
          <View style={s.relAskHeader}>
            <Text style={[s.sparkle, { color: theme.blush }]}>{'✨'}</Text>
            <Text style={[s.relAskTitle, { color: '#FFF7F5' }]} numberOfLines={1}>
              {t('How is')}{' '}{relAsk.name}{' '}{t('related to you?')}
            </Text>
            <TouchableOpacity
              onPress={() => void relAskLater()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={t('Ask me later')}
            >
              <Text style={[s.closeBtnText, { color: '#C9BAD0' }]}>{'x'}</Text>
            </TouchableOpacity>
          </View>
          <View style={s.roleGrid}>
            {RELATIONSHIP_ROLES.map((r) => (
              <TouchableOpacity
                key={r.key}
                style={[s.roleChip, { backgroundColor: 'rgba(255,247,245,0.12)' }]}
                onPress={() => void pickRelationship(r.key, r.label)}
                activeOpacity={0.75}
              >
                <Text style={[s.roleChipText, { color: '#FFF7F5' }]}>{t(r.label)}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={[s.roleChip, { backgroundColor: 'rgba(255,247,245,0.08)' }]}
              onPress={() => void relPreferNotToSay()}
              activeOpacity={0.75}
            >
              <Text style={[s.pnsText, { color: '#C9BAD0' }]}>{t('Prefer not to say')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    return null;
  },
);

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

function makeStyles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    bar: {
      marginHorizontal: 12,
      marginTop: 8,
      marginBottom: 4,
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      // Matches web: navy background, cream text, gold accent
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.12,
      shadowRadius: 6,
      elevation: 3,
    },
    barRelAsk: {
      flexDirection: 'column',
      alignItems: 'flex-start',
      paddingVertical: 14,
    },
    sparkle: {
      fontSize: 15,
      lineHeight: 20,
    },
    body: {
      flex: 1,
      fontSize: 13,
      lineHeight: 18,
    },
    bold: {
      fontWeight: '700',
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 4,
      width: '100%',
    },
    approveBtn: {
      borderRadius: 20,
      paddingHorizontal: 12,
      paddingVertical: 5,
      flexDirection: 'row',
      alignItems: 'center',
    },
    approveBtnText: {
      fontSize: 12,
      fontWeight: '600',
    },
    denyBtn: {
      borderRadius: 20,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    denyBtnText: {
      fontSize: 12,
    },
    snoozeBtn: {
      marginLeft: 'auto',
      paddingHorizontal: 4,
      paddingVertical: 4,
    },
    snoozeBtnText: {
      fontSize: 15,
      lineHeight: 18,
    },
    // Relationship question
    relAskHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      width: '100%',
      marginBottom: 10,
    },
    relAskTitle: {
      flex: 1,
      fontSize: 15,
      fontWeight: '600',
      lineHeight: 20,
    },
    closeBtnText: {
      fontSize: 18,
      lineHeight: 22,
    },
    roleGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    roleChip: {
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    roleChipText: {
      fontSize: 13,
      fontWeight: '500',
    },
    pnsText: {
      fontSize: 13,
      fontStyle: 'italic',
    },
    // silence unused warning: theme is used via dynamic colors above
    _theme: { display: 'none' as const },
  });
}
