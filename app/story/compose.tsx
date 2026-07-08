/**
 * Story composer: pick a photo or video (or type text), choose an audience, post.
 *
 * Visual parity with the web StoryComposer (apps/narratalk-web/src/components/
 * Stories.tsx):
 *   - A 9:16 preview over an ink gradient, with a blurred fill behind any picked
 *     photo/video so the whole frame is filled, and a centered "Share a moment..."
 *     caption input.
 *   - An "Add photo or video" button (the web uses a single combined file input),
 *     plus an in-app "Camera" button (item 17).
 *   - "Who can see this" label + a grid of audience cards with the active card
 *     tinted (web gold-active -> grape in the blush theme), now including a
 *     "Custom..." card that opens a connection picker (item 10a).
 *   - A "Share" pill (web navy primary -> grape).
 *
 * Creative tools layered on top of the original visual-parity screen:
 *   - Item 10a Custom audience: "Custom..." opens AudiencePicker; on confirm the
 *     post is sent with { audienceKind: 'custom_list', customAudience: [...ids] }.
 *   - Item 10b Overlays: draggable text + emoji layers over the media (StoryOverlays).
 *     These are CLIENT-COMPOSITED METADATA: persisted inside createStory's freeform
 *     mediaRef ({ url, overlays: [...] }) and painted in THIS preview, but the story
 *     VIEWER (app/story/[authorId].tsx) does not yet render them (a follow-up). No
 *     native image compositing is done.
 *   - Item 17 Camera: CameraCapture (expo-camera) feeds the same uploadFile path as
 *     a library pick.
 *
 * The original pick/upload/createStory flow, Quick Caption, the upload-progress
 * card, and the centered caption are all preserved; the two prior pick handlers
 * remain merged behind one library button and now share an uploadFromUri helper
 * with the camera.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Platform,
  Alert,
  Image,
  type LayoutChangeEvent,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { VideoView, useVideoPlayer } from 'expo-video';
import Svg, { Path, Circle, Defs, LinearGradient as SvgLinearGradient, Stop, Rect } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApiToken } from '../../src/lib/auth';
import { api, mediaUrl as abs, type StoryAudienceKind } from '../../src/lib/api';
import { useTheme, fonts, radii, spacing } from '../../src/theme';
import { PostingToast, QuickCaptionPill } from '../../src/components/ComposeKit';
import { markStoriesRailDirty } from '../../src/components/StoriesRail';
import CameraCapture, { type CapturedMedia } from '../components/CameraCapture';
import AudiencePicker from '../components/AudiencePicker';
import { StoryOverlays, OverlayToolbar, type StoryOverlay } from '../components/StoryOverlays';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type AudienceOption = { value: StoryAudienceKind; label: string; hint: string };

// Mirrors the web AUDIENCE_OPTIONS exactly (label + hint).
const AUDIENCE_OPTIONS: AudienceOption[] = [
  { value: 'everyone',      label: 'Everyone',      hint: 'anyone connected to you' },
  { value: 'close_friends', label: 'Close friends', hint: 'your close-friends list' },
  { value: 'family',        label: 'Family',        hint: 'family relationships' },
  { value: 'work_contacts', label: 'Work',          hint: 'colleagues and vendors' },
];

// ---------------------------------------------------------------------------
// Local icons (do NOT edit src/components/icons.tsx -- keep these local).
// ---------------------------------------------------------------------------

// ImagePlus, matching lucide ImagePlus on the web "Add photo or video" button.
function ImagePlusGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M21 12.5V6.5A2.5 2.5 0 0 0 18.5 4H5.5A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20h7"
        stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
      />
      <Circle cx={8.5} cy={9} r={1.5} fill={color} />
      <Path d="M4 16.5 8.5 12l3.5 3.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M18 15v6M15 18h6" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

// Camera glyph (lucide "camera"), for the in-app capture button.
function CameraGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M14.5 4h-5L8 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-4l-1.5-2Z"
        stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
      />
      <Circle cx={12} cy={13} r={3.2} stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function StoryComposeScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const t = useTheme();

  const [body, setBody] = useState('');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaKind, setMediaKind] = useState<'image' | 'video'>('image');
  const [uploading, setUploading] = useState(false);
  const [audience, setAudience] = useState<StoryAudienceKind>('everyone');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Top-center progress card (real upload bytes, then a brief "Posting…").
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  // JPEG base64 of the picked photo, kept for Quick Caption (images only; null for video).
  const [mediaBase64, setMediaBase64] = useState<string | null>(null);
  const [captioning, setCaptioning] = useState(false);
  // In-app camera sheet (item 17). Capture routes through the same upload path.
  const [cameraOpen, setCameraOpen] = useState(false);
  // Custom audience (item 10a): selected NarraID ids + the picker sheet.
  const [customAudience, setCustomAudience] = useState<string[]>([]);
  const [audiencePickerOpen, setAudiencePickerOpen] = useState(false);
  // Creative overlays (item 10b): draggable text + emoji layers over the media.
  // CLIENT-COMPOSITED METADATA -- persisted in mediaRef.overlays, painted in this
  // preview, but NOT yet rendered by the story viewer (a follow-up for that agent).
  const [overlays, setOverlays] = useState<StoryOverlay[]>([]);
  const [editingOverlayId, setEditingOverlayId] = useState<string | null>(null);
  // Measured preview box, so overlay fractions convert to px. Locking the scroll
  // while a layer is dragged keeps the pan from fighting the ScrollView.
  const [previewSize, setPreviewSize] = useState({ w: 0, h: 0 });
  const [dragLocked, setDragLocked] = useState(false);

  // Video preview player (only active when a video is picked; null source = no-op).
  const videoPlayer = useVideoPlayer(mediaKind === 'video' && mediaUrl ? { uri: abs(mediaUrl) } : null, (p) => {
    p.loop = true;
    if (mediaKind === 'video' && mediaUrl) p.play();
  });

  // Shared upload path for BOTH a library pick and an in-app camera capture: take a
  // local file uri (+ optional JPEG base64 for Quick Caption) and run the existing
  // uploadFile flow with the real upload-progress card. Used by pickMedia and the
  // CameraCapture onCaptured handler so capture and library are identical downstream.
  const uploadFromUri = async (uri: string, isVideo: boolean, base64?: string, fileName?: string) => {
    // Preserve the real container extension. iOS PHPicker / the camera usually hand back a
    // null fileName and a .mov uri (QuickTime/HEVC); forcing .mp4 stored those bytes mislabeled,
    // and the server (which maps .mov -> video/mp4 when serving) could not normalize them, so the
    // story would not play. Derive the extension from the uri and only synthesize one when it has none.
    const uriExt = uri.split('?')[0].split('.').pop()?.toLowerCase();
    const ext = uriExt && uriExt.length <= 4 ? uriExt : isVideo ? 'mov' : 'jpg';
    const filename = fileName ?? `story-${Date.now()}.${ext}`;
    const contentType = isVideo ? 'video/quicktime' : 'image/jpeg';
    setError(null);
    setUploading(true);
    setProgress({ pct: 0.08, label: isVideo ? 'Uploading video…' : 'Uploading photo…' });
    try {
      const bearer = await getToken();
      const ref = await api.uploadFile(bearer, uri, filename, contentType, undefined, (f) => {
        setProgress({ pct: f, label: f >= 0.999 ? 'Almost there…' : isVideo ? 'Uploading video…' : 'Uploading photo…' });
      });
      setMediaUrl(ref.fileUrl);
      setMediaKind(isVideo ? 'video' : 'image');
      // Keep the JPEG base64 for Quick Caption (photos only; a video has null base64).
      setMediaBase64(!isVideo && base64 ? base64 : null);
    } catch {
      setError('Could not upload that file. Try another.');
    } finally {
      setUploading(false);
      setProgress(null);
    }
  };

  // One combined photo-or-video picker, matching the web's single file input
  // (accept="image/*,video/*"). Routes by the picked asset type; the upload +
  // createStory logic is identical to the prior separate handlers.
  const pickMedia = async () => {
    // No permission request: iOS launchImageLibraryAsync uses PHPicker (needs no permission and no
    // NSPhotoLibraryUsageDescription). Requesting it crashed the app (TCC/SIGABRT) on builds missing
    // that Info.plist key.
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.85,
      allowsEditing: false,
      // base64 is only produced for images (JPEG); videos return null, so this does NOT
      // load video bytes into memory. We keep it to feed Quick Caption.
      base64: true,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const isVideo = asset.type === 'video';
    if ((asset.fileSize ?? 0) > 99 * 1024 * 1024) {
      setError('Photos and videos are limited to 99 MB.');
      return;
    }
    await uploadFromUri(asset.uri, isVideo, asset.base64 ?? undefined, asset.fileName ?? undefined);
  };

  // In-app camera capture (item 17): hand the captured file to the shared upload path.
  const onCameraCaptured = (media: CapturedMedia) => {
    void uploadFromUri(media.uri, media.isVideo, media.base64);
  };

  const post = async () => {
    const trimmedBody = body.trim();
    if (!trimmedBody && !mediaUrl) {
      setError('Write something or add a photo or video.');
      return;
    }
    setPosting(true);
    setError(null);
    setProgress({ pct: 0.9, label: 'Posting…' });
    try {
      const bearer = await getToken();
      // Custom audience (item 10a): when the user picked a custom list, send the ids.
      // If they chose "Custom" but selected no one, fall back to "everyone" so the
      // post never silently goes to nobody.
      const effectiveAudience: StoryAudienceKind =
        audience === 'custom_list' && customAudience.length === 0 ? 'everyone' : audience;
      const customField =
        effectiveAudience === 'custom_list' ? { customAudience } : {};
      if (mediaUrl) {
        // Persist creative overlays inside the freeform mediaRef (item 10b). NOTE:
        // the story viewer does not paint these yet; they are authored + saved now,
        // viewer rendering is a follow-up. Empty array => omit to keep mediaRef clean.
        const mediaRef: Record<string, unknown> = { url: mediaUrl };
        if (overlays.length > 0) mediaRef.overlays = overlays;
        await api.createStory(bearer, {
          kind: mediaKind,
          mediaRef,
          ...(trimmedBody ? { body: trimmedBody } : {}),
          audienceKind: effectiveAudience,
          ...customField,
        });
      } else {
        await api.createStory(bearer, {
          kind: 'text',
          body: trimmedBody,
          audienceKind: effectiveAudience,
          ...customField,
        });
      }
      setProgress(null);
      // Tell the rail a fresh story exists so its next focus refetches immediately
      // (the rail otherwise skips focus refreshes that are not stale).
      markStoriesRailDirty();
      if (router.canGoBack()) router.back();
      else router.replace('/(tabs)/chats' as never);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post story. Try again.');
      setPosting(false);
      setProgress(null);
    }
  };

  // Quick Caption: ask NarraLanguage to write a caption in the poster's voice from the
  // picked photo. Seamless (no confirm step): the result drops straight into the box.
  const runQuickCaption = async () => {
    if (captioning || !mediaBase64) return;
    setCaptioning(true);
    try {
      const bearer = await getToken();
      const res = await api.quickCaption(bearer, {
        images: [{ base64: mediaBase64, mediaType: 'image/jpeg' }],
        ...(body.trim() ? { existing: body.trim() } : {}),
      });
      if (res.caption) setBody(res.caption);
    } catch {
      /* leave the caption as-is; the user can type their own */
    } finally {
      setCaptioning(false);
    }
  };

  const canPost = !posting && !uploading && (body.trim().length > 0 || mediaUrl !== null);
  const hasMedia = mediaUrl !== null;

  return (
    <View style={[styles.root, { backgroundColor: t.bg, paddingTop: insets.top }]}>
      {/* Top bar: Cancel / New story / Share (web header + footer share, folded
          into one native bar). */}
      <View style={[styles.topBar, { borderBottomColor: t.border }]}>
        <TouchableOpacity
          onPress={() => { if (router.canGoBack()) router.back(); }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.7}
        >
          <Text style={[styles.cancelText, { color: t.fg2 }]}>Cancel</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: t.ink }]}>New story</Text>
        <TouchableOpacity
          onPress={() => void post()}
          disabled={!canPost}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.85}
          style={[
            styles.shareBtn,
            canPost
              ? { backgroundColor: t.grape, shadowColor: t.grape }
              : { backgroundColor: t.surfaceSunken, shadowColor: 'transparent', elevation: 0 },
          ]}
        >
          <Text style={[styles.shareText, { color: canPost ? '#fff' : t.fg3 }]}>Share</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!dragLocked}
      >
        {/* Preview: 9:16 over an ink -> ink-soft gradient, with a blurred fill
            behind any picked media and a centered caption input (web parity). */}
        <View
          style={[styles.previewWrap, { backgroundColor: mediaUrl ? '#000' : 'transparent' }]}
          onLayout={(e: LayoutChangeEvent) =>
            setPreviewSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
          }
        >
          {!mediaUrl ? (
            <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
              <Defs>
                <SvgLinearGradient id="composebg" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor={t.ink} />
                  <Stop offset="1" stopColor={t.inkSoft} />
                </SvgLinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#composebg)" />
            </Svg>
          ) : null}

          {mediaUrl && mediaKind === 'video' ? (
            <VideoView
              player={videoPlayer}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              nativeControls={false}
            />
          ) : mediaUrl ? (
            <>
              <Image
                source={{ uri: abs(mediaUrl) }}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
                blurRadius={24}
              />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.2)' }]} />
              <Image
                source={{ uri: abs(mediaUrl) }}
                style={StyleSheet.absoluteFill}
                resizeMode="contain"
              />
            </>
          ) : null}
          {/* Caption: always shown so the user can type, centered (web textarea). */}
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder="Share a moment..."
            placeholderTextColor="rgba(255,247,245,0.7)"
            multiline
            style={[styles.bodyInput, { zIndex: 10 }]}
            textAlign="center"
          />
          {/* Quick Caption: only for photo stories (a video has no base64 to describe). */}
          {mediaUrl && mediaKind === 'image' && mediaBase64 ? (
            <QuickCaptionPill
              busy={captioning}
              onPress={() => void runQuickCaption()}
              style={styles.storyQc}
            />
          ) : null}
          {/* Draggable text + emoji overlays, painted over the media (item 10b).
              Only on a photo/video story (text-only has no media to decorate). */}
          {mediaUrl ? (
            <StoryOverlays
              overlays={overlays}
              setOverlays={setOverlays}
              setEditingId={setEditingOverlayId}
              boxW={previewSize.w}
              boxH={previewSize.h}
              onDragActiveChange={setDragLocked}
            />
          ) : null}
        </View>

        {/* Media source row: library pick (web single file input) + in-app camera. */}
        <View style={styles.mediaRow}>
          <TouchableOpacity
            onPress={() => void pickMedia()}
            disabled={uploading}
            style={[styles.addMediaBtn, { borderColor: t.border, backgroundColor: t.surface }]}
            activeOpacity={0.7}
          >
            {uploading ? (
              <ActivityIndicator color={t.grapeDeep} size="small" />
            ) : (
              <ImagePlusGlyph size={16} color={t.fg2} />
            )}
            <Text style={[styles.addMediaText, { color: t.fg2 }]} numberOfLines={1}>
              {uploading
                ? 'Uploading...'
                : hasMedia
                ? `${mediaKind === 'video' ? 'Video' : 'Photo'} added · change`
                : 'Add photo or video'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setCameraOpen(true)}
            disabled={uploading}
            style={[styles.cameraBtn, { borderColor: t.border, backgroundColor: t.surface }]}
            activeOpacity={0.7}
            accessibilityLabel="Open camera"
          >
            <CameraGlyph size={16} color={t.fg2} />
            <Text style={[styles.addMediaText, { color: t.fg2 }]}>Camera</Text>
          </TouchableOpacity>
        </View>

        {/* Creative overlays: Text / Sticker add buttons (only with media). */}
        {hasMedia ? (
          <OverlayToolbar
            overlays={overlays}
            setOverlays={setOverlays}
            editingId={editingOverlayId}
            setEditingId={setEditingOverlayId}
          />
        ) : null}

        {/* Audience: "Who can see this" label + 2x2 grid of cards. */}
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: t.grapeDeep }]}>WHO CAN SEE THIS</Text>
          <View style={styles.audienceGrid}>
            {AUDIENCE_OPTIONS.map((opt) => {
              const active = audience === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => setAudience(opt.value)}
                  activeOpacity={0.7}
                  style={[
                    styles.audienceCard,
                    active
                      ? { backgroundColor: t.sunSoft, borderColor: t.sun }
                      : { backgroundColor: t.surface, borderColor: t.border },
                  ]}
                >
                  <Text style={[styles.audienceLabel, { color: active ? t.ink : t.fg2 }]}>
                    {opt.label}
                  </Text>
                  <Text style={[styles.audienceHint, { color: t.fg3 }]} numberOfLines={1}>
                    {opt.hint}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {/* Custom list (item 10a): open the connection picker. The chip shows
                the selected count and activates once a custom list is chosen. */}
            {(() => {
              const active = audience === 'custom_list';
              return (
                <TouchableOpacity
                  onPress={() => setAudiencePickerOpen(true)}
                  activeOpacity={0.7}
                  style={[
                    styles.audienceCard,
                    active
                      ? { backgroundColor: t.sunSoft, borderColor: t.sun }
                      : { backgroundColor: t.surface, borderColor: t.border },
                  ]}
                >
                  <Text style={[styles.audienceLabel, { color: active ? t.ink : t.fg2 }]}>
                    {active && customAudience.length > 0 ? `Custom · ${customAudience.length}` : 'Custom...'}
                  </Text>
                  <Text style={[styles.audienceHint, { color: t.fg3 }]} numberOfLines={1}>
                    pick specific people
                  </Text>
                </TouchableOpacity>
              );
            })()}
          </View>
        </View>

        {error ? (
          <View style={[styles.errorBox, { backgroundColor: t.coralSoft, borderColor: t.coral }]}>
            <Text style={[styles.errorText, { color: t.grapeDeep }]}>{error}</Text>
          </View>
        ) : null}

      </ScrollView>

      {/* Top-center upload/post progress card (web .fl-posting parity). */}
      {progress ? <PostingToast pct={progress.pct} label={progress.label} /> : null}

      {/* In-app camera (item 17): capture routes through the shared upload path. */}
      <CameraCapture
        visible={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCaptured={onCameraCaptured}
        allowVideo
      />

      {/* Custom audience picker (item 10a). Confirm sets custom_list + the ids. */}
      <AudiencePicker
        visible={audiencePickerOpen}
        initialSelected={customAudience}
        onClose={() => setAudiencePickerOpen(false)}
        onConfirm={(ids) => {
          setCustomAudience(ids);
          setAudience('custom_list');
          setAudiencePickerOpen(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing[4], paddingVertical: spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cancelText: { fontSize: 15, fontFamily: fonts.bodyMedium },
  title: { fontSize: 17, fontFamily: fonts.displaySemiBold },
  shareBtn: {
    paddingHorizontal: 18, paddingVertical: 8, borderRadius: radii.pill,
    shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.34, shadowRadius: 8, elevation: 4,
  },
  shareText: { fontSize: 14, fontFamily: fonts.bodyBold },
  scroll: { flex: 1 },
  scrollContent: { padding: spacing[4], gap: spacing[4] },

  // 9:16 preview, web uses rounded-bubble (24) and ~55vh max height.
  previewWrap: {
    borderRadius: radii.bubble, overflow: 'hidden',
    aspectRatio: 9 / 16, maxHeight: '54%',
    alignItems: 'center', justifyContent: 'center',
    alignSelf: 'center', width: '100%',
  },
  bodyInput: {
    color: '#FFF7F5', fontSize: 18, fontFamily: fonts.bodyMedium, width: '82%',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
    ...Platform.select({ android: { textAlignVertical: 'center' } }),
  },
  // Quick Caption pill, bottom-right over the story preview.
  storyQc: { position: 'absolute', right: 10, bottom: 10, zIndex: 11 },

  // Media source row: library pick (flexes to fill) + camera (auto width).
  mediaRow: { flexDirection: 'row', gap: 8 },
  addMediaBtn: {
    flex: 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: radii.bubble, borderWidth: 1,
    paddingVertical: 12, paddingHorizontal: 12,
  },
  cameraBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: radii.bubble, borderWidth: 1,
    paddingVertical: 12, paddingHorizontal: 16,
  },
  addMediaText: { fontSize: 13, fontFamily: fonts.bodyMedium },

  // Sections + audience grid (2x2).
  section: { gap: spacing[2] },
  sectionLabel: {
    fontSize: 11, fontFamily: fonts.bodyBold, letterSpacing: 0.6, marginLeft: 2,
  },
  audienceGrid: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 8,
  },
  audienceCard: {
    width: '48%', flexGrow: 1,
    borderRadius: radii.bubble, borderWidth: 1,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  audienceLabel: { fontSize: 13, fontFamily: fonts.bodySemiBold },
  audienceHint: { fontSize: 10, fontFamily: fonts.body, marginTop: 2 },

  // Error + posting
  errorBox: { borderRadius: radii.sm, borderWidth: 1, padding: spacing[3] },
  errorText: { fontSize: 13, fontFamily: fonts.bodySemiBold },
  postingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  postingText: { fontSize: 14, fontFamily: fonts.bodyMedium },
});
