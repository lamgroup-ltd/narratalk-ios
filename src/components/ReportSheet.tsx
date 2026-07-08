/**
 * ReportSheet: the report modal (reason picker + optional detail + submit), extracted from
 * conversation/[id].tsx (god-file split, 2026-06-17). Reports a message (messageId set) or the whole
 * conversation (messageId null). Owns its reason/detail/busy/done state and resets each time it opens,
 * so the screen only has to control visibility + which target. Behavior is identical to the inline modal.
 */
import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  StyleSheet,
} from 'react-native';
import { useTheme } from '../theme';
import { t } from '../lib/i18n';
import { api, type ReportReason } from '../lib/api';

const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'spam', label: 'Spam' },
  { value: 'scam', label: 'Scam or fraud' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'inappropriate_content', label: 'Inappropriate content' },
  { value: 'child_safety', label: 'Child safety' },
  { value: 'other', label: 'Something else' },
];

export function ReportSheet({
  visible,
  bearer,
  conversationId,
  messageId,
  onClose,
}: {
  visible: boolean;
  bearer: string;
  conversationId: string;
  messageId: string | null;
  onClose: () => void;
}): React.ReactElement | null {
  const theme = useTheme();
  const [reason, setReason] = useState<ReportReason>('spam');
  const [detail, setDetail] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  // Reset to a clean form each time the sheet opens.
  useEffect(() => {
    if (visible) {
      setReason('spam');
      setDetail('');
      setDone(false);
      setBusy(false);
    }
  }, [visible]);

  if (!visible) return null;

  const close = (): void => {
    setDone(false);
    onClose();
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.fileReport(bearer, {
        targetType: messageId ? 'message' : 'conversation',
        targetId: messageId ?? conversationId,
        reason,
        ...(detail.trim() ? { detail: detail.trim() } : {}),
      });
      setDone(true);
    } catch {
      // leave open so the user can retry
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal transparent animationType="slide" onRequestClose={close}>
      <TouchableWithoutFeedback onPress={close}>
        <View style={styles.menuOverlay}>
          <TouchableWithoutFeedback>
            <View style={[styles.reportCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <View style={[styles.reportHeader, { borderBottomColor: theme.border }]}>
                <Text style={[styles.reportTitle, { color: theme.ink }]}>{t('Report conversation')}</Text>
                <TouchableOpacity
                  onPress={close}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={t('Close')}
                >
                  <Text style={[styles.reportClose, { color: theme.fg2 }]}>{'x'}</Text>
                </TouchableOpacity>
              </View>

              {done ? (
                <View style={styles.reportDoneWrap}>
                  <Text style={[styles.reportDoneText, { color: theme.ink }]}>
                    {t('Thanks. Our safety team will review this.')}
                  </Text>
                  <TouchableOpacity
                    style={[styles.reportSubmitBtn, { backgroundColor: theme.primary }]}
                    onPress={close}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.reportSubmitBtnText}>{t('Done')}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.reportBody}>
                  <Text style={[styles.reportLabel, { color: theme.ink }]}>{t('Reason')}</Text>
                  {REPORT_REASONS.map((r) => (
                    <TouchableOpacity
                      key={r.value}
                      style={[styles.reportReasonRow, reason === r.value && { backgroundColor: theme.blush }]}
                      onPress={() => setReason(r.value)}
                      activeOpacity={0.75}
                    >
                      <View
                        style={[
                          styles.reportRadio,
                          { borderColor: theme.primary },
                          reason === r.value && { backgroundColor: theme.primary },
                        ]}
                      />
                      <Text style={[styles.reportReasonText, { color: theme.ink }]}>{t(r.label)}</Text>
                    </TouchableOpacity>
                  ))}

                  <Text style={[styles.reportLabel, { color: theme.ink, marginTop: 12 }]}>
                    {t('Detail (optional)')}
                  </Text>
                  <TextInput
                    value={detail}
                    onChangeText={setDetail}
                    placeholder={t('What happened?')}
                    placeholderTextColor={theme.fg3}
                    multiline
                    numberOfLines={3}
                    style={[styles.reportDetailInput, { borderColor: theme.border, color: theme.ink, backgroundColor: theme.bg }]}
                  />

                  <TouchableOpacity
                    style={[styles.reportSubmitBtn, { backgroundColor: theme.primary, opacity: busy ? 0.5 : 1 }]}
                    onPress={() => void submit()}
                    disabled={busy}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.reportSubmitBtnText}>{t('Submit report')}</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
}

const styles = StyleSheet.create({
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reportCard: {
    borderRadius: 16,
    borderWidth: 1,
    width: 320,
    maxHeight: '80%',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 14,
    elevation: 10,
  },
  reportHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  reportTitle: { fontSize: 16, fontWeight: '700' },
  reportClose: { fontSize: 18, fontWeight: '700', padding: 4 },
  reportBody: { paddingHorizontal: 20, paddingVertical: 16 },
  reportLabel: { fontSize: 12, fontWeight: '600', marginBottom: 8 },
  reportReasonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 10,
    marginBottom: 2,
  },
  reportRadio: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
  },
  reportReasonText: { fontSize: 14 },
  reportDetailInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    minHeight: 72,
    textAlignVertical: 'top',
    marginBottom: 14,
  },
  reportSubmitBtn: {
    borderRadius: 20,
    paddingVertical: 12,
    alignItems: 'center',
  },
  reportSubmitBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  reportDoneWrap: { padding: 20, alignItems: 'center', gap: 16 },
  reportDoneText: { fontSize: 15, textAlign: 'center', lineHeight: 22 },
});
