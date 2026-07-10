/**
 * Moment composer.
 *
 * Visual: re-aligned to MATCH the web composer sheet (the `mc-*` block in
 * apps/narratalk-web/src/components/MomentsBoard.tsx + .mb-root .mc-* in
 * apps/narratalk-web/src/moments.css). The route is presented as an iOS modal
 * card (presentation: 'modal' in app/_layout.tsx), so the screen IS the sheet:
 *
 *   - grab handle (mc-grab)
 *   - head row: avatar + "Share a moment" (Fredoka 20) + circular X (mc-head)
 *   - Moment / Short segmented mode (mc-mode)
 *   - media thumbnails + dashed "Add" tile (mc-thumbs / mc-thumb / mc-add)
 *   - caption field (mc-cap)
 *   - "Who can see this" audience chips (mc-aud-label / mc-aud .chip)
 *   - chunky grape "Post" button with a hard 0 4px 0 grape-deep shadow (mc-post)
 *
 * Token map (web var -> RN useTheme key): --ink->ink, --surface->surface,
 * --surface-sunken->surfaceSunken, --fg-1->fg1, --fg-2->fg2, --fg-3->fg3,
 * --border->border, --border-strong->borderStrong, --grape->grape,
 * --grape-deep->grapeDeep, --grape-soft->grapeSoft, --coral->coral,
 * --coral-soft->coralSoft. Web --bubblegum resolves to --grape, --acc-deep to
 * --grape-deep (see moments.css lines 16-18). Fonts: Fredoka via fonts.display*,
 * Manrope via fonts.*.
 *
 * Behavior is unchanged from the prior screen, plus the Moment/Short choice the
 * web composer already exposes:
 *   - Moment: pick one or more photos (expo-image-picker, array form)
 *   - Short:  pick a single video (mirrors web "a single vertical video")
 *   - Upload via api.uploadFile (same as stories)
 *   - Write a caption
 *   - Choose an audience (everyone / close_friends / family / work_contacts)
 *   - POST /v1/moments with { type, media, caption, audienceKind }
 *   - On success: pop back to the feed (which pull-to-refreshes)
 *
 * No NEW native module is added: expo-image-picker and expo-camera are already in
 * package.json (expo-camera is a configured plugin in app.json), so the in-app
 * camera (item 17) ships over the air.
 * Co-author tagging (the web "With" picker) is not wired on mobile and is left
 * out here to keep this a visual re-align, not a behavior change.
 *
 * Item 17 (in-app camera): a "Camera" tile next to the library "Add" tile opens
 * CameraCapture. In Moment mode it captures a photo; in Short mode it records a
 * video. The captured file runs the SAME uploadFile path as a library pick.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Image,
  Alert,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polygon } from 'react-native-svg';

import { useApiToken } from '../../src/lib/auth';
import { api, mediaUrl, type StoryAudienceKind, type MomentMedia, type MomentType } from '../../src/lib/api';
import { useTheme, fonts, radii, shadows } from '../../src/theme';
import { PostingToast, QuickCaptionPill } from '../../src/components/ComposeKit';
import CameraCapture, { type CapturedMedia } from '../components/CameraCapture';
import { t } from '../../src/lib/i18n';
import {
  peekMomentDraft,
  loadMomentDraft,
  saveMomentDraft,
  clearMomentDraft,
} from '../../src/lib/momentDraft';

const MAX_MEDIA = 10;
// Photos use the 99 MB-capped proxy (/v1/uploads/direct), so guard them at that ceiling and fail
// fast instead of after a long upload that 413s server-side. Shorts get the 2 GB stays-free ceiling
// (principle 6): a video over the proxy cap streams presign-direct to storage (api.uploadLargeFile),
// which is why the Short guard is higher. Both mirror the server caps in
// apps/narratalk-api/src/routes/uploads.ts (MAX_CHAT_UPLOAD_BYTES / MAX_MOMENT_UPLOAD_BYTES).
const MAX_UPLOAD_BYTES = 99 * 1024 * 1024;
const MAX_SHORT_BYTES = 2 * 1024 * 1024 * 1024;
// Near-white text on the ink-filled active audience chip (web --on-ink).
const ON_INK = '#FFF7F5';

// Avatar fallback palette (mirrors app/moments.tsx AV_COLORS, kept local).
const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

// ---------------------------------------------------------------------------
// Audience options (mirrors web AUDIENCES; chips show only the label, like web)
// ---------------------------------------------------------------------------

type AudienceOption = { value: StoryAudienceKind; label: string };

const AUDIENCE_OPTIONS: AudienceOption[] = [
  { value: 'everyone',      label: 'Everyone' },
  { value: 'close_friends', label: 'Close friends' },
  { value: 'family',        label: 'Family' },
  { value: 'work_contacts', label: 'Work' },
];

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

type Picked = { uri: string; url: string; isVideo: boolean };

export default function MomentComposeScreen() {
  const router = useRouter();
  const getToken = useApiToken();
  const insets = useSafeAreaInsets();
  const th = useTheme();

  // Synchronous restore: if a draft is already in the module variable (composer
  // closed + reopened while the app stayed alive), seed initial state from it so
  // there is zero flicker. A cold start (module empty) is handled by the
  // hydrate effect below, which reads AsyncStorage.
  const initial = peekMomentDraft();

  const [mode, setMode] = useState<MomentType>(initial?.mode ?? 'moment');
  const [caption, setCaption] = useState(initial?.caption ?? '');
  const [picked, setPicked] = useState<Picked[]>(initial?.media ?? []);
  const [uploading, setUploading] = useState(false);
  const [audience, setAudience] = useState<StoryAudienceKind>('everyone');

  // Prefill from the user's default story audience (settings slice 2). Functional set:
  // if the user already picked before the fetch lands, their pick wins.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        const p = await api.getPreferences(tok);
        const def = p.storyDefaultAudience;
        if (alive && def && def !== 'everyone') {
          setAudience((cur) => (cur === 'everyone' ? def : cur));
        }
      } catch {
        /* default stays everyone */
      }
    })();
    return () => {
      alive = false;
    };
  }, [getToken]);

  const [posting, setPosting] = useState(false);
  const [captionFocused, setCaptionFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Top-center progress card (real upload bytes, then a brief "Posting…").
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [captioning, setCaptioning] = useState(false);
  // In-app camera sheet (item 17). Capture routes through the same upload path.
  const [cameraOpen, setCameraOpen] = useState(false);
  // JPEG base64 per uploaded photo url, kept (off the persisted draft) for Quick Caption.
  // Capped at 6 entries to bound memory; videos are never stored here.
  const capBase64 = useRef<Record<string, string>>({});

  // True once the draft has been hydrated (sync or async). The save effect is
  // gated on this so it never writes blank state over a real persisted draft
  // before the cold-start AsyncStorage read has landed.
  const [hydrated, setHydrated] = useState(initial != null);

  // Cold-start hydration: only needed when the module value was empty. Reads the
  // persisted draft and restores caption / media / mode. A stale local uri in a
  // restored item fails gracefully at the Image layer (it does not crash).
  useEffect(() => {
    if (hydrated) return;
    let alive = true;
    void (async () => {
      const draft = await loadMomentDraft();
      if (!alive) return;
      if (draft) {
        setCaption(draft.caption);
        setPicked(draft.media);
        if (draft.mode) setMode(draft.mode);
      }
      setHydrated(true);
    })();
    return () => {
      alive = false;
    };
  }, [hydrated]);

  // Persist on every caption / media / mode change. Skipped until hydrated.
  // saveMomentDraft clears storage when the draft is effectively empty, so
  // deleting the last char / removing the last item tidies up on its own.
  useEffect(() => {
    if (!hydrated) return;
    saveMomentDraft({ caption, media: picked, mode });
  }, [hydrated, caption, picked, mode]);

  // The composer head avatar shows the current user (matches web <Av profile={me} />).
  const [me, setMe] = useState<{ displayName?: string; avatarUrl?: string; id?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const tok = await getToken();
        const p = await api.getMyProfile(tok);
        if (alive && p) setMe({ displayName: p.displayName, avatarUrl: p.avatarUrl, id: p.identityId });
      } catch {
        /* avatar is cosmetic; ignore */
      }
    })();
    return () => {
      alive = false;
    };
  }, [getToken]);

  // Switching to Short keeps at most a single video; switching to Moment keeps photos.
  const pickMode = (next: MomentType) => {
    if (next === mode) return;
    setError(null);
    if (next === 'short') {
      setPicked((prev) => {
        const vids = prev.filter((p) => p.isVideo).slice(0, 1);
        return vids;
      });
    } else {
      setPicked((prev) => prev.filter((p) => !p.isVideo));
    }
    setMode(next);
  };

  const pickMedia = async () => {
    // No permission request: iOS launchImageLibraryAsync uses PHPicker (needs no permission and no
    // NSPhotoLibraryUsageDescription). Requesting library permission here crashed the app
    // (TCC/SIGABRT) on builds missing that Info.plist key.
    const isShort = mode === 'short';
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: isShort ? ['videos'] : ['images'],
      allowsMultipleSelection: !isShort,
      quality: 0.85,
      selectionLimit: isShort ? 1 : MAX_MEDIA,
      // Only the photo branch requests base64 (for Quick Caption); the Short branch is a
      // video and would needlessly load a huge clip into memory.
      base64: !isShort,
    });
    if (result.canceled || !result.assets.length) return;

    const cap = isShort ? MAX_SHORT_BYTES : MAX_UPLOAD_BYTES;
    const oversized = result.assets.find((a) => (a.fileSize ?? 0) > cap);
    if (oversized) {
      setError(isShort ? t('A Short must be under 2 GB.') : t('Each file must be under 99 MB.'));
      return;
    }

    setError(null);
    setUploading(true);
    const total = result.assets.length;
    setProgress({ pct: 0.04, label: t('Uploading…') });
    try {
      const tok = await getToken();
      const added: Picked[] = [];
      for (let i = 0; i < result.assets.length; i++) {
        const asset = result.assets[i];
        const isVideo = asset.type === 'video';
        // Preserve the real container extension (iOS hands back .mov/QuickTime with a null
        // fileName); forcing .mp4 mislabels the bytes and the server cannot normalize them to
        // a playable content-type. Synthesize an extension only when the uri carries none.
        const uriExt = asset.uri.split('?')[0].split('.').pop()?.toLowerCase();
        const ext = uriExt && uriExt.length <= 4 ? uriExt : isVideo ? 'mov' : 'jpg';
        const filename = asset.fileName ?? `moment-${Date.now()}.${ext}`;
        const contentType = asset.mimeType ?? (isVideo ? 'video/quicktime' : 'image/jpeg');
        // Aggregate the per-file byte fraction into one overall bar across all picks.
        const onFrac = (f: number) => {
          const overall = (i + f) / total;
          setProgress({ pct: overall, label: overall >= 0.999 ? t('Almost there…') : t('Uploading…') });
        };
        // Over the 99 MB proxy cap, stream the file presign-direct to storage (Shorts up to 2 GB);
        // otherwise use the proven proxy. Photos never exceed the cap, so only big videos take this.
        const size = asset.fileSize ?? 0;
        const ref =
          size > MAX_UPLOAD_BYTES
            ? await api.uploadLargeFile(tok, asset.uri, filename, contentType, size, isShort ? 'short' : 'moment', onFrac)
            : await api.uploadFile(tok, asset.uri, filename, contentType, undefined, onFrac);
        // Keep the JPEG base64 for Quick Caption (photos only, capped at 6 to bound memory).
        if (!isVideo && asset.base64 && Object.keys(capBase64.current).length < 6) {
          capBase64.current[ref.fileUrl] = asset.base64;
        }
        added.push({ uri: asset.uri, url: ref.fileUrl, isVideo });
      }
      // Short is a single video: replace; Moment appends, capped at MAX_MEDIA.
      setPicked((prev) => (isShort ? added.slice(0, 1) : [...prev, ...added].slice(0, MAX_MEDIA)));
    } catch {
      setError(t('Could not upload that. Try again.'));
    } finally {
      setUploading(false);
      setProgress(null);
    }
  };

  // In-app camera capture (item 17): upload one captured file and add it to the
  // picked list, honoring the same Moment-appends / Short-replaces rules as the
  // library pick. In Moment mode the camera captures a photo; in Short mode a video.
  const onCameraCaptured = async (media: CapturedMedia) => {
    const isShort = mode === 'short';
    const isVideo = media.isVideo;
    // A Short is a single video: if the user tapped (photo) in Short mode, guide them.
    if (isShort && !isVideo) {
      setError(t('Hold the shutter to record a video for a Short.'));
      return;
    }
    setError(null);
    setUploading(true);
    setProgress({ pct: 0.04, label: t('Uploading…') });
    try {
      const tok = await getToken();
      const uriExt = media.uri.split('?')[0].split('.').pop()?.toLowerCase();
      const ext = uriExt && uriExt.length <= 4 ? uriExt : isVideo ? 'mov' : 'jpg';
      const filename = `moment-${Date.now()}.${ext}`;
      const contentType = isVideo ? 'video/quicktime' : 'image/jpeg';
      const ref = await api.uploadFile(tok, media.uri, filename, contentType, undefined, (f) => {
        setProgress({ pct: f, label: f >= 0.999 ? t('Almost there…') : t('Uploading…') });
      });
      if (!isVideo && media.base64 && Object.keys(capBase64.current).length < 6) {
        capBase64.current[ref.fileUrl] = media.base64;
      }
      const next: Picked = { uri: media.uri, url: ref.fileUrl, isVideo };
      setPicked((prev) => (isShort ? [next] : [...prev, next].slice(0, MAX_MEDIA)));
    } catch {
      setError(t('Could not upload that. Try again.'));
    } finally {
      setUploading(false);
      setProgress(null);
    }
  };

  const removeAt = (idx: number) => {
    setPicked((prev) => {
      const removed = prev[idx];
      if (removed) delete capBase64.current[removed.url];
      return prev.filter((_, i) => i !== idx);
    });
  };

  const post = async () => {
    const trimmed = caption.trim();
    if (!trimmed && picked.length === 0) {
      setError(t('Add a photo or write something.'));
      return;
    }
    setPosting(true);
    setError(null);
    setProgress({ pct: 0.9, label: t('Posting…') });
    try {
      const tok = await getToken();
      const media: MomentMedia[] = picked.map((p) => ({ url: p.url, isVideo: p.isVideo }));
      await api.createMoment(tok, {
        type: mode,
        media,
        ...(trimmed ? { caption: trimmed } : {}),
        audienceKind: audience,
      });
      // Posted successfully: discard the draft so the next open starts blank.
      clearMomentDraft();
      setProgress(null);
      if (router.canGoBack()) router.back();
      else router.replace('/moments' as never);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not post moment. Try again.'));
      setPosting(false);
      setProgress(null);
    }
  };

  // Quick Caption: ask NarraLanguage to write a caption in the poster's voice from the
  // picked photos (up to 6). Seamless (no confirm step): the result drops into the box.
  const runQuickCaption = async () => {
    if (captioning) return;
    const imgs = picked
      .filter((p) => !p.isVideo && capBase64.current[p.url])
      .slice(0, 6)
      .map((p) => ({ base64: capBase64.current[p.url], mediaType: 'image/jpeg' }));
    if (imgs.length === 0) return;
    setCaptioning(true);
    try {
      const tok = await getToken();
      const res = await api.quickCaption(tok, {
        images: imgs,
        ...(caption.trim() ? { existing: caption.trim() } : {}),
      });
      if (res.caption) setCaption(res.caption);
    } catch {
      /* leave the caption as-is; the user can type their own */
    } finally {
      setCaptioning(false);
    }
  };

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/moments' as never);
  };

  const canPost = !posting && !uploading && (caption.trim().length > 0 || picked.length > 0);
  const canAdd = picked.length < (mode === 'short' ? 1 : MAX_MEDIA);

  const avColor = AV_COLORS[hashIndex(me?.id ?? 'me', AV_COLORS.length)] ?? '#C9A0DE';
  const avInitial = ((me?.displayName || '?')[0] ?? '?').toUpperCase();

  return (
    <KeyboardAvoidingView
      style={[styles.sheet, { backgroundColor: th.surface, paddingBottom: insets.bottom + 16 }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* grab handle (mc-grab) */}
      <View style={[styles.grab, { backgroundColor: th.borderStrong }]} />

      {/* head: avatar + title + circular close (mc-head) */}
      <View style={styles.head}>
        <View style={styles.headLeft}>
          {me?.avatarUrl ? (
            <Image source={{ uri: mediaUrl(me.avatarUrl) }} style={styles.headAv} />
          ) : (
            <View style={[styles.headAv, { backgroundColor: avColor }]}>
              <Text style={styles.headAvTxt}>{avInitial}</Text>
            </View>
          )}
          <Text style={[styles.title, { color: th.ink, fontFamily: fonts.displaySemiBold }]} numberOfLines={1}>
            {t('Share a moment')}
          </Text>
        </View>
        <TouchableOpacity
          onPress={close}
          style={[styles.closeBtn, { backgroundColor: th.surfaceSunken }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.7}
          accessibilityLabel={t('Close')}
        >
          <XIcon color={th.fg2} size={18} />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* mode segmented (mc-mode) */}
        <View style={[styles.mode, { backgroundColor: th.surfaceSunken }]}>
          {(['moment', 'short'] as const).map((m) => {
            const on = mode === m;
            return (
              <TouchableOpacity
                key={m}
                onPress={() => pickMode(m)}
                activeOpacity={0.8}
                style={[styles.seg, on && [styles.segOn, { backgroundColor: th.surface }, shadows.sm]]}
              >
                {m === 'moment' ? (
                  <LayersIcon color={on ? th.ink : th.fg2} size={15} />
                ) : (
                  <PlayIcon color={on ? th.ink : th.fg2} size={14} />
                )}
                <Text style={[styles.segTxt, { color: on ? th.ink : th.fg2 }]}>
                  {m === 'moment' ? t('Moment') : t('Short')}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* media thumbs + add tile (mc-thumbs / mc-thumb / mc-add) */}
        <View style={styles.thumbs}>
          {picked.map((p, i) => (
            <View key={i} style={[styles.thumb, { backgroundColor: th.surfaceSunken }]}>
              <Image source={{ uri: mediaUrl(p.uri) }} style={styles.thumbImg} resizeMode="cover" />
              {p.isVideo && (
                <View style={styles.thumbPlay}>
                  <PlayIcon color={th.ink} size={14} />
                </View>
              )}
              <TouchableOpacity
                onPress={() => removeAt(i)}
                style={styles.thumbRm}
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                activeOpacity={0.8}
                accessibilityLabel={t('Remove')}
              >
                <XIcon color="#fff" size={12} strokeWidth={2.6} />
              </TouchableOpacity>
            </View>
          ))}
          {canAdd && (
            <TouchableOpacity
              onPress={() => void pickMedia()}
              disabled={uploading}
              style={[styles.add, { borderColor: th.borderStrong, backgroundColor: th.surfaceSunken }]}
              activeOpacity={0.7}
            >
              {uploading ? (
                <ActivityIndicator color={th.grape} size="small" />
              ) : (
                <>
                  <PlusIcon color={th.grape} size={18} />
                  <Text style={[styles.addTxt, { color: th.grape }]}>{t('Add')}</Text>
                </>
              )}
            </TouchableOpacity>
          )}
          {/* Camera tile (item 17): capture a photo (Moment) or video (Short). */}
          {canAdd && (
            <TouchableOpacity
              onPress={() => setCameraOpen(true)}
              disabled={uploading}
              style={[styles.add, { borderColor: th.borderStrong, backgroundColor: th.surfaceSunken }]}
              activeOpacity={0.7}
              accessibilityLabel={t('Open camera')}
            >
              <CameraIcon color={th.grape} size={18} />
              <Text style={[styles.addTxt, { color: th.grape }]}>{t('Camera')}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* error (mc-warn) */}
        {error && (
          <View style={[styles.warn, { backgroundColor: th.coralSoft }]}>
            <Text style={[styles.warnTxt, { color: th.coral }]}>{error}</Text>
          </View>
        )}

        {/* short hint (mc-hint) */}
        {mode === 'short' && (
          <Text style={[styles.hint, { color: th.grape }]}>
            {t('Shorts are a single vertical video, up to 2 GB.')}
          </Text>
        )}

        {/* caption (mc-cap) with the Quick Caption pill overlaid bottom-right (mc-cap-wrap) */}
        <View style={styles.capWrap}>
          <TextInput
            style={[
              styles.cap,
              {
                color: th.fg1,
                backgroundColor: th.surface,
                borderColor: captionFocused ? th.grape : th.border,
                marginBottom: 0,
                // Reserve room so the typed caption never slides under the pill (web mc-cap
                // uses padding-bottom 44 for the same reason).
                paddingBottom: picked.some((p) => !p.isVideo) ? 42 : 12,
              },
            ]}
            placeholder={t('Say something about this moment…')}
            placeholderTextColor={th.fg3}
            value={caption}
            onChangeText={setCaption}
            onFocus={() => setCaptionFocused(true)}
            onBlur={() => setCaptionFocused(false)}
            multiline
            maxLength={2000}
          />
          {picked.some((p) => !p.isVideo) ? (
            <QuickCaptionPill
              busy={captioning}
              onPress={() => void runQuickCaption()}
              style={styles.momentQc}
            />
          ) : null}
        </View>

        {/* audience (mc-aud-label / mc-aud) */}
        <Text style={[styles.audLabel, { color: th.fg3 }]}>{t('Who can see this')}</Text>
        <View style={styles.aud}>
          {AUDIENCE_OPTIONS.map((opt) => {
            const on = audience === opt.value;
            return (
              <TouchableOpacity
                key={opt.value}
                onPress={() => setAudience(opt.value)}
                activeOpacity={0.8}
                style={[
                  styles.chip,
                  {
                    borderColor: on ? th.ink : th.border,
                    backgroundColor: on ? th.ink : th.surface,
                  },
                ]}
              >
                <Text style={[styles.chipTxt, { color: on ? ON_INK : th.fg2 }]}>{t(opt.label)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      {/* chunky grape Post button (mc-post) */}
      <TouchableOpacity
        onPress={() => void post()}
        disabled={!canPost}
        activeOpacity={0.9}
        style={[
          styles.post,
          canPost
            ? { backgroundColor: th.grape, shadowColor: th.grapeDeep, ...postShadow }
            : { backgroundColor: th.grape, opacity: 0.5 },
        ]}
      >
        {posting ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.postTxt}>{mode === 'short' ? t('Post Short') : t('Post moment')}</Text>
        )}
      </TouchableOpacity>

      {/* Top-center upload/post progress card (web .fl-posting parity). */}
      {progress ? <PostingToast pct={progress.pct} label={progress.label} /> : null}

      {/* In-app camera (item 17). Short mode records a video; Moment takes a photo. */}
      <CameraCapture
        visible={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCaptured={(media) => void onCameraCaptured(media)}
        allowVideo={mode === 'short'}
      />
    </KeyboardAvoidingView>
  );
}

// Chunky hard lift for the primary button: web `box-shadow: 0 4px 0 grape-deep`
// (no blur, full opacity). RN: zero radius, full opacity offset shadow.
const postShadow = Platform.select({
  ios: { shadowOffset: { width: 0, height: 4 }, shadowOpacity: 1, shadowRadius: 0 },
  android: { elevation: 5 },
}) as object;

// ---------------------------------------------------------------------------
// Icons (local react-native-svg; icons.tsx is owned by parallel work)
// ---------------------------------------------------------------------------

function XIcon({ color, size, strokeWidth = 2.4 }: { color: string; size: number; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}

function PlusIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

// Lucide "layers" (Moment).
function LayersIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 2 2 7l10 5 10-5-10-5Z" />
      <Path d="m2 17 10 5 10-5" />
      <Path d="m2 12 10 5 10-5" />
    </Svg>
  );
}

// Filled play triangle (Short / video badge).
function PlayIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Polygon points="6,4 20,12 6,20" fill={color} />
    </Svg>
  );
}

// Lucide "camera" (in-app capture tile).
function CameraIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M14.5 4h-5L8 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-4l-1.5-2Z" />
      <Path d="M12 16.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  // mc-sheet: padding 8px 18px (bottom from safe area, added inline).
  sheet: { flex: 1, paddingTop: 8, paddingHorizontal: 18 },

  // mc-grab: 40x5 pill, centered, margin 4 auto 12.
  grab: { width: 40, height: 5, borderRadius: 999, alignSelf: 'center', marginTop: 4, marginBottom: 12 },

  // mc-head
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
  headAv: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  headAvTxt: { color: '#fff', fontFamily: fonts.displaySemiBold, fontSize: 15 },
  title: { fontSize: 20, flexShrink: 1 },
  closeBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },

  body: { flexGrow: 0 },
  bodyContent: { paddingBottom: 4 },

  // mc-mode: pill segmented, 4px padding, 6px gap.
  mode: { flexDirection: 'row', gap: 6, padding: 4, borderRadius: 999, marginBottom: 14 },
  seg: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 9, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'transparent',
  },
  segOn: {},
  segTxt: { fontFamily: fonts.bodyExtraBold, fontSize: 13.5 },

  // mc-thumbs / mc-thumb (76x76, r-md) / mc-add
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  thumb: { position: 'relative', width: 76, height: 76, borderRadius: radii.md, overflow: 'hidden' },
  thumbImg: { width: '100%', height: '100%' },
  thumbPlay: {
    position: 'absolute', left: '50%', top: '50%', marginLeft: -13, marginTop: -13,
    width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center', justifyContent: 'center', paddingLeft: 1,
  },
  thumbRm: {
    position: 'absolute', top: 3, right: 3, width: 20, height: 20, borderRadius: 10,
    backgroundColor: 'rgba(40,30,50,0.6)', alignItems: 'center', justifyContent: 'center',
  },
  add: {
    width: 76, height: 76, borderRadius: radii.md, borderWidth: 1.5, borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  addTxt: { fontFamily: fonts.bodyBold, fontSize: 11 },

  // mc-warn
  warn: { marginBottom: 12, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12 },
  warnTxt: { fontFamily: fonts.bodyBold, fontSize: 12.5 },

  // mc-hint
  hint: { marginBottom: 12, fontFamily: fonts.bodyBold, fontSize: 12.5 },

  // mc-cap-wrap: relative box so the Quick Caption pill can sit bottom-right.
  capWrap: { position: 'relative', marginBottom: 14 },
  // mc-quickcap position inside the caption box.
  momentQc: { position: 'absolute', right: 8, bottom: 9 },

  // mc-cap: min 84, 1.5 border, r-md, pad 12/14.
  cap: {
    minHeight: 84, borderWidth: 1.5, borderRadius: radii.md,
    paddingHorizontal: 14, paddingVertical: 12, marginBottom: 14,
    fontFamily: fonts.body, fontSize: 14, lineHeight: 20, textAlignVertical: 'top',
  },

  // mc-aud-label / mc-aud .chip
  audLabel: { fontFamily: fonts.bodyExtraBold, fontSize: 12, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 7 },
  aud: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 16 },
  chip: { paddingVertical: 7, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1.5 },
  chipTxt: { fontFamily: fonts.bodyBold, fontSize: 12.5 },

  // mc-post: full width, pad 14, r-lg, grape, white 800/15.
  post: { marginTop: 12, paddingVertical: 14, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center' },
  postTxt: { color: '#fff', fontFamily: fonts.bodyExtraBold, fontSize: 15 },
});
