import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { VoucherDetail } from '@/lib/financeTypes';
import { VOUCHER_LABEL, voucherActions, voucherTone } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { dateTimeOf } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { toneColors } from '@/components/finance/bits';
import { DocumentsCard } from '@/components/finance/DocumentsCard';

const STEP: Record<string, string> = { ceo: 'CEO', accountant: 'Accountant', payment: 'Payment' };
const ACT: Record<string, string> = { approve: 'Approved', reject: 'Rejected / failed', cancel: 'Cancelled', release: 'Paid' };

export default function VoucherScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { user } = useAuth(); const { me } = useFinanceAccess();
  const [d, setD] = useState<VoucherDetail | null>(null); const [comment, setComment] = useState('');
  const [outcome, setOutcome] = useState<'successful' | 'failed'>('successful'); const [ref, setRef] = useState(''); const [docs, setDocs] = useState(0);
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { if (!id) return; setErr(null); fin.voucherGet(id).then(setD).catch((e) => setErr(e.message)); }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me || !user) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const a = voucherActions(d, me, user.id); const c = toneColors(voucherTone(d.status));
  const run = (p: Promise<unknown>, msg: string) => { setBusy(true); setErr(null); setOk(null); p.then(() => { setOk(msg); setComment(''); setRef(''); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); };
  const decide = (action: 'approve' | 'reject') => {
    if (action === 'reject' && !comment.trim()) { setErr('Write the reason for rejecting.'); return; }
    confirmAction(action === 'approve' ? 'Approve this payment?' : 'Reject this payment?', `${d.number}: ${ugx(d.amount)} to ${d.beneficiary} by ${d.method_label}.`, () => run(fin.approvePayment(d.id, action, comment.trim()), action === 'approve' ? 'Payment approved' : 'Payment rejected'));
  };
  const record = () => {
    if (outcome === 'failed' && !comment.trim()) { setErr('Say why the payment failed.'); return; }
    if (outcome === 'successful' && d.method !== 'cash' && !ref.trim()) { setErr('Enter the transaction reference.'); return; }
    confirmAction(outcome === 'successful' ? 'Record as paid?' : 'Record as failed?',
      outcome === 'successful' ? `Confirm you have paid ${ugx(d.amount)} to ${d.beneficiary} (${d.method_label}) with reference ${ref.trim() || 'none'}. This cannot be undone.` : `${d.number} will be marked failed. The accountant will need to prepare a new voucher.`,
      () => run(fin.recordPayment({ voucher_id: d.id, outcome, transaction_reference: ref.trim(), note: comment.trim() }), outcome === 'successful' ? 'Payment recorded' : 'Failure recorded'), 'Record');
  };
  const needsRef = d.method !== 'cash';

  return (
    <Screen scroll>
      <Title sub={`${d.location_name} · ${d.method_label}`}>{d.number}</Title>
      <Row style={{ gap: 6, marginBottom: 12 }}><Badge label={VOUCHER_LABEL[d.status]} fg={c.fg} bg={c.bg} /></Row>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      <Card style={{ marginBottom: 12 }}>
        <Text style={{ fontWeight: '800', fontSize: 20, color: C.ink }}>{ugx(d.amount)}</Text>
        <View style={{ height: 6 }} />
        <KV k="Beneficiary" v={d.beneficiary} />{d.account && <KV k="Paid from" v={d.account.name} />}
        {d.invoice && <KV k="Invoice" v={`${d.invoice.invoice_number} (${ugx(d.invoice.total)}, due ${d.invoice.due_date})`} />}
        <KV k="Prepared by" v={d.prepared_by_name ?? 'Unknown'} />{d.approved_by_name && <KV k="Approved by" v={d.approved_by_name} />}
      </Card>

      {d.payments.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Payment record</SectionTitle>
          {d.payments.map((p) => (<View key={p.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ color: C.ink, fontWeight: '700' }}>{ugx(p.amount)} · {p.status}</Text>
            <Text style={{ color: C.soft }}>{p.payment_date} · by {p.executed_by ?? 'Unknown'}{p.transaction_reference ? ` · ref ${p.transaction_reference}` : ''}</Text>
          </View>))}
        </Card>
      )}

      <DocumentsCard entity="payment_voucher" entityId={d.id} locationId={d.location_id} canUpload={a.attach} title="Payment evidence" onChange={setDocs} />

      {(a.decide || a.record || a.cancel || a.blockedReason) && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Actions</SectionTitle>
          {a.blockedReason && <Text style={{ color: C.warn, marginBottom: 8 }}>{a.blockedReason}</Text>}
          {a.record && (
            <>
              <Text style={{ color: C.soft, marginBottom: 8 }}>Pay outside the app (bank, Mobile Money or cash), then record what happened. Nothing is marked paid until you do.</Text>
              <Row style={{ gap: 6, marginBottom: 10 }}><Chip label="It was paid" active={outcome === 'successful'} onPress={() => setOutcome('successful')} /><Chip label="It failed" active={outcome === 'failed'} onPress={() => setOutcome('failed')} /></Row>
              {outcome === 'successful' && <Field label={needsRef ? 'Transaction reference (required)' : 'Receipt number (optional)'} value={ref} onChangeText={setRef} autoCapitalize="characters" />}
              {outcome === 'successful' && docs === 0 && <Text style={{ color: C.warn, marginBottom: 8 }}>Attach the receipt, bank slip or message above first.</Text>}
            </>
          )}
          {(a.decide || a.cancel || (a.record && outcome === 'failed')) && <Field label={a.decide ? 'Comment (required to reject)' : a.record ? 'Why did it fail?' : 'Reason for cancelling'} value={comment} onChangeText={setComment} multiline style={{ minHeight: 60 }} />}
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            {a.decide && <Btn kind="good" icon="checkmark-circle" label="Approve payment" disabled={busy} onPress={() => decide('approve')} />}
            {a.decide && <Btn kind="danger" label="Reject" disabled={busy} onPress={() => decide('reject')} />}
            {a.record && <Btn icon="save" label={outcome === 'successful' ? 'Record payment' : 'Record failure'} loading={busy} onPress={record} />}
            {a.cancel && <Btn kind="ghost" label="Cancel voucher" disabled={busy} onPress={() => { if (!comment.trim()) { setErr('Write the reason for cancelling.'); return; } confirmAction('Cancel this voucher?', d.number, () => run(fin.cancelVoucher(d.id, comment.trim()), 'Voucher cancelled')); }} />}
          </Row>
        </Card>
      )}

      {d.invoice && me.allowed && <View style={{ marginBottom: 12 }}><Btn kind="soft" icon="receipt" label="Open the invoice" onPress={() => router.navigate(`/finance/invoices/${d.invoice!.id}` as never)} /></View>}
      <Card style={{ marginBottom: 24 }}>
        <SectionTitle>History</SectionTitle>
        {d.history.length === 0 && <Text style={{ color: C.soft }}>No decisions recorded yet.</Text>}
        {d.history.map((h) => (<View key={h.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
          <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontWeight: '700', color: C.ink }}>{STEP[h.step] ?? h.step}: {ACT[h.action] ?? h.action}</Text><Text style={{ color: C.faint, fontSize: 11 }}>{dateTimeOf(h.created_at)}</Text></Row>
          <Text style={{ color: C.soft }}>{h.actor ?? 'Unknown'}{h.comments ? `: ${h.comments}` : ''}</Text>
        </View>))}
      </Card>
    </Screen>
  );
}
