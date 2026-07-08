/**
 * CallKit wiring (build 20): ring-while-locked via expo-callkit-telecom.
 *
 * How the pieces fit:
 *  - The backend VoIP-pushes a call.invite wrapped in the lib's `incomingCall` envelope
 *    (apps/narratalk-api/src/routes/calls.ts). iOS wakes the app and the lib reports the
 *    call to CallKit NATIVELY, before JS runs, so a locked phone rings with the system UI.
 *  - initCallKit() (mounted once in the signed-in tab layout) registers the PushKit token
 *    with our backend as platform 'ios-voip', and handles the system UI's answer/decline.
 *  - The existing Centrifugo foreground ring (incoming-call/[id].tsx) still covers the
 *    app-open case; dismissNativeRing() keeps the two in sync when the user acts on the
 *    in-app screen while CallKit is also ringing.
 *
 * Everything here is iOS-only and no-ops elsewhere. Android keeps the in-app ring for now.
 */

import { Platform } from 'react-native';
import {
  registerVoIPPush,
  getVoIPPushToken,
  addVoIPPushTokenUpdatedListener,
  addCallAnsweredListener,
  addCallEndedListener,
  getActiveCallSession,
  fulfillIncomingCallConnected,
  failIncomingCallConnected,
  reportCallEnded,
  type CallEndedReason,
} from 'expo-callkit-telecom';
import { api } from './api';

export interface NativeAnswer {
  /** Our backend's call session id (the /call/[id] route param). */
  serverCallId: string;
  kind: 'voice' | 'video';
  conversationId: string;
}

// serverCallIds the user answered (system UI or in-app) this session, so the ended-listener can
// tell a DECLINE while ringing (report missed to the backend) from a normal hang-up (already
// reported by the call screen).
const answeredServerIds = new Set<string>();

/**
 * One-time setup for the signed-in shell. Returns a cleanup for unmount.
 * onAnswered fires when the user answers from the SYSTEM UI (locked/backgrounded);
 * the caller navigates to the call screen and joins LiveKit.
 */
export function initCallKit(opts: {
  getToken: () => Promise<string>;
  onAnswered: (answer: NativeAnswer) => void;
}): () => void {
  if (Platform.OS !== 'ios') return () => {};

  // Start PushKit; safe to call on every launch. The token arrives sync (cached) or via the
  // update listener on first issue/rotation.
  registerVoIPPush();
  const sendToken = (token: string | null | undefined): void => {
    if (!token) return;
    void opts
      .getToken()
      .then((bearer) => api.registerPush(bearer, token, 'ios-voip'))
      .catch(() => {
        /* re-sent on next launch; registration is idempotent (token upsert) */
      });
  };
  try {
    sendToken(getVoIPPushToken()?.token);
  } catch {
    /* token not issued yet; the listener below covers it */
  }
  const tokenSub = addVoIPPushTokenUpdatedListener((e) => sendToken(e.token));

  const answeredSub = addCallAnsweredListener((e) => {
    void (async () => {
      try {
        const session = await getActiveCallSession();
        const ice = session?.incomingCallEvent;
        if (!session || !ice) {
          // Nothing to join (session already gone). Fail the answer so CallKit cleans up.
          await failIncomingCallConnected(e.id, e.requestId).catch(() => {});
          return;
        }
        answeredServerIds.add(ice.serverCallId);
        // Confirm to the OS promptly (the plugin's fulfillAnswerCallTimeout would otherwise
        // fail the call); the call screen takes over the media from here.
        await fulfillIncomingCallConnected(e.requestId).catch(() => {});
        const md = (ice.metadata ?? {}) as { kind?: string; conversationId?: string };
        opts.onAnswered({
          serverCallId: ice.serverCallId,
          kind: ice.hasVideo || md.kind === 'video' ? 'video' : 'voice',
          conversationId: md.conversationId ?? '',
        });
      } catch {
        await failIncomingCallConnected(e.id, e.requestId).catch(() => {});
      }
    })();
  });

  const endedSub = addCallEndedListener((e) => {
    // A decline while ringing (never answered): tell the backend it was missed so the caller's
    // UI stops ringing. Answered calls are ended by the call screen's own end path. The short
    // delay closes a race: the answered-listener marks answeredServerIds only after an await,
    // so an end event landing in that window would otherwise mis-report an answer as missed.
    const ice = e.session?.incomingCallEvent;
    if (!ice || answeredServerIds.has(ice.serverCallId)) return;
    setTimeout(() => {
      if (answeredServerIds.has(ice.serverCallId)) return;
      void opts
        .getToken()
        .then((bearer) => api.endCall(bearer, ice.serverCallId, { status: 'missed' }))
        .catch(() => {});
    }, 1500);
  });

  return () => {
    tokenSub.remove();
    answeredSub.remove();
    endedSub.remove();
  };
}

/**
 * Dismiss the native CallKit ring for a call the user just handled on the IN-APP incoming
 * screen (foreground: both the Centrifugo ring and the VoIP push fire). Best-effort no-op
 * when no matching native session exists.
 */
export async function dismissNativeRing(
  serverCallId: string,
  reason: CallEndedReason = 'answeredElsewhere',
): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    const session = await getActiveCallSession();
    if (session?.incomingCallEvent?.serverCallId === serverCallId) {
      answeredServerIds.add(serverCallId); // stop the ended-listener from reporting 'missed'
      await reportCallEnded(session.id, reason);
    }
  } catch {
    /* no native session; nothing to dismiss */
  }
}
