import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Stack } from 'expo-router';
import { ClerkProvider, ClerkLoaded } from '@clerk/clerk-expo';
import * as SecureStore from 'expo-secure-store';
import { useFonts } from 'expo-font';
import {
  Fredoka_400Regular,
  Fredoka_500Medium,
  Fredoka_600SemiBold,
  Fredoka_700Bold,
} from '@expo-google-fonts/fredoka';
import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
// Handwriting faces for the Photowall. Caveat is the flowing caption/sticky
// hand; Gochi Hand is the chunky sharpie marker. (design_handoff_photowall:
// --hand-font = Caveat, --sharpie-font = Gochi Hand.)
import {
  Caveat_400Regular,
  Caveat_700Bold,
} from '@expo-google-fonts/caveat';
import {
  GochiHand_400Regular,
} from '@expo-google-fonts/gochi-hand';
import { ThemeProvider } from '../src/theme/index';
// LiveKit WebRTC globals must be registered before any LiveKit API is used.
import { registerGlobals } from '@livekit/react-native';
registerGlobals();

// Public publishable key -- safe to embed in client code.
const CLERK_PUBLISHABLE_KEY = 'pk_test_bW9kZXN0LWNveW90ZS03MC5jbGVyay5hY2NvdW50cy5kZXYk';

const tokenCache = {
  getToken: (key: string) => SecureStore.getItemAsync(key),
  saveToken: (key: string, token: string) => SecureStore.setItemAsync(key, token),
  clearToken: (key: string) =>
    SecureStore.deleteItemAsync(key).catch(() => {}),
};

export default function RootLayout() {
  // Load the design fonts. The registered family-name keys (e.g.
  // 'Fredoka_600SemiBold', 'Manrope_400Regular') are exactly what the theme
  // exposes via theme.fontDisplay / theme.fontBody and the `fonts` object,
  // so every screen's existing fontFamily references resolve to real fonts.
  const [fontsLoaded] = useFonts({
    Fredoka_400Regular,
    Fredoka_500Medium,
    Fredoka_600SemiBold,
    Fredoka_700Bold,
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    // Photowall handwriting. The registered keys ('Caveat_400Regular',
    // 'GochiHand_400Regular', etc.) are the exact fontFamily values the
    // Photowall sticky/sharpie renderers reference.
    Caveat_400Regular,
    Caveat_700Bold,
    GochiHand_400Regular,
  });

  // Hold first render until the fonts are ready so text never flashes in a
  // fallback face and then reflows.
  if (!fontsLoaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* SafeAreaProvider with initialWindowMetrics gives every screen the device's real safe-area
          insets synchronously on first render. Without it, useSafeAreaInsets() returned 0 in the tab
          screens (so the Photowall multi-select toolbar rendered under the Dynamic Island). */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <ThemeProvider>
          <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
            <ClerkLoaded>
              <StatusBar style="dark" />
              <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="index" />
              <Stack.Screen name="sign-in" />
              <Stack.Screen name="sign-up" />
              <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="conversation/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="group/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="space/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="new-chat" options={{ headerShown: false }} />
              <Stack.Screen name="story/[authorId]" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }} />
              <Stack.Screen name="story/compose" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="call/[id]" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade', gestureEnabled: false }} />
              <Stack.Screen name="incoming-call/[id]" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade', gestureEnabled: false }} />
              <Stack.Screen name="calls" options={{ headerShown: false }} />
              <Stack.Screen name="settings" options={{ headerShown: false }} />
              <Stack.Screen name="activity" options={{ headerShown: false }} />
              <Stack.Screen name="search" options={{ headerShown: false }} />
              <Stack.Screen name="files/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="wedding-group" options={{ headerShown: false }} />
              <Stack.Screen name="profile-edit" options={{ headerShown: false }} />
              <Stack.Screen name="qr" options={{ headerShown: false }} />
              <Stack.Screen name="moments" options={{ headerShown: false }} />
              <Stack.Screen name="saved" options={{ headerShown: false }} />
              <Stack.Screen name="moment/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="moment/compose" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="short/[id]" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }} />
              <Stack.Screen name="memory-lane" options={{ headerShown: false }} />
              <Stack.Screen name="flashback/[id]" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }} />
              </Stack>
            </ClerkLoaded>
          </ClerkProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
