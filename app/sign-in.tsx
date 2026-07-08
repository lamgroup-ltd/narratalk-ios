/**
 * Sign In screen. Fully in-app — no website, no browser redirect.
 * Email + password (primary). Google + Apple SSO open a brief in-app browser
 * that returns automatically when done.
 *
 * Visual: reskinned to design_handoff_rn_ios/screens/01-AUTH.md. Butterfly +
 * wordmark lockup, segmented Sign in / Create tabs, pill SSO buttons, large
 * rounded fields, chunky grape primary with grape-tinted shadow, theme dots.
 * The auth LOGIC (Clerk calls, navigation, error/loading) is unchanged.
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, TextInput, StyleSheet,
  ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Pressable,
} from 'react-native';
import { useSignIn, useSSO, useAuth } from '@clerk/clerk-expo';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useSetTheme, fonts, type ThemeName } from '../src/theme';
import { AuthShell, AuthTabs, ThemeDots, OAuthButton, AuthField, PrimaryButton } from '../src/components/AuthKit';
import { t } from '../src/lib/i18n';

WebBrowser.maybeCompleteAuthSession();

export default function SignIn() {
  const thm = useTheme();
  const setTheme = useSetTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { signIn, setActive, isLoaded } = useSignIn();
  const { startSSOFlow } = useSSO();

  const { isSignedIn } = useAuth();

  // Reactive redirect: if Clerk reports a signed-in session (e.g. after setActive
  // resolves, or if the user was already signed in), leave the auth screen immediately.
  useEffect(() => {
    if (isSignedIn) router.replace('/');
  }, [isSignedIn]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleEmail = useCallback(async () => {
    if (!isLoaded || !email.trim() || !password.trim()) return;
    setLoading(true);
    setError('');
    try {
      const result = await signIn!.create({ identifier: email.trim(), password });
      if (result.status === 'complete') {
        await setActive!({ session: result.createdSessionId });
      } else {
        // Multi-factor or email code required — surface gracefully.
        const factor = result.status;
        setError(t(`Verification needed (${factor}). Try Google sign-in instead.`));
      }
    } catch (err: unknown) {
      const e = err as { errors?: Array<{ code?: string; longMessage?: string; message?: string }>; message?: string };
      const code = e?.errors?.[0]?.code ?? '';
      const rawMsg = e?.errors?.[0]?.message ?? (e as Error)?.message ?? '';
      // If a session already exists, just navigate in (the reactive useEffect may
      // not have fired yet if setActive succeeded before the state update).
      if (code === 'session_exists' || (rawMsg.toLowerCase().includes('session') && rawMsg.toLowerCase().includes('exist'))) {
        router.replace('/');
        return;
      }
      const msg = e?.errors?.[0]?.longMessage || rawMsg || t('Sign in failed. Check your email and password.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [isLoaded, signIn, setActive, email, password]);

  const handleGoogle = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { createdSessionId, setActive: sa } = await startSSOFlow({
        strategy: 'oauth_google',
        redirectUrl: Linking.createURL('/'),
      });
      if (createdSessionId && sa) {
        await sa({ session: createdSessionId });
      }
    } catch (err: unknown) {
      const e = err as { errors?: Array<{ code?: string; message?: string }>; message?: string };
      const code = e?.errors?.[0]?.code ?? '';
      const rawMsg = e?.errors?.[0]?.message ?? (e as Error)?.message ?? '';
      // If a session already exists, navigate in rather than showing an error.
      if (code === 'session_exists' || (rawMsg.toLowerCase().includes('session') && rawMsg.toLowerCase().includes('exist'))) {
        router.replace('/');
        return;
      }
      const msg = rawMsg || t('Google sign-in failed.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [startSSOFlow]);

  // Apple Sign In (required by App Store guidelines when Google sign-in is offered).
  // Uses the same startSSOFlow pattern as Google, just with strategy 'oauth_apple'.
  const handleApple = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { createdSessionId, setActive: sa } = await startSSOFlow({
        strategy: 'oauth_apple',
        redirectUrl: Linking.createURL('/'),
      });
      if (createdSessionId && sa) {
        await sa({ session: createdSessionId });
      }
    } catch (err: unknown) {
      const e = err as { errors?: Array<{ code?: string; message?: string }>; message?: string };
      const code = e?.errors?.[0]?.code ?? '';
      const rawMsg = e?.errors?.[0]?.message ?? (e as Error)?.message ?? '';
      if (code === 'session_exists' || (rawMsg.toLowerCase().includes('session') && rawMsg.toLowerCase().includes('exist'))) {
        router.replace('/');
        return;
      }
      const msg = rawMsg || t('Apple sign-in failed.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [startSSOFlow]);

  const canSubmit = !!email.trim() && !!password.trim();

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

        <AuthTabs active="signin" onSignIn={() => {}} onCreate={() => router.push('/sign-up')} />

        <Text style={[styles.title, { color: thm.ink }]}>{t('Welcome back 👋')}</Text>
        <Text style={[styles.subtitle, { color: thm.fg2 }]}>{t('Sign in to keep the conversation going.')}</Text>

        <OAuthButton provider="google" onPress={handleGoogle} disabled={loading} />
        <View style={{ height: 10 }} />
        <OAuthButton provider="apple" onPress={handleApple} disabled={loading} />

        <View style={styles.divider}>
          <View style={[styles.dividerLine, { backgroundColor: thm.border }]} />
          <Text style={[styles.dividerText, { color: thm.fg3 }]}>{t('or')}</Text>
          <View style={[styles.dividerLine, { backgroundColor: thm.border }]} />
        </View>

        <AuthField
          placeholder={t('Phone or email')}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
        />
        <View style={{ height: 12 }} />
        <AuthField
          placeholder={t('Password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry={!showPw}
          textContentType="password"
          reveal={showPw}
          onToggleReveal={() => setShowPw((v) => !v)}
        />

        <View style={{ height: 16 }} />
        <PrimaryButton
          label={t('Sign in')}
          onPress={handleEmail}
          loading={loading}
          disabled={!canSubmit || loading}
        />

        {error ? <Text style={[styles.error, { color: thm.coral }]}>{error}</Text> : null}

        <View style={styles.switchRow}>
          <Text style={[styles.switchText, { color: thm.fg2 }]}>{t('New to NarraTalk?')} </Text>
          <Pressable onPress={() => router.push('/sign-up')} hitSlop={8}>
            <Text style={[styles.switchLink, { color: thm.grape }]}>{t('Create account')}</Text>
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
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 22 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { fontFamily: fonts.bodySemiBold, fontSize: 13 },
  error: { fontFamily: fonts.bodyMedium, fontSize: 13, textAlign: 'center', marginTop: 14, lineHeight: 18 },
  switchRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 22 },
  switchText: { fontFamily: fonts.body, fontSize: 14 },
  switchLink: { fontFamily: fonts.bodyExtraBold, fontSize: 14 },
});
