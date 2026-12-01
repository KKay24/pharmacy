import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as MailComposer from 'expo-mail-composer';
import { File as ExpoFile, Paths } from 'expo-file-system';
import {
  Bluetooth,
  CheckCircle2,
  Mail,
  MessageCircle,
  Printer,
  Share2,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { layout } from '@/constants/theme';
import { Button } from '@/components/ui/Button';
import { logger } from '@/utils/logger';
import {
  ConfirmedSaleReceipt,
  PHARMACY_RECEIPT_HEADER,
  buildReceiptPdfFileName,
  buildReceiptPrintHtml,
  formatReceiptMoney,
  formatReceiptPlainText,
} from '@/utils/receipt';

interface ReceiptModalProps {
  visible: boolean;
  receipt: ConfirmedSaleReceipt | null;
  onClose: () => void;
}

type ActiveAction = 'print' | 'whatsapp' | 'share' | 'bluetooth' | 'email' | null;

const MONO_FONT = Platform.select({
  ios: 'Courier',
  android: 'monospace',
  default: 'monospace',
});

export function ReceiptModal({ visible, receipt, onClose }: ReceiptModalProps) {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];

  const [receiptEmail, setReceiptEmail] = useState('');
  const [activeAction, setActiveAction] = useState<ActiveAction>(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const cachedPdfUriRef = useRef<string | null>(null);
  const cachedReceiptNoRef = useRef<string | null>(null);

  useEffect(() => {
    if (visible && receipt) {
      setReceiptEmail(receipt.customerEmail || '');
      setStatusFeedback(null);
      if (cachedReceiptNoRef.current !== receipt.receiptNo) {
        cachedPdfUriRef.current = null;
        cachedReceiptNoRef.current = receipt.receiptNo;
      }
    }
  }, [visible, receipt]);

  if (!receipt) return null;

  const isBusy = activeAction !== null;

  const ensureReceiptPdfUri = async (): Promise<string> => {
    if (cachedPdfUriRef.current && cachedReceiptNoRef.current === receipt.receiptNo) {
      try {
        const existing = new ExpoFile(cachedPdfUriRef.current);
        if (existing.exists) {
          return existing.uri;
        }
      } catch {
        // regenerate below
      }
    }

    const html = buildReceiptPrintHtml(receipt);
    const { uri: tempUri } = await Print.printToFileAsync({ html });

    try {
      const targetFile = new ExpoFile(Paths.cache, buildReceiptPdfFileName(receipt.receiptNo));
      if (targetFile.exists) {
        targetFile.delete();
      }
      const sourceFile = new ExpoFile(tempUri);
      await sourceFile.copy(targetFile);
      cachedPdfUriRef.current = targetFile.uri;
      cachedReceiptNoRef.current = receipt.receiptNo;
      return targetFile.uri;
    } catch (copyErr: unknown) {
      logger.warn('Receipt PDF rename failed, using generated temp URI', copyErr);
      cachedPdfUriRef.current = tempUri;
      cachedReceiptNoRef.current = receipt.receiptNo;
      return tempUri;
    }
  };

  const sharePdfFile = async (
    action: Exclude<ActiveAction, null | 'print' | 'email'>,
    dialogTitle: string
  ) => {
    if (isBusy) return;
    setActiveAction(action);
    setStatusFeedback(null);
    try {
      const pdfUri = await ensureReceiptPdfUri();
      const sharingAvailable = await Sharing.isAvailableAsync();
      if (sharingAvailable) {
        await Sharing.shareAsync(pdfUri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
          dialogTitle,
        });
      } else {
        await Share.share({
          title: `Receipt ${receipt.receiptNo}`,
          message: formatReceiptPlainText(receipt),
          url: pdfUri,
        });
      }
    } catch (err: unknown) {
      logger.warn('Receipt PDF share failed', err, { action });
      Alert.alert(
        'PDF Share Unavailable',
        'Could not prepare the receipt PDF on this device. Please try Print / Save PDF.'
      );
    } finally {
      setActiveAction(null);
    }
  };

  const handlePrintOrPdf = async () => {
    if (isBusy) return;
    setActiveAction('print');
    setStatusFeedback(null);
    try {
      const html = buildReceiptPrintHtml(receipt);
      await Print.printAsync({ html });
    } catch (err: unknown) {
      logger.warn('Receipt print dialog failed', err);
      Alert.alert(
        'Print Unavailable',
        'Could not open the print dialog on this device. Try Share PDF instead.'
      );
    } finally {
      setActiveAction(null);
    }
  };

  const handleEmailReceiptPdf = async () => {
    if (isBusy) return;
    const trimmedEmail = receiptEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setStatusFeedback({
        type: 'error',
        text: 'Please enter a valid customer email address.',
      });
      return;
    }

    setActiveAction('email');
    setStatusFeedback(null);
    try {
      const pdfUri = await ensureReceiptPdfUri();
      const mailAvailable = await MailComposer.isAvailableAsync();

      if (mailAvailable) {
        const result = await MailComposer.composeAsync({
          recipients: trimmedEmail ? [trimmedEmail] : [],
          subject: `${PHARMACY_RECEIPT_HEADER.name} Receipt ${receipt.receiptNo}`,
          body: `Please find attached your ${PHARMACY_RECEIPT_HEADER.name} PDF receipt (${receipt.receiptNo}) for ${formatReceiptMoney(receipt.totalToPay)}.\n\nThank you for shopping with us!`,
          attachments: [pdfUri],
        });

        if (result.status === MailComposer.MailComposerStatus.SENT) {
          setStatusFeedback({
            type: 'success',
            text: trimmedEmail
              ? `Receipt PDF sent to ${trimmedEmail}`
              : 'Receipt PDF email sent.',
          });
        } else if (result.status === MailComposer.MailComposerStatus.SAVED) {
          setStatusFeedback({
            type: 'success',
            text: 'Receipt PDF email saved as a draft.',
          });
        }
      } else {
        const sharingAvailable = await Sharing.isAvailableAsync();
        if (sharingAvailable) {
          await Sharing.shareAsync(pdfUri, {
            mimeType: 'application/pdf',
            UTI: 'com.adobe.pdf',
            dialogTitle: 'Email Receipt PDF',
          });
        } else {
          setStatusFeedback({
            type: 'error',
            text: 'No email app is configured on this device. Use Share PDF instead.',
          });
        }
      }
    } catch (err: unknown) {
      logger.warn('Receipt PDF email failed', err);
      setStatusFeedback({
        type: 'error',
        text: 'Could not open email with the receipt PDF. Try Share PDF instead.',
      });
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <View
          style={[
            styles.dialog,
            {
              backgroundColor: theme.surface,
              paddingBottom: Math.max(insets.bottom, layout.spacing.lg),
            },
          ]}
        >
          {/* Dialog Header */}
          <View style={[styles.dialogHeader, { borderBottomColor: theme.border }]}>
            <View style={styles.dialogHeaderLeft}>
              <View style={[styles.successBadge, { backgroundColor: theme.successSoft }]}>
                <CheckCircle2 size={22} color={theme.success} />
              </View>
              <View style={styles.dialogHeaderCopy}>
                <Text style={[styles.dialogTitle, { color: theme.navigation }]}>
                  Sale Completed
                </Text>
                <Text style={[styles.dialogSub, { color: theme.mutedText }]} numberOfLines={1}>
                  Receipt {receipt.receiptNo} was recorded successfully.
                </Text>
              </View>
            </View>
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close receipt"
              onPress={onClose}
            >
              <X size={22} color={theme.mutedText} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Classic Thermal Paper Receipt — matches web Receipt.js + Receipt.module.css */}
            <View style={styles.paperWrapper}>
              <View style={styles.paper}>
                {/* Centered Pharmacy Header */}
                <View style={styles.paperHeader}>
                  <Text style={styles.paperTitle}>{PHARMACY_RECEIPT_HEADER.name}</Text>
                  <Text style={styles.paperMetaText}>{PHARMACY_RECEIPT_HEADER.address}</Text>
                  <Text style={styles.paperMetaText}>Tel: {PHARMACY_RECEIPT_HEADER.phone}</Text>

                  <View style={styles.dashedDivider} />

                  <Text style={styles.paperMetaText}>Date: {receipt.date}</Text>
                  <Text style={styles.paperMetaText}>
                    Receipt #: {receipt.receiptNo || 'N/A'}
                  </Text>
                  <Text style={styles.paperMetaText}>
                    Sold By: {receipt.cashierName || 'Not recorded'}
                  </Text>
                  {receipt.customerName ? (
                    <Text style={styles.paperMetaText}>Customer: {receipt.customerName}</Text>
                  ) : null}
                  {receipt.customerPhone ? (
                    <Text style={styles.paperMetaText}>Phone: {receipt.customerPhone}</Text>
                  ) : null}
                  {receipt.customerEmail ? (
                    <Text style={styles.paperMetaText}>Email: {receipt.customerEmail}</Text>
                  ) : null}
                </View>

                {/* 4-Column Itemized Table */}
                <View style={styles.tableHeader}>
                  <Text style={[styles.tableHeaderCell, styles.colItem]}>Item</Text>
                  <Text style={[styles.tableHeaderCell, styles.colQty, styles.alignRight]}>
                    Qty
                  </Text>
                  <Text style={[styles.tableHeaderCell, styles.colPrice, styles.alignRight]}>
                    Price
                  </Text>
                  <Text style={[styles.tableHeaderCell, styles.colTotal, styles.alignRight]}>
                    Total
                  </Text>
                </View>

                {receipt.items.map((item, idx) => (
                  <View key={`${item.name}-${idx}`} style={styles.tableRow}>
                    <Text style={[styles.tableCell, styles.colItem]}>{item.name}</Text>
                    <Text style={[styles.tableCell, styles.colQty, styles.alignRight]}>
                      {item.quantity}
                    </Text>
                    <Text style={[styles.tableCell, styles.colPrice, styles.alignRight]}>
                      {Number(item.price || 0).toFixed(2)}
                    </Text>
                    <Text style={[styles.tableCell, styles.colTotal, styles.alignRight]}>
                      {Number(item.total).toFixed(2)}
                    </Text>
                  </View>
                ))}

                <View style={styles.dashedDivider} />

                {/* Totals */}
                <View style={styles.totalsBlock}>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalText}>Subtotal:</Text>
                    <Text style={styles.totalText}>{formatReceiptMoney(receipt.subTotal)}</Text>
                  </View>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalText}>Discount:</Text>
                    <Text style={styles.totalText}>{formatReceiptMoney(receipt.discount)}</Text>
                  </View>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalBoldText}>Total:</Text>
                    <Text style={styles.totalBoldText}>
                      {formatReceiptMoney(receipt.totalToPay)}
                    </Text>
                  </View>
                </View>

                <View style={styles.dashedDivider} />

                {/* Payment & Footer */}
                <View style={styles.paperFooter}>
                  {receipt.payments.length > 0 ? (
                    receipt.payments.map((payment, index) => (
                      <Text key={`${payment.method}-${index}`} style={styles.paperFooterText}>
                        Paid via {payment.method}: {formatReceiptMoney(payment.amount)}
                        {payment.status === 'CASHIER_CONFIRMED' ? ' (cashier-confirmed)' : ''}
                      </Text>
                    ))
                  ) : (
                    <>
                      <Text style={styles.paperFooterText}>
                        Paid via: {receipt.paymentMethod}
                      </Text>
                      <Text style={styles.paperFooterText}>
                        Payment amount: {formatReceiptMoney(receipt.totalToPay)}
                      </Text>
                    </>
                  )}
                  <Text style={styles.paperThankYou}>Thank you for shopping with us!</Text>
                </View>
              </View>
            </View>

            {/* Quick PDF Actions */}
            <View style={styles.actionsGrid}>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={handlePrintOrPdf}
                style={({ pressed }) => [
                  styles.actionChip,
                  { backgroundColor: theme.primary, opacity: pressed || isBusy ? 0.75 : 1 },
                ]}
              >
                {activeAction === 'print' ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Printer size={15} color="#ffffff" />
                )}
                <Text style={styles.actionChipPrimaryText}>Print / Save PDF</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => void sharePdfFile('whatsapp', 'Share Receipt PDF on WhatsApp')}
                style={({ pressed }) => [
                  styles.actionChip,
                  { backgroundColor: '#16a34a', opacity: pressed || isBusy ? 0.75 : 1 },
                ]}
              >
                {activeAction === 'whatsapp' ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <MessageCircle size={15} color="#ffffff" />
                )}
                <Text style={styles.actionChipPrimaryText}>WhatsApp PDF</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => void sharePdfFile('share', 'Share Receipt PDF')}
                style={({ pressed }) => [
                  styles.actionChip,
                  {
                    backgroundColor: theme.surfaceMuted,
                    borderWidth: 1,
                    borderColor: theme.border,
                    opacity: pressed || isBusy ? 0.75 : 1,
                  },
                ]}
              >
                {activeAction === 'share' ? (
                  <ActivityIndicator size="small" color={theme.text} />
                ) : (
                  <Share2 size={15} color={theme.text} />
                )}
                <Text style={[styles.actionChipSecondaryText, { color: theme.text }]}>
                  Share PDF
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => void sharePdfFile('bluetooth', 'Send Receipt PDF via Bluetooth')}
                style={({ pressed }) => [
                  styles.actionChip,
                  {
                    backgroundColor: theme.surfaceMuted,
                    borderWidth: 1,
                    borderColor: theme.border,
                    opacity: pressed || isBusy ? 0.75 : 1,
                  },
                ]}
              >
                {activeAction === 'bluetooth' ? (
                  <ActivityIndicator size="small" color={theme.text} />
                ) : (
                  <Bluetooth size={15} color={theme.text} />
                )}
                <Text style={[styles.actionChipSecondaryText, { color: theme.text }]}>
                  Bluetooth PDF
                </Text>
              </Pressable>
            </View>

            <Text style={[styles.helperNote, { color: theme.mutedText }]}>
              Generates {buildReceiptPdfFileName(receipt.receiptNo)} — choose WhatsApp, Bluetooth,
              or any app to send the PDF directly.
            </Text>

            {/* Email Receipt as PDF Attachment */}
            <View
              style={[
                styles.emailCard,
                { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
              ]}
            >
              <View style={styles.emailHeader}>
                <Mail size={15} color={theme.primary} />
                <Text style={[styles.emailLabel, { color: theme.text }]}>Email Receipt PDF</Text>
              </View>
              <View style={styles.emailRow}>
                <TextInput
                  style={[
                    styles.emailInput,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                  placeholder="customer@example.com"
                  placeholderTextColor={theme.mutedText}
                  value={receiptEmail}
                  onChangeText={setReceiptEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isBusy}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={isBusy}
                  onPress={handleEmailReceiptPdf}
                  style={({ pressed }) => [
                    styles.emailSendBtn,
                    {
                      backgroundColor: theme.primary,
                      opacity: isBusy ? 0.5 : pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  {activeAction === 'email' ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Text style={styles.emailSendText}>Email PDF</Text>
                  )}
                </Pressable>
              </View>

              {statusFeedback ? (
                <Text
                  style={[
                    styles.emailFeedback,
                    {
                      color: statusFeedback.type === 'success' ? theme.success : theme.danger,
                    },
                  ]}
                >
                  {statusFeedback.text}
                </Text>
              ) : null}
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: theme.border }]}>
            <Button
              title="Start New Sale"
              onPress={onClose}
              variant="primary"
              size="lg"
              fullWidth
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'flex-end',
  },
  dialog: {
    maxHeight: '94%',
    borderTopLeftRadius: layout.radius.xl,
    borderTopRightRadius: layout.radius.xl,
    paddingTop: layout.spacing.md,
  },
  dialogHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.spacing.lg,
    paddingBottom: layout.spacing.md,
    borderBottomWidth: 1,
    gap: 10,
  },
  dialogHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  successBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogHeaderCopy: {
    flex: 1,
  },
  dialogTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  dialogSub: {
    fontSize: 12,
    marginTop: 2,
  },
  scrollArea: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingHorizontal: layout.spacing.lg,
    paddingVertical: layout.spacing.md,
    gap: 12,
  },
  paperWrapper: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
    overflow: 'hidden',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 380,
  },
  paper: {
    backgroundColor: '#ffffff',
    padding: 14,
  },
  paperHeader: {
    alignItems: 'center',
    marginBottom: 8,
  },
  paperTitle: {
    fontFamily: MONO_FONT,
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 2,
  },
  paperMetaText: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    color: '#111827',
    textAlign: 'center',
    lineHeight: 16,
  },
  dashedDivider: {
    width: '100%',
    borderBottomWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#111827',
    marginVertical: 8,
  },
  tableHeader: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#111827',
    paddingBottom: 4,
    marginBottom: 4,
  },
  tableHeaderCell: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: '#111827',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    alignItems: 'flex-start',
  },
  tableCell: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    color: '#111827',
    lineHeight: 15,
  },
  colItem: {
    flex: 2.3,
    paddingRight: 4,
  },
  colQty: {
    flex: 0.6,
  },
  colPrice: {
    flex: 1.0,
  },
  colTotal: {
    flex: 1.1,
  },
  alignRight: {
    textAlign: 'right',
  },
  totalsBlock: {
    gap: 3,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalText: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    color: '#111827',
  },
  totalBoldText: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
  },
  paperFooter: {
    alignItems: 'center',
    gap: 3,
    marginTop: 2,
  },
  paperFooterText: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    color: '#111827',
    textAlign: 'center',
  },
  paperThankYou: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
    marginTop: 4,
  },
  actionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionChip: {
    flexGrow: 1,
    flexBasis: '47%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: layout.radius.md,
  },
  actionChipPrimaryText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  actionChipSecondaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  helperNote: {
    fontSize: 11.5,
    textAlign: 'center',
    lineHeight: 16,
  },
  emailCard: {
    padding: 12,
    borderRadius: layout.radius.md,
    borderWidth: 1,
    gap: 8,
  },
  emailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emailLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  emailRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  emailInput: {
    flex: 1,
    height: 42,
    borderRadius: layout.radius.sm,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13,
  },
  emailSendBtn: {
    height: 42,
    paddingHorizontal: 14,
    borderRadius: layout.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emailSendText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  emailFeedback: {
    fontSize: 12,
    fontWeight: '600',
  },
  footer: {
    paddingHorizontal: layout.spacing.lg,
    paddingTop: layout.spacing.md,
    borderTopWidth: 1,
  },
});
