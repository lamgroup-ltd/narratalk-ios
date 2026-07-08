/**
 * Sign Up screen. Same NarraNetwork flow as sign-in: the system auth sheet
 * opens on accounts.narranetwork.com, where creating an account is one tab
 * away, and returns here signed in. Email verification happens at the front
 * door, not in the app.
 *
 * Visual: keeps design_handoff_rn_ios/screens/01-AUTH.md (lockup, segmented
 * tabs, chunky grape primary, theme dots).
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Pressable,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNarraAuth } from '../src/lib/auth-context';
import { useTheme, useSetTheme, fonts, type ThemeName } from '../src/theme';
import { AuthShell, AuthTabs, ThemeDots, PrimaryButton } from '../src/components/AuthKit';
import { t } from '../src/lib/i18n';

export default function SignUp() {
  const thm = useTheme();
  const setTheme = useSetTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isSignedIn, signIn } = useNarraAuth();

  useEffect(() => {
    if (isSignedIn) router.replace('/');
  }, [isSignedIn]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleContinue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await signIn();
      router.replace('/');
    } catch (err: unknown) {
      const msg = (err as Error)?.message ?? '';
      if (msg !== 'sign_in_cancelled') {
        setError(t('Sign up did not complete. Please try again.'));
      }
    } finally {
      setLoading(false);
    }
  }, [signIn]);

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: thm.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ThemeDots active={thm.name} onPick={(k: ThemeName) => setTheme(k)} topInset={insets.top} />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <AuthShell />

        <AuthTabs active="signup" onSignIn={() => router.push('/sign-in')} onCreate={() => {}} />

        <Text style={[styles.title, { color: thm.ink }]}>{t('Join the conversation 🦋')}</Text>
        <Text style={[styles.subtitle, { color: thm.fg2 }]}>
          {t('Create your NarraNetwork ID. One account for everything Narra, starting with NarraTalk.')}
        </Text>

        <PrimaryButton
          label={t('Create your NarraNetwork ID')}
          onPress={handleContinue}
          loading={loading}
          disabled={loading}
        />

        <Text style={[styles.hint, { color: thm.fg3 }]}>
          {t('A secure sheet opens to accounts.narranetwork.com, where creating an account takes a minute, then brings you right back.')}
        </Text>

        {error ? <Text style={[styles.error, { color: thm.coral }]}>{error}</Text> : null}

        <View style={styles.switchRow}>
          <Text style={[styles.switchText, { color: thm.fg2 }]}>{t('Already have an account?')} </Text>
          <Pressable onPress={() => router.push('/sign-in')} hitSlop={8}>
            <Text style={[styles.switchLink, { color: thm.grape }]}>{t('Sign in')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24 },
  title: { fontFamily: fonts.displaySemiBold, fontSize: 28, marginBottom: 6 },
  subtitle: { fontFamily: fonts.body, fontSize: 15, lineHeight: 21, marginBottom: 18 },
  hint: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 14 },
  error: { fontFamily: fonts.bodyMedium, fontSize: 13, textAlign: 'center', marginTop: 14, lineHeight: 18 },
  switchRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 22 },
  switchText: { fontFamily: fonts.body, fontSize: 14 },
  switchLink: { fontFamily: fonts.bodyExtraBold, fontSize: 14 },
});
