/**
 * CameraCapture: a full-screen in-app camera, shared by the Story and Moment
 * composers. Tapping "Camera" in either composer opens this modal; on capture it
 * hands the local file uri (and, for a photo, JPEG base64 for Quick Caption) back
 * to the composer, which then runs the SAME uploadFile path as a library pick.
 *
 * OTA-safe: expo-camera is already a configured native plugin (app.json) and is
 * in package.json, so adding this view ships over the air with no native rebuild.
 * No image compositing, no trimming, no native processing module is added here.
 *
 * API used (expo-camera 56): CameraView (ref.takePictureAsync / ref.recordAsync /
 * ref.stopRecording), useCameraPermissions, useMicrophonePermissions. Mode is
 * 'picture' by default and flips to 'video' only while the user is recording a
 * clip, because recordAsync requires the view to be mounted in video mode.
 */

import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CameraView,
  useCameraPermissions,
  useMicrophonePermissions,
  type CameraType,
  type CameraMode,
} from 'expo-camera';
import Svg, { Path, Circle } from 'react-native-svg';
import { useTheme, fonts } from '../../src/theme';

// Result handed back to the composer. base64 is only present for photos (videos
// never load their bytes into memory). isVideo routes the composer's upload.
export type CapturedMedia = {
  uri: string;
  isVideo: boolean;
  base64?: string;
};

export interface CameraCaptureProps {
  visible: boolean;
  onClose: () => void;
  onCaptured: (media: CapturedMedia) => void;
  // When false, the capture button only takes photos (no press-and-hold to record).
  // Stories allow video; callers that only want photos can pass allowVideo={false}.
  allowVideo?: boolean;
}

// ---------------------------------------------------------------------------
// Local icons (react-native-svg; do not touch the shared icons module).
// ---------------------------------------------------------------------------

function FlipGlyph({ size = 22, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M11 19H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2l1.5-2h5L16 7h2a2 2 0 0 1 2 2v3" />
      <Circle cx={12} cy={12.5} r={3} />
      <Path d="M20 16v4m0 0h-4m4 0-2.5-2.5" />
    </Svg>
  );
}

