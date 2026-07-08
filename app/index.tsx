/**
 * Bootstrap entry point.
 * 1. Not signed in -> /sign-in
 * 2. Signed in, no profile language -> /onboarding
 * 3. Signed in, profile complete -> /(tabs)/chats
 */
import { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { Redirect } from 'expo-router';
import { useNarraAuth } from '../src/lib/auth-context';
import { getNarraIdAccessToken } from '../src/lib/narraid';
import { getNarraToken } from '../src/lib/session';
import { useTheme, fonts } from '../src/theme';
import { ButterflyMark } from '../src/components/icons';

type State = 'loading' | 'signed-out' | 'needs-onboarding' | 'ready';

export default function Index() {
  const { isSignedIn, isLoaded } = useNarraAuth();
  const t_ = useTheme();
  const [state, setState] = useState<State>('loading');

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) { setState('signed-out'); return; }

    // Signed in: exchange for NarraTalk token, then check profile completeness.
    (async () => {
      try {
        const bearer = await getNarraToken(getNarraIdAccessToken);
        const res = await fetch('https://narratalk.app/v1/profile/me', {
          headers: { authorization: `Bearer ${bearer}` },
        });
        const profile = res.ok ? (await res.json() as { languagesNative?: string[] } | null) : null;
        const hasLang = Array.isArray(profile?.languagesNative) && (profile?.languagesNative?.length ?? 0) > 0;
        setState(hasLang ? 'ready' : 'needs-onboarding');
      } catch {
        // Exchange or fetch failed: still go to tabs (better than stuck).
        setState('ready');
      }
    })();
  }, [isLoaded, isSignedIn]);

  if (state === 'loading') {
    // Branded splash: butterfly + wordmark lockup over the themed bg, matching
    // the auth screens. Purely visual; the redirect logic above is unchanged.
    return (
      <View style={[splash.root, { backgroundColor: t_.bg }]}>
        <View style={splash.lockup}>
          <ButterflyMark size={64} />
          <Text style={[splash.word, { color: t_.ink }]}>
            Narra<Text style={{ color: t_.sunDeep }}>Talk</Text>
          </Text>
        </View>
        <ActivityIndicator color={t_.grape} size="small" style={splash.spinner} />
      </View>
    );
  }
  if (state === 'signed-out') return <Redirect href="/sign-in" />;
  if (state === 'needs-onboarding') return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)/chats" />;
}

const splash = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  lockup: { alignItems: 'center', gap: 12 },
  word: { fontFamily: fonts.displaySemiBold, fontSize: 30, letterSpacing: -0.3 },
  spinner: { position: 'absolute', bottom: 72 },
});
