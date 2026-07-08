import { Tabs, usePathname, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { View, AppState } from 'react-native';
import { useApiToken } from '../../src/lib/auth';
import { useRegisterPush } from '../../src/lib/push';
import { initCallKit, dismissNativeRing } from '../../src/lib/callkit';
import { subscribeToChannel } from '../../src/lib/realtime';
import { api } from '../../src/lib/api';
import { InAppBanner, type BannerData } from '../../src/components/InAppBanner';
import { BottomTabBar } from '../../src/components/BottomTabBar';

// Stable navigator props: this layout re-renders on every banner show/clear (a per-message
// event), and inline screenOptions/tabBar props forced the Tabs navigator + custom tab bar to
// re-render along with it. Hoisted, the navigator subtree bails out.
const TAB_SCREEN_OPTIONS = { headerShown: false } as const;
function renderTabBar(props: React.ComponentProps<typeof BottomTabBar>) {
  return <BottomTabBar {...props} />;
}

export default function TabLayout() {
  const getToken = useApiToken();
  const router = useRouter();
  const pathname = usePathname();

  // Register native push token once the user is signed in.
  useRegisterPush(getToken);

  // In-app banner state.
  const [banner, setBanner] = useState<BannerData | null>(null);
  const [identityId, setIdentityId] = useState<string | null>(null);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  // Resolve who we are (needed to subscribe to user:<id>).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const tok = await getToken();
        const me = await api.whoami(tok);
        if (!cancelled) setIdentityId(me.identityId);
      } catch {
        // Non-fatal; banner just stays inactive.
      }
    })();
    return () => { cancelled = true; };
  }, [getToken]);

  // Foreground recovery (iOS): the OS kills the WebSocket when the app is backgrounded. On return to
  // the foreground, force a fresh resubscribe (bump fgTick, a dep below) so the in-app banner and the
  // incoming-call ring keep working instead of going dead until the app is relaunched.
  const [fgTick, setFgTick] = useState(0);
  useEffect(() => {
    const appSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setFgTick((t) => t + 1);
    });
    return () => appSub.remove();
  }, []);

  // CallKit (build 20): register the PushKit VoIP token and handle answers made from the
  // SYSTEM call UI while the app was backgrounded or locked. The Centrifugo ring below still
  // covers the foreground case (and dismisses the native ring when acted on in-app).
  useEffect(() => {
    return initCallKit({
      getToken,
      onAnswered: ({ serverCallId, kind }) => {
        void (async () => {
          try {
            const bearer = await getToken();
            const lk = await api.callToken(bearer, serverCallId);
            router.push({
              pathname: '/call/[id]',
              params: { id: serverCallId, kind, url: lk.url ?? '', token: lk.token ?? '' },
            } as never);
          } catch {
            // Join failed AFTER the answer was fulfilled (fulfill reports CONNECTED), so
            // without this the user is stuck in a zombie CallKit call with no media.
            void dismissNativeRing(serverCallId, 'failed');
          }
        })();
      },
    });
    // getToken/router are hook-stable; one init per signed-in shell mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to the per-user realtime channel (user:<id>) once we know our identity.
  // When a 'message.notify' event arrives for a conversation we are NOT viewing, show the banner.
  useEffect(() => {
    if (!identityId) return;
    let cancelled = false;
    let teardown = () => {};

    void (async () => {
      try {
        // Auth precheck only: if we cannot get a token at all, do not subscribe.
        await getToken();
      } catch {
        return;
      }
      // The cleanup can run while the await above is in flight (the fgTick bump on foreground
      // is exactly when a token re-exchange is slow). Subscribing after that leaks a whole
      // Centrifugo connection that double-handles every event: double banners, badges +2.
      if (cancelled) return;
      teardown = subscribeToChannel(getToken, `user:${identityId}`, {
        onEvent: (data) => {
          const ev = data as {
            type?: string;
            conversationId?: string;
            senderId?: string;
            senderName?: string;
            preview?: string;
            // call.invite fields (locked shape from the backend).
            callId?: string;
            kind?: 'voice' | 'video';
            callerId?: string;
            callerName?: string;
          };

          // Incoming call: ring full-screen unless we are already on a call surface.
          if (ev?.type === 'call.invite' && ev.callId) {
            const current = pathnameRef.current;
            if (current.startsWith('/call/') || current.startsWith('/incoming-call/')) return;
            router.push({
              pathname: '/incoming-call/[id]',
              params: {
                id: ev.callId,
                kind: ev.kind ?? 'voice',
                callerId: ev.callerId ?? '',
                callerName: ev.callerName ?? '',
                conversationId: ev.conversationId ?? '',
              },
            } as never);
            return;
          }

          // call.ended is handled by the incoming-call screen itself (it watches
          // this same channel and dismisses on a matching callId). No-op here.
          if (ev?.type === 'call.ended') return;

          if (ev?.type !== 'message.notify' || !ev.conversationId) return;
          // Suppress the banner when the user is already viewing that conversation.
          const current = pathnameRef.current;
          if (current === `/conversation/${ev.conversationId}`) return;
          setBanner({
            conversationId: ev.conversationId,
            senderId: ev.senderId ?? '',
            senderName: ev.senderName ?? '',
            preview: ev.preview ?? '',
          });
        },
      });
    })();

    return () => {
      cancelled = true;
      teardown();
    };
  }, [identityId, getToken, fgTick]);

  const handleBannerTap = () => {
    if (!banner) return;
    const dest = banner.conversationId;
    setBanner(null);
    // REPLACE when already inside a conversation: push used to stack thread on thread, and
    // every buried screen kept its websocket, AppState refetch, and pollers alive (foreground
    // then fired N simultaneous refetches, and memory only cleared on a full back-out).
    if (pathnameRef.current.startsWith('/conversation/')) {
      router.replace({ pathname: '/conversation/[id]', params: { id: dest } } as never);
    } else {
      router.push({ pathname: '/conversation/[id]', params: { id: dest } } as never);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={TAB_SCREEN_OPTIONS}
        tabBar={renderTabBar}
      >
        <Tabs.Screen name="chats"     options={{ title: 'Chats' }} />
        <Tabs.Screen name="find"      options={{ title: 'Find' }} />
        <Tabs.Screen name="channels"  options={{ title: 'Channels' }} />
        <Tabs.Screen name="photowall" options={{ title: 'Photowall' }} />
      </Tabs>
      {/* Slide-down in-app banner: pops over the tab bar when a message arrives in another conversation */}
      <InAppBanner
        banner={banner}
        onTap={handleBannerTap}
        onDismiss={() => setBanner(null)}
      />
    </View>
  );
}
