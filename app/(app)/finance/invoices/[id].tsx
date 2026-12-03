import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { InvoiceDetail } from '@/lib/financeTypes';
import { INVOICE_LABEL, MATCH_LABEL, VOUCHER_LABEL, invoiceActions, invoiceTone, matchTone, overdueText, voucherTone } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { dateTimeOf } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { toneColors } from '@/components/finance/bits';
import { DocumentsCard } from '@/components/finance/DocumentsCard';

const ACTION_LABEL: Record<string, string> = { verify: 'Verified', resolve: 'Difference accepted', dispute: 'Disputed' };

export default function InvoiceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { me } = useFinanceAccess();
  const [d, setD] = useState<InvoiceDetail | null>(null); const [comment, setComment] = useState('');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { if (!id) return; setErr(null); fin.invoiceGet(id).then(setD).catch((e) => setErr(e.message)); }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const a = invoiceActions(d, me); const s = toneColors(invoiceTone(d.status)); const m = toneColors(matchTone(d.match_status));
  const act = (action: 'verify' | 'resolve' | 'dispute', title: string, msg: string, needText: boolean) => {
    if (needText && comment.trim().length < 5) { setErr('Write the reason first (at least a few words).'); return; }
    confirmAction(title, msg, () => { setBusy(true); setErr(null); setOk(null); fin.verifyInvoice(d.id, action, comment.trim()).then(() => { setOk('Done'); setComment(''); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); });
  };

  return (
    <Screen scroll>
      <Title sub={`${d.supplier} · ${d.location_name}`}>{d.invoice_number}</Title>
      <Row style={{ gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <Badge label={INVOICE_LABEL[d.status]} fg={s.fg} bg={s.bg} />
        {d.status !== 'paid' && <Badge label={MATCH_LABEL[d.match_status]} fg={m.fg} bg={m.bg} />}
        {d.overdue_days > 0 && <Badge label={overdueText(d.overdue_days)} fg={C.bad} bg={C.badSoft} />}
      </Row>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      {(d.match_status === 'discrepancy' || d.match_status === 'pending') && d.status !== 'paid' && !!d.discrepancy_notes && (
        <Card style={{ marginBottom: 12, backgroundColor: d.match_status === 'discrepancy' ? C.badSoft : C.warnSoft }}>
          <Text style={{ color: d.match_status === 'discrepancy' ? C.bad : C.warn, fontWeight: '800' }}>{d.match_status === 'discrepancy' ? 'Payment is blocked: difference found' : 'Not matched yet'}</Text>
          <Text style={{ color: C.ink, marginTop: 2 }}>{d.discrepancy_notes}</Text>
        </Card>
      )}
      <Card style={{ marginBottom: 12 }}>
        <KV k="Purchase order" v={d.po_number ?? 'None linked'} /><KV k="Invoice date" v={d.invoice_date} /><KV k="Due date" v={d.due_date} />
        <KV k="Amount before VAT" v={ugx(d.subtotal)} /><KV k="VAT" v={ugx(d.vat_amount)} /><KV k="Total" v={ugx(d.total)} bold />
        <KV k="Paid so far" v={ugx(d.paid_amount)} /><KV k="Balance owing" v={ugx(d.balance)} bold color={d.balance > 0 ? C.warn : C.good} />
      </Card>

      {(a.verify || a.resolve || a.dispute || a.voucher) && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Actions</SectionTitle>
          {(a.resolve || a.dispute) && <Field label="Reason (needed to accept a difference or dispute)" value={comment} onChangeText={setComment} multiline style={{ minHeight: 60 }} />}
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            {a.verify && <Btn kind="good" icon="checkmark-circle" label="Verify invoice" disabled={busy} onPress={() => act('verify', 'Verify this invoice?', `${d.invoice_number} matches its order and delivery and can be sent for payment.`, false)} />}
            {a.resolve && <Btn kind="soft" label="Accept the difference" disabled={busy} onPress={() => act('resolve', 'Accept this difference?', 'Your reason is recorded. The invoice can then be verified and paid.', true)} />}
            {a.dispute && <Btn kind="danger" label="Dispute" disabled={busy} onPress={() => act('dispute', 'Dispute this invoice?', 'It cannot be paid until the dispute is cleared.', true)} />}
            {a.voucher && <Btn icon="card" label="Prepare payment" onPress={() => router.navigate(`/finance/payments/new?invoice=${d.id}` as never)} />}
          </Row>
        </Card>
      )}

      <DocumentsCard entity="supplier_invoice" entityId={d.id} locationId={d.location_id} canUpload={a.attach && d.status !== 'paid' && d.status !== 'cancelled'} title="Scanned invoice and documents" />

      {d.vouchers.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Payment vouchers</SectionTitle>
          {d.vouchers.map((v) => { const c = toneColors(voucherTone(v.status)); return (
            <Row key={v.id} style={{ justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
              <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.brand }} onPress={() => router.navigate(`/finance/payments/${v.id}` as never)}>{v.number}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{ugx(v.amount)}</Text></View>
              <Badge label={VOUCHER_LABEL[v.status]} fg={c.fg} bg={c.bg} />
            </Row>); })}
        </Card>
      )}

      <Card style={{ marginBottom: 24 }}>
        <SectionTitle>History</SectionTitle>
        {d.history.length === 0 && <Text style={{ color: C.soft }}>No decisions recorded yet.</Text>}
        {d.history.map((h) => (
          <View key={h.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
            <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontWeight: '700', color: C.ink }}>{ACTION_LABEL[h.action] ?? h.action}</Text><Text style={{ color: C.faint, fontSize: 11 }}>{dateTimeOf(h.created_at)}</Text></Row>
            <Text style={{ color: C.soft }}>{h.actor ?? 'Unknown'}{h.comments ? `: ${h.comments}` : ''}</Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
