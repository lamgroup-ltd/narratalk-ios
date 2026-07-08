/**
 * MomentCommentsSheet -- a slide-up bottom sheet of a moment's comments that floats OVER the
 * playing video, so the clip keeps playing behind it (Item 15). It is a transparent-backdrop
 * Modal: the sheet itself sits at ~74% height, the rest of the screen stays see-through so the
 * short is still visible (and audible) above it.
 *
 * It reuses the exact comment patterns from app/moment/[id].tsx:
 *   - flat list from listMomentComments, client-nested by parentCommentId (nestComments),
 *   - per-comment auto-translation with a "show original" toggle (TranslatedText / translateInbound),
 *   - reply threading (one level, mirrors the detail screen),
 *   - add-a-comment via addMomentComment (the round grape send button).
 *
 * Dismissable by swipe-down on the grabber (reanimated drag, mirrors NaraSheet) or the close button.
 * Keyboard-aware for the input. The sheet owns its own comment fetch + list so it can be dropped into
 * any player surface; the host passes a post id and an onPosted callback so the host can keep its own
 * commentCount badge in sync.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  PanResponder,
  KeyboardAvoidingView,
  Platform,
  Image,
  Alert,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import {
  api,
  mediaUrl,
  type MomentCommentDto,
  type ChatProfileDto,
} from '../lib/api';
import { useTheme, fonts, radii, type Theme } from '../theme';
import { t } from '../lib/i18n';
import { translateInbound, languageLabel } from '../lib/translation';

// ---------------------------------------------------------------------------
// Local helpers (kept in-module so the sheet has no cross-file coupling)
// ---------------------------------------------------------------------------

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 604800)}w`;
}

function firstName(name: string): string {
  return (name || '').trim().split(/\s+/)[0] || name || 'Someone';
}

const AV_COLORS = ['#C9A0DE', '#AFD8C4', '#2E7D46', '#EFA9B8', '#5B8DEF', '#FFB12E', '#6A4DE0', '#FF6B5E'];
function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % mod;
}

function Av({ profile, id, size = 28 }: { profile?: ChatProfileDto; id: string; size?: number }) {
  const color = AV_COLORS[hashIndex(id, AV_COLORS.length)] ?? '#C9A0DE';
  if (profile?.avatarUrl) {
    return <Image source={{ uri: mediaUrl(profile.avatarUrl) }} style={{ width: size, height: size, borderRadius: size / 2 }} />;
  }
  const initial = ((profile?.displayName || '?')[0] ?? '?').toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontFamily: fonts.bodyBold, fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

function FlitNode({ size = 12, color }: { size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M11 12C7.5 6.5 1.5 7.5 2.4 12c.6 4.6 6.6 3.8 8.6 0Z" fill={color} />
      <Path d="M13 12c3.5-5.5 9.5-4.5 8.6 0-.6 4.6-6.6 3.8-8.6 0Z" fill={color} />
    </Svg>
  );
}

function SendIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
    </Svg>
  );
}

function CloseIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}

// Nested comments: mirrors web nestComments() and the moment-detail screen.
interface CommentNode extends MomentCommentDto {
  replies: MomentCommentDto[];
}
function nestComments(flat: MomentCommentDto[]): CommentNode[] {
  const roots: CommentNode[] = [];
  const byId = new Map<string, CommentNode>();
  for (const c of flat) byId.set(c.id, { ...c, replies: [] });
  for (const c of flat) {
    const node = byId.get(c.id)!;
    if (c.parentCommentId && byId.has(c.parentCommentId)) {
      byId.get(c.parentCommentId)!.replies.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

// ---------------------------------------------------------------------------
// TranslatedText: auto-translate + "show original" tap (mirrors moment/[id])
// ---------------------------------------------------------------------------

function TranslatedText({
  text,
  senderId,
  bearer,
  targetLang,
  autoTranslate,
  style,
  th,
}: {
  text: string;
  senderId: string;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  style?: object;
  th: Theme;
}) {
  const [translated, setTranslated] = useState<string | null>(null);
  const [sourceLang, setSourceLang] = useState<string | undefined>(undefined);
  const [showOrig, setShowOrig] = useState(false);

  useEffect(() => {
    setTranslated(null);
    setSourceLang(undefined);
    setShowOrig(false);
    if (!autoTranslate || !text.trim() || !targetLang || !bearer) return;
    let cancelled = false;
    void (async () => {
      const r = await translateInbound(bearer, text, targetLang, senderId);
      if (cancelled || !r || r.sameLanguage) return;
      setTranslated(r.translatedText);
      setSourceLang(r.sourceLanguage);
    })();
    return () => { cancelled = true; };
  }, [bearer, text, senderId, targetLang, autoTranslate]);

  const shown = translated && !showOrig ? translated : text;
  return (
    <View>
      <Text style={style}>{shown}</Text>
      {translated && (
        <TouchableOpacity onPress={() => setShowOrig((v) => !v)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
          <View style={[styles.tag, { backgroundColor: th.mintSoft }]}>
            <FlitNode size={11} color={th.mint} />
            <Text style={[styles.tagText, { color: th.mint }]}>
              {showOrig ? t('Show translation') : `${t('Translated')} · ${languageLabel(sourceLang ?? '')}`}
            </Text>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// CommentRow -- speech bubble (mirrors moment/[id] CommentRow)
// ---------------------------------------------------------------------------

function CommentRow({
  comment,
  profile,
  bearer,
  targetLang,
  autoTranslate,
  onReply,
  isReply = false,
  th,
}: {
  comment: MomentCommentDto;
  profile?: ChatProfileDto;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  onReply: (c: MomentCommentDto) => void;
  isReply?: boolean;
  th: Theme;
}) {
  return (
    <View style={[styles.commentRow, isReply && styles.commentRowReply]}>
      <Av profile={profile} id={comment.authorIdentityId} size={isReply ? 24 : 28} />
      <View style={styles.commentBubbleWrap}>
        <View style={[styles.commentBubble, { backgroundColor: th.surfaceSunken }]}>
          <Text style={[styles.commentAuthor, { color: th.ink }]}>
            {firstName(profile?.displayName ?? 'Someone')}
            <Text style={{ color: th.fg3, fontFamily: fonts.body }}>  {ago(comment.createdAt)}</Text>
          </Text>
          <TranslatedText
            text={comment.body}
            senderId={comment.authorIdentityId}
            bearer={bearer}
            targetLang={targetLang}
            autoTranslate={autoTranslate}
            style={[styles.commentBody, { color: th.fg1 }]}
            th={th}
          />
        </View>
        {!isReply && (
          <TouchableOpacity onPress={() => onReply(comment)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
            <Text style={[styles.replyBtn, { color: th.grape }]}>{t('Reply')}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// MomentCommentsSheet
// ---------------------------------------------------------------------------

export interface MomentCommentsSheetProps {
  visible: boolean;
  momentId: string;
  bearer: string;
  targetLang: string;
  autoTranslate: boolean;
  /** The author's id, so we can resolve their profile alongside commenters. */
  authorIdentityId?: string;
  onClose: () => void;
  /** Fired after a comment posts so the host can bump its own commentCount badge. */
  onPosted?: () => void;
}