function CloseGlyph({ size = 22, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function CameraCapture({ visible, onClose, onCaptured, allowVideo = true }: CameraCaptureProps) {
  const insets = useSafeAreaInsets();
  const t = useTheme();

  const camRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const [facing, setFacing] = useState<CameraType>('back');
  const [mode, setMode] = useState<CameraMode>('picture');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [ready, setReady] = useState(false);

  const takePhoto = async () => {
    if (!camRef.current || busy || recording) return;
    setBusy(true);
    try {
      // quality 0.85 mirrors the library-pick quality; base64 feeds Quick Caption.
      const photo = await camRef.current.takePictureAsync({ quality: 0.85, base64: true });
      if (photo?.uri) {
        onCaptured({ uri: photo.uri, isVideo: false, base64: photo.base64 ?? undefined });
        onClose();
      }
    } catch {
      // Swallow: the composer stays open on the camera so the user can retry.
    } finally {
      setBusy(false);
    }
  };

  // Press-and-hold to record (stories only). recordAsync needs the view in video
  // mode, so we flip mode first; the await resolves when stopRecording is called.
  const startRecording = async () => {
    if (!allowVideo || !camRef.current || busy || recording) return;
    // Microphone permission so the clip has sound. Denial is non-fatal: a silent
    // recording is still useful, so we proceed either way.
    if (!micPermission?.granted) {
      try { await requestMicPermission(); } catch { /* proceed without audio */ }
    }
    setMode('video');
    setRecording(true);
    try {
      // 60s cap keeps the file small enough for the 99 MB upload proxy.
      const video = await camRef.current.recordAsync({ maxDuration: 60 });
      if (video?.uri) {
        onCaptured({ uri: video.uri, isVideo: true });
        onClose();
      }
    } catch {
      // Recording failed or was cut short; stay on the camera.
    } finally {
      setRecording(false);
      setMode('picture');
    }
  };

  const stopRecording = () => {
    if (!recording || !camRef.current) return;
    camRef.current.stopRecording();
  };

  // ---- Permission gate -----------------------------------------------------
  // permission === null => still loading the status; show nothing yet.
  const denied = permission != null && !permission.granted;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        {permission == null ? (
          <View style={styles.center}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : denied ? (
          <View style={[styles.center, { paddingHorizontal: 32 }]}>
            <Text style={styles.permTitle}>Camera access needed</Text>
            <Text style={styles.permBody}>
              {permission.canAskAgain
                ? 'Allow camera access to take a photo or video right here.'
                : 'Camera access is off. Turn it on in Settings to capture here.'}
            </Text>
            {permission.canAskAgain ? (
              <TouchableOpacity
                onPress={() => void requestPermission()}
                style={[styles.permBtn, { backgroundColor: t.grape }]}
                activeOpacity={0.85}
              >
                <Text style={styles.permBtnTxt}>Allow camera</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity onPress={onClose} style={styles.permCancel} activeOpacity={0.7}>
              <Text style={styles.permCancelTxt}>Not now</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <CameraView
              ref={camRef}
              style={StyleSheet.absoluteFill}
              facing={facing}
              mode={mode}
              onCameraReady={() => setReady(true)}
            />

            {/* Top bar: close (left). Sits below the status bar. */}
            <View style={[styles.topBar, { top: insets.top + 8 }]}>
              <TouchableOpacity
                onPress={onClose}
                disabled={recording}
                style={styles.iconBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                activeOpacity={0.7}
                accessibilityLabel="Close camera"
              >
                <CloseGlyph color="#fff" />
              </TouchableOpacity>
              {recording ? (
                <View style={styles.recPill}>
                  <View style={styles.recDot} />
                  <Text style={styles.recTxt}>REC</Text>
                </View>
              ) : null}
            </View>

            {/* Bottom controls: flip (left) + shutter (center). */}
            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 24 }]}>
              <TouchableOpacity
                onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
                disabled={recording}
                style={[styles.iconBtn, recording && { opacity: 0.4 }]}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                activeOpacity={0.7}
                accessibilityLabel="Flip camera"
              >
                <FlipGlyph color="#fff" />
              </TouchableOpacity>

              {/* Shutter: tap = photo. Press-and-hold = record (stories). */}
              <TouchableOpacity
                onPress={() => void takePhoto()}
                onLongPress={allowVideo ? () => void startRecording() : undefined}
                onPressOut={recording ? stopRecording : undefined}
                delayLongPress={260}
                disabled={busy || !ready}
                activeOpacity={0.85}
                style={styles.shutterOuter}
                accessibilityLabel={allowVideo ? 'Take photo (hold to record)' : 'Take photo'}
              >
                <View style={[styles.shutterInner, recording && styles.shutterRecording]} />
                {busy ? (
                  <View style={StyleSheet.absoluteFill}>
                    <ActivityIndicator color="#fff" style={StyleSheet.absoluteFill} />
                  </View>
                ) : null}
              </TouchableOpacity>

              {/* Spacer to keep the shutter centered opposite the flip button. */}
              <View style={styles.iconBtn} />
            </View>

            {allowVideo && !recording ? (
              <Text style={[styles.holdHint, { bottom: insets.bottom + 96 }]}>Hold for video</Text>
            ) : null}
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },

  // Permission gate copy.
  permTitle: { color: '#fff', fontFamily: fonts.displaySemiBold, fontSize: 19, textAlign: 'center' },
  permBody: { color: 'rgba(255,255,255,0.8)', fontFamily: fonts.body, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  permBtn: { marginTop: 8, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999 },
  permBtnTxt: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 14 },
  permCancel: { marginTop: 4, paddingHorizontal: 16, paddingVertical: 8 },
  permCancelTxt: { color: 'rgba(255,255,255,0.7)', fontFamily: fonts.bodyMedium, fontSize: 14 },

  topBar: {
    position: 'absolute', left: 16, right: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  iconBtn: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  recPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  recDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#FF453A' },
  recTxt: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 11, letterSpacing: 1 },

  bottomBar: {
    position: 'absolute', left: 24, right: 24, bottom: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  shutterOuter: {
    width: 78, height: 78, borderRadius: 39,
    borderWidth: 4, borderColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center', justifyContent: 'center',
    ...Platform.select({ android: { backgroundColor: 'rgba(255,255,255,0.08)' } }),
  },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#fff' },
  shutterRecording: { width: 32, height: 32, borderRadius: 8, backgroundColor: '#FF453A' },
  holdHint: {
    position: 'absolute', alignSelf: 'center',
    color: 'rgba(255,255,255,0.75)', fontFamily: fonts.bodyMedium, fontSize: 12,
  },
});
