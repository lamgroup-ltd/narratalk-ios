/**
 * Sign Up screen. Fully in-app, no website.
 * Flow: email + password -> verify email code (in-app) -> onboarding.
 *
 * Visual: reskinned to design_handoff_rn_ios/screens/01-AUTH.md to match the
 * sign-in screen (butterfly + wordmark lockup, segmented tabs, pill SSO,
 * large rounded fields, chunky grape primary, big centered 6-digit code field,
 * theme dots). The auth LOGIC (Clerk create / verify / resend) is unchanged.
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Pressable,
} from 'react-native';
import { useSignUp, useSSO, useAuth } from '@clerk/clerk-expo';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useSetTheme, fonts, type ThemeName } from '../src/theme';
import {
  AuthShell, AuthTabs, ThemeDots, OAuthButton, AuthField, PrimaryButton, CodeInput,
} from '../src/components/AuthKit';
import { t } from '../src/lib/i18n';

WebBrowser.maybeCompleteAuthSession();

type Step = 'form' | 'verify';

export default function SignUp() {
  const thm = useTheme();
  const setTheme = useSetTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { signUp, setActive, isLoaded } = useSignUp();
  const { startSSOFlow } = useSSO();

  const { isSignedIn } = useAuth();

  // Reactive redirect: once email verification completes and setActive resolves,
  // Clerk's isSignedIn flips to true. index.tsx then decides onboarding vs tabs.
  useEffect(() => {
    if (isSignedIn) router.replace('/');
  }, [isSignedIn]);

  const [step, setStep] = useState<Step>('form');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Step 1: create account and send email verification code.
  const handleCreate = useCallback(async () => {
    if (!isLoaded || !email.trim() || !password.trim()) return;
    setLoading(true);
    setError('');
    try {
      await signUp!.create({ emailAddress: email.trim(), password });
      await signUp!.prepareEmailAddressVerification({ strategy: 'email_code' });
      setStep('verify');
    } catch (err: unknown) {
      const e = err as { errors?: Array<{ longMessage?: string; message?: string }> };
      const msg = e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || t('Account creation failed.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [isLoaded, signUp, email, password]);

  // Step 2: enter the 6-digit code sent to email.
  const handleVerify = useCallback(async () => {
    if (!isLoaded || !code.trim()) return;
    setLoading(true);
    setError('');
    try {
      const result = await signUp!.attemptEmailAddressVerification({ code: code.trim() });
      if (result.status === 'complete') {
        await setActive!({ session: result.createdSessionId });
        // index.tsx will detect no profile and push to /onboarding.
      } else {
        setError(t('Verification incomplete. Please try again.'));
      }
    } catch (err: unknown) {
      const e = err as { errors?: Array<{ longMessage?: string; message?: string }> };
      const msg = e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || t('Invalid code. Please try again.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [isLoaded, signUp, setActive, code]);

  const resend = useCallback(async () => {
    try {
      await signUp!.prepareEmailAddressVerification({ strategy: 'email_code' });
      setError(t('New code sent.'));
    } catch {
      setError(t('Could not resend. Please wait a moment.'));
    }
  }, [signUp]);

  // Google SSO (mirrors sign-in; same handler shape, different screen).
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
      const codeStr = e?.errors?.[0]?.code ?? '';
      const rawMsg = e?.errors?.[0]?.message ?? (e as Error)?.message ?? '';
      if (codeStr === 'session_exists' || (rawMsg.toLowerCase().includes('session') && rawMsg.toLowerCase().includes('exist'))) {
        router.replace('/');
        return;
      }
      setError(rawMsg || t('Google sign-in failed.'));
    } finally {
      setLoading(false);
    }
  }, [startSSOFlow]);

  // Apple SSO (App Store required when Google is offered).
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
      const codeStr = e?.errors?.[0]?.code ?? '';
      const rawMsg = e?.errors?.[0]?.message ?? (e as Error)?.message ?? '';
      if (codeStr === 'session_exists' || (rawMsg.toLowerCase().includes('session') && rawMsg.toLowerCase().includes('exist'))) {
        router.replace('/');
        return;
      }
      setError(rawMsg || t('Apple sign-in failed.'));
    } finally {
      setLoading(false);
    }
  }, [startSSOFlow]);

  const isGoodNews = error === t('New code sent.');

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

        {step === 'form' ? (
          <>
            <AuthTabs active="signup" onSignIn={() => router.push('/sign-in')} onCreate={() => {}} />

            <Text style={[styles.title, { color: thm.ink }]}>{t('Say hello 👋')}</Text>
            <Text style={[styles.subtitle, { color: thm.fg2 }]}>
              {t('Create your account in a few seconds.')}
            </Text>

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
              textContentType="newPassword"
              reveal={showPw}
              onToggleReveal={() => setShowPw((v) => !v)}
            />

            <View style={{ height: 16 }} />
            <PrimaryButton
              label={t('Continue')}
              onPress={handleCreate}
              loading={loading}
              disabled={!email.trim() || !password.trim() || loading}
            />

            {error ? <Text style={[styles.error, { color: thm.coral }]}>{error}</Text> : null}

            <Text style={[styles.legal, { color: thm.fg3 }]}>
              {t('By continuing you agree to our Terms and Privacy Policy.')}
            </Text>

            <View style={styles.switchRow}>
              <Text style={[styles.switchText, { color: thm.fg2 }]}>{t('Already have an account?')} </Text>
              <Pressable onPress={() => router.push('/sign-in')} hitSlop={8}>
                <Text style={[styles.switchLink, { color: thm.grape }]}>{t('Sign in')}</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Text style={[styles.title, { color: thm.ink }]}>{t('Check your email')}</Text>
            <Text style={[styles.subtitle, { color: thm.fg2 }]}>
              {t('We sent a 6-digit code to')} {email}.{'\n'}{t('Enter it below to verify your account.')}
            </Text>

            <CodeInput
              placeholder="000000"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              maxLength={6}
              autoFocus
            />

            <View style={{ height: 16 }} />
            <PrimaryButton
              label={t('Verify')}
              onPress={handleVerify}
              loading={loading}
              disabled={!code.trim() || loading}
            />

            {error ? (
              <Text style={[styles.error, { color: isGoodNews ? thm.mint : thm.coral }]}>{error}</Text>
            ) : null}

            <View style={styles.switchRow}>
              <Text style={[styles.switchText, { color: thm.fg2 }]}>{t("Didn't get it?")} </Text>
              <Pressable onPress={resend} hitSlop={8}>
                <Text style={[styles.switchLink, { color: thm.grape }]}>{t('Resend code')}</Text>
              </Pressable>
            </View>
          </>
        )}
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
  legal: { fontFamily: fonts.body, fontSize: 12, textAlign: 'center', lineHeight: 18, marginTop: 18 },
  switchRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 22 },
  switchText: { fontFamily: fonts.body, fontSize: 14 },
  switchLink: { fontFamily: fonts.bodyExtraBold, fontSize: 14 },
});
