import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { PoDetail } from '@/lib/financeTypes';
import { INVOICE_LABEL, MATCH_LABEL, PO_LABEL, ReceiptLine, invoiceTone, matchTone, poActions, poTone, validateReceipt } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { toneColors } from '@/components/finance/bits';
import { DocumentsCard } from '@/components/finance/DocumentsCard';

export default function PurchaseOrder() {
  const { id } = useLocalSearchParams<{ id: string }>(); const { me } = useFinanceAccess();
  const [d, setD] = useState<PoDetail | null>(null); const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [note, setNote] = useState(''); const [delivery, setDelivery] = useState(''); const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) return; setErr(null);
    fin.poGet(id).then((r) => { setD(r); setLines(r.items.map((i) => ({ id: i.id, description: i.description, ordered: i.quantity, received: i.received_qty, qty_received: '', qty_rejected: '' }))); }).catch((e) => setErr(e.message));
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const a = poActions(d, me); const c = toneColors(poTone(d.status));
  const run = (p: Promise<unknown>, msg: string) => { setBusy(true); setErr(null); setOk(null); p.then(() => { setOk(msg); setReason(''); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); };
  const receive = () => {
    const v = validateReceipt(lines); if (v.errors.length) { setErr(v.errors[0]); return; }
    confirmAction('Record this delivery?', `${v.items.length} item line${v.items.length === 1 ? '' : 's'} will be added to ${d.number}. This cannot be undone.`, () => run(fin.receive(d.id, v.items, delivery, note).then(() => { setNote(''); setDelivery(''); }), 'Delivery recorded'), 'Record');
  };
  const needReason = (fn: () => Promise<unknown>, title: string, msg: string) => { if (!reason.trim()) { setErr('Write the reason first.'); return; } confirmAction(title, msg, () => run(fn(), 'Done')); };

  return (
    <Screen scroll>
      <Title sub={`${d.supplier} · ${d.location_name}`}>{d.number}</Title>
      <Row style={{ gap: 6, marginBottom: 12 }}><Badge label={PO_LABEL[d.status]} fg={c.fg} bg={c.bg} /></Row>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      <Card style={{ marginBottom: 12 }}>
        <KV k="For requisition" v={`${d.requisition_number}: ${d.requisition_purpose}`} />
        <KV k="Order date" v={d.order_date} />{d.expected_date && <KV k="Expected" v={d.expected_date} />}
        <KV k="Subtotal" v={ugx(d.subtotal)} />{d.vat_amount > 0 && <KV k="VAT" v={ugx(d.vat_amount)} />}<KV k="Total" v={ugx(d.total)} bold />
      </Card>

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Items and delivery</SectionTitle>
        {d.items.map((i) => (
          <View key={i.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ color: C.ink, fontWeight: '600' }}>{i.description}</Text>
            <Text style={{ color: C.soft }}>{i.quantity} × {ugx(i.unit_price)} = {ugx(i.line_total)}</Text>
            <Text style={{ color: i.received_qty >= i.quantity ? C.good : C.warn, fontWeight: '700' }}>Delivered {i.received_qty} of {i.quantity}</Text>
          </View>
        ))}
      </Card>

      {a.receive && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Record a delivery</SectionTitle>
          <Text style={{ color: C.soft, marginBottom: 6 }}>Enter what arrived today. Part deliveries are fine. Leave a line empty if nothing came.</Text>
          {lines.filter((l) => l.received < l.ordered).map((l) => (
            <View key={l.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
              <Text style={{ color: C.ink, fontWeight: '600' }}>{l.description} <Text style={{ color: C.soft, fontWeight: '400' }}>({l.ordered - l.received} still due)</Text></Text>
              <Row style={{ gap: 8 }}>
                <View style={{ flex: 1 }}><Field label="Received" value={l.qty_received} onChangeText={(t) => setLines((xs) => xs.map((x) => (x.id === l.id ? { ...x, qty_received: t } : x)))} keyboardType="decimal-pad" /></View>
                <View style={{ flex: 1 }}><Field label="Rejected" value={l.qty_rejected} onChangeText={(t) => setLines((xs) => xs.map((x) => (x.id === l.id ? { ...x, qty_rejected: t } : x)))} keyboardType="decimal-pad" /></View>
              </Row>
            </View>
          ))}
          <Field label="Delivery note number (optional)" value={delivery} onChangeText={setDelivery} />
          <Field label="Notes (optional)" value={note} onChangeText={setNote} />
          <Btn icon="download" label="Record delivery" loading={busy} onPress={receive} />
        </Card>
      )}

      {d.deliveries.length > 0 && <SectionTitle>Deliveries</SectionTitle>}
      {d.deliveries.map((g) => (
        <View key={g.id}>
          <Card style={{ marginBottom: 6 }}>
            <Text style={{ fontWeight: '800', color: C.brandDark }}>{g.number} · {g.received_date}</Text>
            <Text style={{ color: C.soft }}>Received by {g.received_by ?? 'Unknown'}{g.delivery_note ? ` · note ${g.delivery_note}` : ''}</Text>
            {g.items.map((it, k) => { const item = d.items.find((x) => x.id === it.po_item_id); return <Text key={k} style={{ color: C.ink }}>{item?.description ?? 'Item'}: {it.qty_received} received{it.qty_rejected > 0 ? `, ${it.qty_rejected} rejected` : ''}</Text>; })}
            {!!g.note && <Text style={{ color: C.soft }}>{g.note}</Text>}
          </Card>
          <DocumentsCard entity="goods_received" entityId={g.id} locationId={d.location_id} canUpload={a.attach} title={`Documents for ${g.number}`} />
        </View>
      ))}

      {d.invoices.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Supplier invoices</SectionTitle>
          {d.invoices.map((i) => { const s = toneColors(invoiceTone(i.status)); const m = toneColors(matchTone(i.match_status)); return (
            <View key={i.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{i.invoice_number} · {ugx(i.total)}</Text>
              <Row style={{ gap: 6, marginTop: 4 }}><Badge label={INVOICE_LABEL[i.status]} fg={s.fg} bg={s.bg} /><Badge label={MATCH_LABEL[i.match_status]} fg={m.fg} bg={m.bg} /></Row>
            </View>); })}
        </Card>
      )}

      {(a.issue || a.cancel || a.close) && (
        <Card style={{ marginBottom: 24 }}>
          <SectionTitle>Actions</SectionTitle>
          {(a.cancel || a.close) && <Field label="Reason (needed to cancel or close)" value={reason} onChangeText={setReason} />}
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            {a.issue && <Btn icon="send" label="Issue to supplier" loading={busy} onPress={() => confirmAction('Issue purchase order?', `${d.number} will be marked as sent to ${d.supplier}.`, () => run(fin.issuePo(d.id), 'Order issued'), 'Issue')} />}
            {a.close && <Btn kind="soft" label="Close short" disabled={busy} onPress={() => needReason(() => fin.closePo(d.id, reason.trim()), 'Close this order short?', 'No further deliveries will be expected.')} />}
            {a.cancel && <Btn kind="danger" icon="close-circle" label="Cancel order" disabled={busy} onPress={() => needReason(() => fin.cancelPo(d.id, reason.trim()), 'Cancel this order?', `${d.number} will be cancelled.`)} />}
          </Row>
        </Card>
      )}
    </Screen>
  );
}