export function MomentCommentsSheet({
  visible,
  momentId,
  bearer,
  targetLang,
  autoTranslate,
  authorIdentityId,
  onClose,
  onPosted,
}: MomentCommentsSheetProps) {
  const th = useTheme();
  const insets = useSafeAreaInsets();

  const [comments, setComments] = useState<MomentCommentDto[]>([]);
  const [profiles, setProfiles] = useState<Map<string, ChatProfileDto>>(new Map());
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<MomentCommentDto | null>(null);
  const inputRef = useRef<TextInput>(null);

  // Drag-to-dismiss (mirrors NaraSheet).
  const dragY = useSharedValue(0);
  const dismiss = useCallback(() => {
    dragY.value = withTiming(0, { duration: 100 });
    onClose();
  }, [onClose, dragY]);
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 4 && g.dy > 0,
      onPanResponderMove: (_, g) => {
        dragY.value = Math.max(0, g.dy);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > 90) runOnJS(dismiss)();
        else dragY.value = withSpring(0, { damping: 24, stiffness: 320 });
      },
      onPanResponderTerminate: (_, g) => {
        if (g.dy > 90) runOnJS(dismiss)();
        else dragY.value = withSpring(0, { damping: 24, stiffness: 320 });
      },
    }),
  ).current;
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.value }] }));

  const resolveProfiles = useCallback(async (ids: string[]) => {
    const missing = ids.filter((i) => !profiles.has(i));
    if (!missing.length || !bearer) return;
    const rows = await api.resolveChatProfiles(bearer, missing).catch(() => []);
    setProfiles((prev) => {
      const next = new Map(prev);
      for (const p of rows) next.set(p.identityId, p);
      return next;
    });
  }, [profiles, bearer]);

  // (Re)load the comment list each time the sheet opens for a moment. Reset drag offset so a
  // reopened sheet always starts seated.
  useEffect(() => {
    if (!visible || !momentId || !bearer) return;
    dragY.value = 0;
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const cmts = await api.listMomentComments(bearer, momentId);
        if (!alive) return;
        setComments(cmts);
        setLoading(false);
        const ids = Array.from(new Set([
          ...(authorIdentityId ? [authorIdentityId] : []),
          ...cmts.map((c) => c.authorIdentityId),
        ]));
        await resolveProfiles(ids);
      } catch {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
    // resolveProfiles is intentionally omitted: it changes with `profiles` and would re-fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, momentId, bearer, authorIdentityId]);

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const created = await api.addMomentComment(bearer, momentId, body, replyTo?.id);
      setComments((prev) => [...prev, created]);
      await resolveProfiles([created.authorIdentityId]);
      setDraft('');
      setReplyTo(null);
      onPosted?.();
    } catch {
      Alert.alert('Error', 'Could not post comment. Try again.');
    } finally {
      setSending(false);
    }
  }, [draft, sending, bearer, momentId, replyTo, resolveProfiles, onPosted]);

  const nested = nestComments(comments);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {/* Transparent backdrop: tap above the sheet to dismiss. The video stays visible (and playing)
          through it, so this reads as comments floating over the short. */}
      <TouchableWithoutFeedback onPress={onClose} accessible={false}>
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>

      <KeyboardAvoidingView
        style={styles.kav}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        pointerEvents="box-none"
      >
        <Animated.View style={[styles.sheet, { backgroundColor: th.surface }, sheetStyle]}>
          {/* Grabber + header (drag the grabber down to dismiss) */}
          <View style={styles.grabberWrap} {...panResponder.panHandlers}>
            <View style={[styles.grabber, { backgroundColor: th.borderStrong }]} />
          </View>
          <View style={[styles.header, { borderBottomColor: th.border }]}>
            <Text style={[styles.headerTitle, { color: th.ink, fontFamily: th.fontDisplay }]}>
              {comments.length} {comments.length === 1 ? t('comment') : t('comments')}
            </Text>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.headerClose, { backgroundColor: th.surfaceSunken }]}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              activeOpacity={0.7}
              accessibilityLabel={t('Close')}
            >
              <CloseIcon color={th.fg2} size={16} />
            </TouchableOpacity>
          </View>

          {/* Comment list */}
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={th.primary} />
            </View>
          ) : (
            <ScrollView
              style={styles.list}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {comments.length === 0 ? (
                <Text style={[styles.empty, { color: th.fg3 }]}>{t('Be the first to comment.')}</Text>
              ) : (
                nested.map((node) => (
                  <View key={node.id}>
                    <CommentRow
                      comment={node}
                      profile={profiles.get(node.authorIdentityId)}
                      bearer={bearer}
                      targetLang={targetLang}
                      autoTranslate={autoTranslate}
                      onReply={(c) => { setReplyTo(c); inputRef.current?.focus(); }}
                      th={th}
                    />
                    {node.replies.map((r) => (
                      <CommentRow
                        key={r.id}
                        comment={r}
                        profile={profiles.get(r.authorIdentityId)}
                        bearer={bearer}
                        targetLang={targetLang}
                        autoTranslate={autoTranslate}
                        onReply={() => { setReplyTo(node); inputRef.current?.focus(); }}
                        isReply
                        th={th}
                      />
                    ))}
                  </View>
                ))
              )}
            </ScrollView>
          )}

          {/* Composer (round grape send button) */}
          <View style={[styles.inputBar, { borderTopColor: th.border, paddingBottom: insets.bottom + 10 }]}>
            {replyTo && (
              <View style={styles.replyCtx}>
                <Text style={{ color: th.fg3, fontSize: 12, fontFamily: fonts.bodyMedium }}>
                  {t('Replying to')} {firstName(profiles.get(replyTo.authorIdentityId)?.displayName ?? 'Someone')}
                </Text>
                <TouchableOpacity onPress={() => setReplyTo(null)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                  <Text style={{ color: th.grape, fontSize: 12, fontFamily: fonts.bodyBold }}>  {t('Cancel')}</Text>
                </TouchableOpacity>
              </View>
            )}
            <View style={styles.inputRow}>
              <Av profile={undefined} id={bearer || 'me'} size={32} />
              <TextInput
                ref={inputRef}
                style={[styles.input, { backgroundColor: th.surfaceSunken, color: th.ink }]}
                placeholder={t('Add a flutter…')}
                placeholderTextColor={th.fg3}
                value={draft}
                onChangeText={setDraft}
                multiline
                maxLength={1000}
                returnKeyType="send"
                onSubmitEditing={() => void submit()}
              />
              <TouchableOpacity
                onPress={() => void submit()}
                disabled={!draft.trim() || sending}
                style={[styles.sendBtn, { backgroundColor: (!draft.trim() || sending) ? th.surfaceSunken : th.grape }]}
                activeOpacity={0.85}
              >
                {sending ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <SendIcon color={!draft.trim() ? th.fg3 : '#fff'} size={18} />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'transparent' },
  kav: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    height: '72%',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -4 },
    elevation: 20,
  },
  grabberWrap: { paddingTop: 10, paddingBottom: 4, alignItems: 'center' },
  grabber: { width: 40, height: 5, borderRadius: 3 },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, paddingTop: 6, paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontSize: 17 },
  headerClose: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40 },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  empty: { fontSize: 14, fontFamily: fonts.body, paddingVertical: 28, textAlign: 'center' },

  commentRow: { flexDirection: 'row', gap: 9, marginBottom: 14 },
  commentRowReply: { marginLeft: 30, marginTop: -4, marginBottom: 10 },
  commentBubbleWrap: { flex: 1 },
  commentBubble: { borderRadius: 15, borderTopLeftRadius: 5, paddingHorizontal: 12, paddingVertical: 8 },
  commentAuthor: { fontSize: 12, fontFamily: fonts.bodyExtraBold, marginBottom: 2 },
  commentBody: { fontSize: 13.5, fontFamily: fonts.body, lineHeight: 19 },
  replyBtn: { fontSize: 11, marginTop: 5, marginLeft: 4, fontFamily: fonts.bodyExtraBold },
  tag: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    marginTop: 8, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill,
  },
  tagText: { fontFamily: fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.2 },

  inputBar: { borderTopWidth: 1, paddingHorizontal: 12, paddingTop: 9 },
  replyCtx: { flexDirection: 'row', alignItems: 'center', marginBottom: 6, marginLeft: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1, borderRadius: radii.pill,
    paddingHorizontal: 15, paddingVertical: Platform.OS === 'ios' ? 10 : 7,
    fontSize: 14, fontFamily: fonts.body, maxHeight: 100,
  },
  sendBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
