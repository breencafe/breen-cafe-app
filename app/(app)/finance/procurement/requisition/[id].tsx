import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { ProcReq, SupplierRow } from '@/lib/financeTypes';
import { PO_LABEL, PoLine, defaultPoLines, isIsoDate, isOfficer, parseAmount, poTone, remainingQty, validatePoLines } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, ErrorBanner, DateField, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { StatusBadge, toneColors } from '@/components/finance/bits';

export default function ProcurementWorkspace() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { me } = useFinanceAccess();
  const [d, setD] = useState<ProcReq | null>(null); const [sups, setSups] = useState<SupplierRow[]>([]);
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  // quotation form
  const [qSup, setQSup] = useState<number | null>(null); const [qNo, setQNo] = useState(''); const [qAmt, setQAmt] = useState(''); const [qUntil, setQUntil] = useState(''); const [qNote, setQNote] = useState('');
  const [reason, setReason] = useState('');
  // purchase order form
  const [poSup, setPoSup] = useState<number | null>(null); const [lines, setLines] = useState<PoLine[]>([]); const [expected, setExpected] = useState('');

  const load = useCallback(() => {
    if (!id) return; setErr(null);
    fin.procGet(id).then((r) => { setD(r); setLines((old) => (old.length ? old : defaultPoLines(r.items))); setPoSup((s) => s ?? r.quotations.find((q) => q.recommended)?.supplier_id ?? r.preferred_supplier_id); }).catch((e) => setErr(e.message));
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { fin.suppliers({ active: true, limit: 100 }).then((r) => setSups(r.rows)).catch(() => {}); }, []);

  const supplier = useMemo(() => sups.find((s) => s.id === poSup) ?? null, [sups, poSup]);
  if (!me) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const officer = isOfficer(me, d.location_id);
  const canQuote = officer || (me.role === 'accountant' && me.branches.includes(d.location_id));
  const open = d.status === 'approved' || d.status === 'procurement';
  const lowest = d.quotations.length ? Math.min(...d.quotations.map((q) => q.amount)) : null;
  const run = (p: Promise<unknown>, msg: string, after?: () => void) => {
    setBusy(true); setErr(null); setOk(null);
    p.then(() => { setOk(msg); after?.(); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false));
  };
  const addQuote = () => {
    const amt = parseAmount(qAmt);
    if (!qSup) { setErr('Choose the supplier who quoted.'); return; }
    if (amt === null) { setErr('Enter the quoted amount.'); return; }
    if (qUntil.trim() && !isIsoDate(qUntil.trim())) { setErr('Write the valid-until date as YYYY-MM-DD.'); return; }
    run(fin.addQuotation({ requisition_id: d.id, supplier_id: qSup, quote_number: qNo, amount: amt, valid_until: qUntil.trim() || null, note: qNote }), 'Quotation recorded', () => { setQSup(null); setQNo(''); setQAmt(''); setQUntil(''); setQNote(''); });
  };
  const recommend = (qid: string, name: string) => {
    if (!reason.trim()) { setErr('Write why this supplier is recommended (box above the list).'); return; }
    confirmAction('Recommend this supplier?', `${name}\n\nReason: ${reason.trim()}`, () => run(fin.recommend(qid, reason.trim()), 'Recommendation recorded', () => setReason('')));
  };
  const v = validatePoLines(lines);
  const createPo = () => {
    if (!poSup) { setErr('Choose the supplier for this order.'); return; }
    if (expected.trim() && !isIsoDate(expected.trim())) { setErr('Write the expected delivery date as YYYY-MM-DD.'); return; }
    if (v.errors.length) { setErr(v.errors[0]); return; }
    confirmAction('Create purchase order?', `${supplier?.name ?? 'Supplier'}: ${ugx(v.subtotal)} before VAT`, () => {
      setBusy(true); setErr(null); setOk(null);
      fin.createPo(d.id, poSup, v.items, expected.trim() || null).then((pid) => router.navigate(`/finance/procurement/po/${pid}` as never)).catch((e) => setErr(e.message)).finally(() => setBusy(false));
    }, 'Create');
  };

  return (
    <Screen scroll>
      <Title sub={`${d.location_name} · estimated ${ugx(d.estimated_total)}`}>{d.number}</Title>
      <Row style={{ gap: 6, marginBottom: 12 }}><StatusBadge status={d.status} /></Row>
      <Text style={{ color: C.ink, fontWeight: '700', marginBottom: 12 }}>{d.purpose}</Text>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Approved items</SectionTitle>
        {d.items.map((i) => (
          <View key={i.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ color: C.ink, fontWeight: '600' }}>{i.description}</Text>
            <Text style={{ color: C.soft }}>{i.quantity} approved at {ugx(i.unit_price)} · ordered {i.ordered} · <Text style={{ color: remainingQty(i) > 0 ? C.warn : C.good, fontWeight: '700' }}>{remainingQty(i)} left</Text></Text>
          </View>
        ))}
      </Card>

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Quotations</SectionTitle>
        {d.quotations.length === 0 && <Text style={{ color: C.soft }}>No quotations yet. Add at least two to compare.</Text>}
        {d.quotations.length > 0 && canQuote && open && <Field label="Why recommend a supplier? (needed to recommend)" value={reason} onChangeText={setReason} />}
        {d.quotations.map((q) => (
          <View key={q.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', color: C.ink, flex: 1 }}>{q.supplier}</Text>
              <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(q.amount)}</Text>
            </Row>
            <Text style={{ color: C.soft, fontSize: 12 }}>{q.quote_number ? `Quote ${q.quote_number} · ` : ''}{q.amount === lowest ? 'Lowest · ' : ''}{d.estimated_total > 0 ? `${Math.round((q.amount / d.estimated_total - 1) * 100)}% vs estimate` : ''}{q.valid_until ? ` · valid to ${q.valid_until}` : ''}</Text>
            {!!q.note && <Text style={{ color: C.soft, marginTop: 2 }}>{q.note}</Text>}
            <Row style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              {q.recommended && <Badge label="Recommended" fg={C.good} bg={C.goodSoft} />}
              {canQuote && open && !q.recommended && <Btn small kind="soft" label="Recommend" disabled={busy} onPress={() => recommend(q.id, q.supplier)} />}
              {officer && open && <Btn small kind="soft" label="Order from them" onPress={() => setPoSup(q.supplier_id)} />}
            </Row>
          </View>
        ))}
        {canQuote && open && (
          <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 }}>
            <Text style={{ fontWeight: '700', color: C.ink, marginBottom: 6 }}>Add a quotation</Text>
            <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>{sups.map((s) => <Chip key={s.id} label={s.name} active={qSup === s.id} onPress={() => setQSup(s.id)} />)}</Row>
            <Field label="Quote number (optional)" value={qNo} onChangeText={setQNo} />
            <Field label="Quoted amount (UGX)" value={qAmt} onChangeText={setQAmt} keyboardType="decimal-pad" />
            <DateField allowClear label="Valid until (optional)" value={qUntil} onChangeText={setQUntil} autoCapitalize="none" />
            <Field label="Note (optional)" value={qNote} onChangeText={setQNote} />
            <Btn small icon="add" label="Save quotation" loading={busy} onPress={addQuote} />
          </View>
        )}
      </Card>

      {officer && open && lines.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>New purchase order</SectionTitle>
          <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Supplier</Text>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{sups.map((s) => <Chip key={s.id} label={s.name} active={poSup === s.id} onPress={() => setPoSup(s.id)} />)}</Row>
          {lines.map((l, i) => (
            <View key={l.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
              <Text style={{ color: C.ink, fontWeight: '600' }}>{l.description} <Text style={{ color: C.soft, fontWeight: '400' }}>({l.remaining} left)</Text></Text>
              <Row style={{ gap: 8 }}>
                <View style={{ flex: 1 }}><Field label="Quantity" value={l.quantity} onChangeText={(t) => setLines((xs) => xs.map((x, k) => (k === i ? { ...x, quantity: t } : x)))} keyboardType="decimal-pad" /></View>
                <View style={{ flex: 2 }}><Field label="Unit price (UGX)" value={l.unit_price} onChangeText={(t) => setLines((xs) => xs.map((x, k) => (k === i ? { ...x, unit_price: t } : x)))} keyboardType="decimal-pad" /></View>
              </Row>
            </View>
          ))}
          <DateField allowClear label="Expected delivery (optional)" value={expected} onChangeText={setExpected} autoCapitalize="none" />
          <KV k="Order value before VAT" v={ugx(v.subtotal)} bold />
          {supplier?.vat_registered && <Text style={{ color: C.soft, fontSize: 12 }}>VAT is added automatically because this supplier is VAT registered.</Text>}
          <View style={{ marginTop: 10 }}><Btn icon="checkmark-circle" label="Create purchase order" loading={busy} onPress={createPo} /></View>
        </Card>
      )}

      {d.orders.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Purchase orders</SectionTitle>
          {d.orders.map((o) => { const c = toneColors(poTone(o.status)); return (
            <Row key={o.id} style={{ justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
              <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.brand }} onPress={() => router.navigate(`/finance/procurement/po/${o.id}` as never)}>{o.number}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{o.supplier} · {ugx(o.total)}</Text></View>
              <Badge label={PO_LABEL[o.status]} fg={c.fg} bg={c.bg} />
            </Row>); })}
        </Card>
      )}
    </Screen>
  );
}
