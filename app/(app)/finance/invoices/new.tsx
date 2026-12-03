import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { PoRow, SupplierRow } from '@/lib/financeTypes';
import { InvoiceForm, estimateVat, parseAmount, validateInvoice } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, DateField, Field, KV, Row, Screen, Title } from '@/components/ui';

export default function RegisterInvoice() {
  const { po } = useLocalSearchParams<{ po?: string }>(); const router = useRouter();
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const myBranches = useMemo(() => locations.filter((l) => me?.branches.includes(l.id)), [locations, me]);
  const [f, setF] = useState<InvoiceForm>({ supplier_id: null, location_id: null, invoice_number: '', invoice_date: '', due_date: '', subtotal: '', vat_amount: '' });
  const [sups, setSups] = useState<SupplierRow[]>([]); const [orders, setOrders] = useState<PoRow[]>([]); const [poId, setPoId] = useState<string | null>(po ?? null);
  const [vatRate, setVatRate] = useState(18); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (p: Partial<InvoiceForm>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => { fin.suppliers({ active: true, limit: 100 }).then((r) => setSups(r.rows)).catch((e) => setErr(e.message)); fin.settings().then((s) => setVatRate(Number(s.vat_rate_pct) || 18)).catch(() => {}); }, []);
  useEffect(() => { if (!f.location_id && myBranches.length === 1) set({ location_id: myBranches[0].id }); }, [f.location_id, myBranches]);
  useEffect(() => { fin.poList({ statuses: ['issued', 'partially_received', 'received', 'closed'], limit: 100 }).then((r) => setOrders(r.rows)).catch(() => {}); }, []);
  // a linked order fixes the supplier and branch
  useEffect(() => { const o = orders.find((x) => x.id === poId); if (o) { const s = sups.find((x) => x.name === o.supplier); set({ location_id: o.location_id, supplier_id: s?.id ?? f.supplier_id }); } }, [poId, orders, sups]);

  const supplier = sups.find((s) => s.id === f.supplier_id);
  const sub = parseAmount(f.subtotal) ?? 0;
  const linkable = orders.filter((o) => (!f.location_id || o.location_id === f.location_id) && (!supplier || o.supplier === supplier.name));
  const v = validateInvoice(f);

  const save = async () => {
    if (v.errors.length) { setErr(v.errors[0]); return; }
    setBusy(true); setErr(null);
    try {
      const id = await fin.registerInvoice({ supplier_id: f.supplier_id, location_id: f.location_id, purchase_order_id: poId, invoice_number: f.invoice_number.trim(), invoice_date: f.invoice_date.trim(),
        due_date: f.due_date.trim() || null, subtotal: v.subtotal, vat_amount: v.vat });
      router.replace(`/finance/invoices/${id}` as never);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not register the invoice'); } finally { setBusy(false); }
  };

  return (
    <Screen scroll>
      <Title sub="Duplicate invoice numbers from the same supplier are refused.">Register supplier invoice</Title>
      {err && <ErrorBanner text={err} />}
      <Card style={{ marginBottom: 12 }}>
        {myBranches.length > 1 && !poId && (<View style={{ marginBottom: 10 }}><Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Branch</Text><Row style={{ flexWrap: 'wrap', gap: 6 }}>{myBranches.map((b) => <Chip key={b.id} label={b.name} active={f.location_id === b.id} onPress={() => set({ location_id: b.id })} />)}</Row></View>)}
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Supplier</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{sups.map((s) => <Chip key={s.id} label={s.name} active={f.supplier_id === s.id} onPress={() => { set({ supplier_id: s.id }); if (poId && orders.find((o) => o.id === poId)?.supplier !== s.name) setPoId(null); }} />)}</Row>
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Purchase order (links the invoice for matching)</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          <Chip label="None" active={!poId} onPress={() => setPoId(null)} />
          {linkable.map((o) => <Chip key={o.id} label={o.number} active={poId === o.id} onPress={() => setPoId(o.id)} />)}
        </Row>
        {!poId && <Text style={{ color: C.warn, marginBottom: 8 }}>Without a purchase order the invoice cannot be matched. You will have to resolve it with a written reason before it can be paid.</Text>}
        <Field label="Supplier’s invoice number" value={f.invoice_number} onChangeText={(t) => set({ invoice_number: t })} autoCapitalize="characters" />
        <DateField label="Invoice date" value={f.invoice_date} onChangeText={(t) => set({ invoice_date: t })} autoCapitalize="none" />
        <DateField allowClear label={`Due date ( empty = ${supplier?.payment_terms_days ?? 30} days after the invoice date)`} value={f.due_date} onChangeText={(t) => set({ due_date: t })} autoCapitalize="none" />
        <Field label="Amount before VAT (UGX)" value={f.subtotal} onChangeText={(t) => set({ subtotal: t })} keyboardType="decimal-pad" />
        <Field label="VAT on the invoice (UGX, empty = none)" value={f.vat_amount} onChangeText={(t) => set({ vat_amount: t })} keyboardType="decimal-pad" />
        {supplier?.vat_registered && sub > 0 && <View style={{ marginBottom: 8 }}><Btn small kind="soft" label={`Use ${vatRate}% VAT: ${ugx(estimateVat(sub, true, vatRate))}`} onPress={() => set({ vat_amount: String(estimateVat(sub, true, vatRate)) })} /></View>}
        <KV k="Invoice total" v={ugx(v.total)} bold />
      </Card>
      <Text style={{ color: C.soft, marginBottom: 12 }}>You can attach the scanned invoice or PDF on the next screen.</Text>
      <Row style={{ gap: 8, marginBottom: 24 }}><Btn icon="save" label="Register invoice" loading={busy} onPress={save} /><Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} /></Row>
    </Screen>
  );
}
