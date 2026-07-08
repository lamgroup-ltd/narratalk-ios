/**
 * QR add-friend screen -- Zalo-style layout, NarraTalk styling.
 *
 * Two tabs via a top segmented control:
 *   "My QR code"  -- centered card: avatar + name + QR + Share button.
 *   "Scan"        -- full-bleed camera, framed viewfinder, dimmed mask,
 *                    instant connect on scan with name-resolved success state.
 *
 * Opened from a QR icon button in the Find tab header (one entry point).
 * All connect logic is self-contained; uses the same extractIdentityId parser
 * and api.connect() call that was in find.tsx.
 */
import React, {
  useState, useEffect, useRef, useCallback,
} from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
  Share, Vibration, Dimensions, Platform,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import { useRouter } from 'expo-router';
import { useApiToken } from '../src/lib/auth';
import { api } from '../src/lib/api';
import { useTheme, fonts, radii, shadows } from '../src/theme';
import { Avatar } from '../src/components/Avatar';
import { t } from '../src/lib/i18n';

// ---------------------------------------------------------------------------
// Local icons (kept local so the shared icons file is never touched)
// ---------------------------------------------------------------------------

/** Back chevron (matches the stroke icon set). */
function ChevronLeft({ size = 24, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M15 5l-7 7 7 7" stroke={color} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Checkmark for the success card. */
function CheckGlyph({ size = 26, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4.5 12.5l5 5 10-11" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extract NarraNetwork identity ID from a narratalk.app/?ref=<id> URL or bare UUID. */
function extractIdentityId(scanned: string): string | null {
  const s = scanned.trim();
  const refMatch = s.match(/[?&]ref=([0-9a-f-]{36})/i);
  if (refMatch) return refMatch[1] ?? null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return s;
  return null;
}

function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const { width: SCREEN_W } = Dimensions.get('window');
const CARD_W = Math.min(SCREEN_W - 48, 340);
const FRAME_SIZE = 244;
const CORNER_SIZE = 34;

type TabId = 'my-qr' | 'scan';

type ScanState = 'idle' | 'scanning' | 'sending' | 'done' | 'error' | 'duplicate' | 'self';

// ---------------------------------------------------------------------------
// My QR card
// ---------------------------------------------------------------------------

function MyQrTab({
  myIdentityId,
  displayName,
  avatarUrl,
}: {
  myIdentityId: string | null;
  displayName: string;
  avatarUrl?: string | null;
}) {
  const t_ = useTheme();
  const insets = useSafeAreaInsets();

  const qrValue = myIdentityId
    ? `https://narratalk.app/?ref=${myIdentityId}`
    : null;

  const handleShare = async () => {
    if (!qrValue) return;
    try {
      await Share.share({
        title: 'NarraTalk',
        message: `${t('Add me on NarraTalk')} ${qrValue}`,
        url: qrValue,
      });
    } catch {
      // dismissed -- not an error
    }
  };

  return (
    <View style={[myQrStyles.root, { backgroundColor: t_.bgAlt, paddingBottom: insets.bottom + 24 }]}>
      {/* Tinted background fills the screen; card floats in the center */}
      <View style={myQrStyles.centerWrapper}>
        <View style={[myQrStyles.card, { backgroundColor: t_.surface }, shadows.lg]}>
          {/* Avatar (shared circular treatment, matching the web Avatar direction) */}
          <View style={myQrStyles.avatarWrap}>
            <Avatar
              color={t_.ink}
              initial={initial(displayName || 'N')}
              uri={avatarUrl ?? undefined}
              size={76}
            />
          </View>

          {/* Name + subtitle */}
          <Text style={[myQrStyles.name, { color: t_.ink }]} numberOfLines={1}>
            {displayName || t('My profile')}
          </Text>
          <Text style={[myQrStyles.sub, { color: t_.grape }]}>
            NarraTalk
          </Text>

          {/* QR code */}
          <View style={[myQrStyles.qrWrap, { borderColor: t_.grapeSoft, backgroundColor: '#fff' }]}>
            {qrValue ? (
              <QRCode
                value={qrValue}
                size={184}
                color={t_.ink}
                backgroundColor="#ffffff"
              />
            ) : (
              <ActivityIndicator color={t_.grape} size="large" style={{ width: 184, height: 184 }} />
            )}
          </View>

          {/* Helper text */}
          <Text style={[myQrStyles.hint, { color: t_.fg3 }]}>
            {t('Scan the QR code to add me as a friend.')}
          </Text>
        </View>

        {/* Share button below the card */}
        <TouchableOpacity
          style={[myQrStyles.shareBtn, { backgroundColor: t_.grape }, shadows.sm]}
          onPress={() => void handleShare()}
          activeOpacity={0.85}
        >
          <Text style={myQrStyles.shareBtnText}>
            {t('Share invite link')}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const myQrStyles = StyleSheet.create({
  root: { flex: 1 },
  centerWrapper: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 20,
  },
  card: {
    width: CARD_W,
    borderRadius: radii.xl,
    alignItems: 'center',
    paddingTop: 30,
    paddingBottom: 26,
    paddingHorizontal: 24,
    gap: 8,
  },
  avatarWrap: { marginBottom: 4 },
  name: { fontSize: 21, fontFamily: fonts.displaySemiBold, letterSpacing: -0.2, textAlign: 'center' },
  sub: { fontSize: 12, marginTop: -2, fontFamily: fonts.bodyBold, letterSpacing: 0.6, textTransform: 'uppercase' },
  qrWrap: {
    marginVertical: 12,
    padding: 18,
    borderRadius: radii.lg,
    borderWidth: 2,
  },
  hint: { fontSize: 13, textAlign: 'center', lineHeight: 19, paddingHorizontal: 8, fontFamily: fonts.body },
  shareBtn: {
    borderRadius: radii.pill,
    paddingHorizontal: 32,
    paddingVertical: 15,
    width: CARD_W,
    alignItems: 'center',
  },
  shareBtnText: { fontSize: 15, fontFamily: fonts.bodyBold, color: '#fff' },
});

// ---------------------------------------------------------------------------
// Scanner tab
// ---------------------------------------------------------------------------

function ScanTab({
  myIdentityId,
  onDone,
}: {
  myIdentityId: string | null;
  onDone?: () => void;
}) {
  const t_ = useTheme();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();

  const [permission, requestPermission] = useCameraPermissions();
  const [scanState, setScanState] = useState<ScanState>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [resolvedName, setResolvedName] = useState('');
  const lastScanned = useRef<string | null>(null);

  // Request camera permission on mount if not yet granted.
  useEffect(() => {
    if (!permission?.granted && permission?.canAskAgain !== false) {
      void requestPermission();
    }
  }, []);  // intentional one-time effect

  const resetScan = () => {
    setScanState('idle');
    setStatusMessage('');
    setResolvedName('');
    lastScanned.current = null;
  };

  const handleBarcode = useCallback(async ({ data }: { data: string }) => {
    if (
      lastScanned.current === data ||
      scanState === 'sending' ||
      scanState === 'done'
    ) return;

    lastScanned.current = data;
    const targetId = extractIdentityId(data);

    if (!targetId) {
      setScanState('error');
      setStatusMessage(t("That doesn't look like a NarraTalk QR code."));
      return;
    }
    if (targetId === myIdentityId) {
      setScanState('self');
      setStatusMessage(t("That's your own QR code."));
      return;
    }

    setScanState('sending');
    Vibration.vibrate(50);

    try {
      const bearer = await getToken();
      await api.connect(bearer, targetId);

      // Resolve the name so the success card can show it.
      try {
        const bearer2 = await getToken();
        const profs = await api.resolveChatProfiles(bearer2, [targetId]);
        setResolvedName(profs[0]?.displayName ?? '');
      } catch {
        setResolvedName('');
      }

      setScanState('done');
      Vibration.vibrate([0, 80, 40, 80]);
    } catch (err) {
      const msg = (err as Error)?.message ?? '';
      if (msg.includes('409') || msg.toLowerCase().includes('already')) {
        setScanState('duplicate');
        setStatusMessage(t('Already connected or request already sent.'));
      } else {
        setScanState('error');
        setStatusMessage(t('Could not send request. Please try again.'));
      }
    }
  }, [scanState, myIdentityId, getToken]);

  if (!permission?.granted) {
    return (
      <View style={[scanStyles.permRoot, { backgroundColor: t_.bg }]}>
        <View style={[scanStyles.permIcon, { backgroundColor: t_.grapeSoft }]}>
          <Text style={{ fontSize: 34 }}>{'\u{1F4F7}'}</Text>
        </View>
        <Text style={[scanStyles.permTitle, { color: t_.ink }]}>
          {t('Camera access needed')}
        </Text>
        <Text style={[scanStyles.permSub, { color: t_.fg3 }]}>
          {t('Enable camera access to scan QR codes and add friends.')}
        </Text>
        <TouchableOpacity
          style={[scanStyles.permBtn, { backgroundColor: t_.grape }, shadows.sm]}
          onPress={() => void requestPermission()}
          activeOpacity={0.85}
        >
          <Text style={scanStyles.permBtnText}>
            {t('Allow camera')}
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  const isActive = scanState === 'idle' || scanState === 'scanning';

  return (
    <View style={scanStyles.root}>
      {/* Full-bleed camera */}
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={isActive ? handleBarcode : undefined}
      />

      {/* Dimmed mask: top strip */}
      <View style={[scanStyles.maskTop, { backgroundColor: 'rgba(20,16,28,0.58)' }]} />
      {/* Middle row: dim sides + viewfinder gap */}
      <View style={scanStyles.maskMiddleRow}>
        <View style={[scanStyles.maskSide, { backgroundColor: 'rgba(20,16,28,0.58)' }]} />
        {/* Transparent viewfinder window */}
        <View style={[scanStyles.viewfinder]}>
          {/* Four rounded corner brackets (grape accent) */}
          <View style={[scanStyles.corner, scanStyles.cornerTL, { borderColor: t_.grape }]} />
          <View style={[scanStyles.corner, scanStyles.cornerTR, { borderColor: t_.grape }]} />
          <View style={[scanStyles.corner, scanStyles.cornerBL, { borderColor: t_.grape }]} />
          <View style={[scanStyles.corner, scanStyles.cornerBR, { borderColor: t_.grape }]} />
        </View>
        <View style={[scanStyles.maskSide, { backgroundColor: 'rgba(20,16,28,0.58)' }]} />
      </View>
      {/* Dimmed mask: bottom strip */}
      <View style={[scanStyles.maskBottom, { backgroundColor: 'rgba(20,16,28,0.58)', paddingBottom: insets.bottom + 32 }]}>

        {/* Status area under the frame */}
        {scanState === 'idle' || scanState === 'scanning' ? (
          <Text style={scanStyles.hint}>
            {t('Point the frame at a QR code to add a friend')}
          </Text>
        ) : scanState === 'sending' ? (
          <View style={scanStyles.statusRow}>
            <ActivityIndicator color="#fff" size="small" />
            <Text style={scanStyles.statusText}>
              {t('Sending request...')}
            </Text>
          </View>
        ) : scanState === 'done' ? (
          // Success card
          <View style={[scanStyles.successCard, { backgroundColor: t_.surface }, shadows.lg]}>
            <View style={[scanStyles.successIconWrap, { backgroundColor: t_.mintSoft }]}>
              <CheckGlyph size={26} color={t_.mint} />
            </View>
            <Text style={[scanStyles.successTitle, { color: t_.ink }]}>
              {resolvedName
                ? `${t('Friend request sent to')} ${resolvedName}!`
                : t('Friend request sent!')}
            </Text>
            <Text style={[scanStyles.successSub, { color: t_.fg3 }]}>
              {t("You'll be friends once they accept.")}
            </Text>
            <View style={scanStyles.successBtns}>
              <TouchableOpacity
                style={[scanStyles.successBtn, { borderColor: t_.border }]}
                onPress={resetScan}
                activeOpacity={0.85}
              >
                <Text style={[scanStyles.successBtnText, { color: t_.fg2 }]}>
                  {t('Scan again')}
                </Text>
              </TouchableOpacity>
              {onDone ? (
                <TouchableOpacity
                  style={[scanStyles.successBtn, scanStyles.successBtnPrimary, { backgroundColor: t_.grape }]}
                  onPress={onDone}
                  activeOpacity={0.85}
                >
                  <Text style={[scanStyles.successBtnText, { color: '#fff' }]}>
                    {t('Done')}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : (
          // Error / self / duplicate card
          <View style={[scanStyles.errorCard]}>
            <Text style={scanStyles.errorText}>
              {statusMessage}
            </Text>
            <TouchableOpacity
              style={[scanStyles.retryBtn, { backgroundColor: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.32)' }]}
              onPress={resetScan}
              activeOpacity={0.85}
            >
              <Text style={scanStyles.retryBtnText}>
                {t('Try again')}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}

const MASK_SIDE = (SCREEN_W - FRAME_SIZE) / 2;

const scanStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },

  // Mask layers that create the dimmed-surround effect.
  maskTop: { height: 150 },
  maskMiddleRow: { flexDirection: 'row', height: FRAME_SIZE },
  maskSide: { width: MASK_SIDE },
  viewfinder: { width: FRAME_SIZE, height: FRAME_SIZE, position: 'relative' },
  maskBottom: { flex: 1, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 30 },

  // Corner brackets
  corner: { position: 'absolute', width: CORNER_SIZE, height: CORNER_SIZE, borderWidth: 3.5 },
  cornerTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 8 },
  cornerTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 8 },
  cornerBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 8 },
  cornerBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 8 },

  hint: { fontSize: 14, color: 'rgba(255,255,255,0.82)', textAlign: 'center', lineHeight: 20, fontFamily: fonts.bodyMedium, paddingHorizontal: 24 },

  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusText: { fontSize: 14, color: '#fff', fontFamily: fonts.bodySemiBold },

  successCard: {
    width: SCREEN_W - 48,
    borderRadius: radii.xl,
    padding: 22,
    alignItems: 'center',
    gap: 6,
  },
  successIconWrap: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  successTitle: { fontSize: 17, fontFamily: fonts.displaySemiBold, textAlign: 'center', letterSpacing: -0.2 },
  successSub: { fontSize: 13, textAlign: 'center', lineHeight: 18, fontFamily: fonts.body },
  successBtns: { flexDirection: 'row', gap: 10, marginTop: 14 },
  successBtn: {
    borderRadius: radii.pill,
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderWidth: 1,
  },
  successBtnPrimary: { borderWidth: 0 },
  successBtnText: { fontSize: 14, fontFamily: fonts.bodySemiBold },

  errorCard: { alignItems: 'center', gap: 16, paddingHorizontal: 24 },
  errorText: { fontSize: 15, color: '#fff', textAlign: 'center', lineHeight: 21, fontFamily: fonts.bodyMedium },
  retryBtn: { borderRadius: radii.pill, paddingHorizontal: 22, paddingVertical: 11, borderWidth: 1 },
  retryBtnText: { fontSize: 14, fontFamily: fonts.bodySemiBold, color: '#fff' },

  // Camera permission screen
  permRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 14 },
  permIcon: { width: 84, height: 84, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  permTitle: { fontSize: 21, fontFamily: fonts.displaySemiBold, textAlign: 'center', letterSpacing: -0.2 },
  permSub: { fontSize: 14, textAlign: 'center', lineHeight: 20, fontFamily: fonts.body, paddingHorizontal: 8 },
  permBtn: { borderRadius: radii.pill, paddingHorizontal: 28, paddingVertical: 15, marginTop: 10 },
  permBtnText: { fontSize: 15, fontFamily: fonts.bodyBold, color: '#fff' },
});

// ---------------------------------------------------------------------------
// Root screen
// ---------------------------------------------------------------------------

export default function QrScreen() {
  const t_ = useTheme();
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<TabId>('my-qr');
  const [myIdentityId, setMyIdentityId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  // Bootstrap identity + profile in one shot.
  useEffect(() => {
    (async () => {
      try {
        const bearer = await getToken();
        const me = await api.whoami(bearer);
        setMyIdentityId(me.identityId);
        // getMyProfile gives display name and avatar.
        const profile = await api.getMyProfile(bearer).catch(() => null);
        if (profile) {
          setDisplayName(profile.displayName ?? '');
          setAvatarUrl(profile.avatarUrl ?? null);
        }
      } catch {
        // non-fatal; QR still renders if identityId arrives
      }
    })();
  }, []);  // stable getToken reference from useApiToken

  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
    }
  };

  const TABS: { id: TabId; label: string }[] = [
    { id: 'my-qr', label: t('My QR code') },
    { id: 'scan', label: t('Scan') },
  ];

  return (
    <View style={[rootStyles.root, { backgroundColor: t_.bg }]}>
      {/* Header */}
      <View
        style={[
          rootStyles.header,
          {
            paddingTop: insets.top + (Platform.OS === 'android' ? 10 : 14),
            backgroundColor: t_.surface,
            borderBottomColor: t_.border,
          },
        ]}
      >
        {/* Back button */}
        <TouchableOpacity
          onPress={goBack}
          style={[rootStyles.backBtn, { backgroundColor: t_.surfaceSunken }]}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={t('Back')}
        >
          <ChevronLeft size={22} color={t_.ink} />
        </TouchableOpacity>

        <Text style={[rootStyles.headerTitle, { color: t_.ink }]}>
          {t('Add friend')}
        </Text>

        {/* Spacer to balance the back button */}
        <View style={rootStyles.backBtn} />
      </View>

      {/* Segmented control */}
      <View style={[rootStyles.tabBar, { backgroundColor: t_.surface, borderBottomColor: t_.border }]}>
        <View style={[rootStyles.segControl, { backgroundColor: t_.surfaceSunken }]}>
          {TABS.map(({ id, label }) => {
            const active = tab === id;
            return (
              <TouchableOpacity
                key={id}
                style={[
                  rootStyles.segItem,
                  active && [rootStyles.segItemActive, { backgroundColor: t_.surface }, shadows.xs],
                ]}
                onPress={() => setTab(id)}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    rootStyles.segLabel,
                    { color: active ? t_.grape : t_.fg3 },
                  ]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Tab content */}
      <View style={rootStyles.content}>
        {tab === 'my-qr' ? (
          <MyQrTab
            myIdentityId={myIdentityId}
            displayName={displayName}
            avatarUrl={avatarUrl}
          />
        ) : (
          <ScanTab
            myIdentityId={myIdentityId}
            onDone={goBack}
          />
        )}
      </View>
    </View>
  );
}

const rootStyles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  backBtn: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 19, fontFamily: fonts.displaySemiBold, letterSpacing: -0.2 },

  tabBar: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  segControl: {
    flexDirection: 'row',
    borderRadius: radii.md,
    padding: 4,
  },
  segItem: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    borderRadius: radii.sm,
  },
  segItemActive: {},
  segLabel: { fontSize: 14, fontFamily: fonts.bodySemiBold },

  content: { flex: 1 },
});
