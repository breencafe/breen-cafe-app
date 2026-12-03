import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { fin } from '@/lib/financeApi';
import { parseAmount } from '@/lib/financeUi';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, Field, Row, Screen, Title } from '@/components/ui';

export default function SupplierForm() {
  const { id } = useLocalSearchParams<{ id?: string }>(); const router = useRouter();
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', tin: '', bank_name: '', bank_account: '', terms: '30', notes: '' });
  const [vat, setVat] = useState(false); const [active, setActive] = useState(true);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!id) return;
    fin.suppliers({ limit: 100 }).then((r) => {
      const s = r.rows.find((x) => String(x.id) === id); if (!s) { setErr('Supplier not found'); return; }
      setF({ name: s.name, phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '', tin: s.tin ?? '', bank_name: s.bank_name ?? '', bank_account: s.bank_account ?? '', terms: String(s.payment_terms_days), notes: s.notes ?? '' });
      setVat(s.vat_registered); setActive(s.active);
    }).catch((e) => setErr(e.message));
  }, [id]);

  const save = async () => {
    const terms = parseAmount(f.terms);
    if (!f.name.trim()) { setErr('Enter the supplier’s name.'); return; }
    if (terms === null || !Number.isInteger(terms)) { setErr('Payment terms must be a whole number of days.'); return; }
    setBusy(true); setErr(null);
    try {
      await fin.saveSupplier({ id: id ? Number(id) : null, name: f.name, phone: f.phone, email: f.email, address: f.address, tin: f.tin, bank_name: f.bank_name, bank_account: f.bank_account,
        payment_terms_days: terms, vat_registered: vat, active, notes: f.notes });
      router.back();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save'); } finally { setBusy(false); }
  };

  return (
    <Screen scroll>
      <Title>{id ? 'Edit supplier' : 'New supplier'}</Title>
      {err && <ErrorBanner text={err} />}
      <Card style={{ marginBottom: 12 }}>
        <Field label="Name" value={f.name} onChangeText={set('name')} />
        <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        <Field label="Email" value={f.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" />
        <Field label="Address" value={f.address} onChangeText={set('address')} />
        <Field label="Tax number (TIN)" value={f.tin} onChangeText={set('tin')} />
        <Field label="Bank name" value={f.bank_name} onChangeText={set('bank_name')} />
        <Field label="Bank or mobile money account" value={f.bank_account} onChangeText={set('bank_account')} />
        <Field label="Payment terms (days)" value={f.terms} onChangeText={set('terms')} keyboardType="number-pad" />
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Charges VAT?</Text>
        <Row style={{ gap: 6, marginBottom: 12 }}><Chip label="Yes, VAT registered" active={vat} onPress={() => setVat(true)} /><Chip label="No" active={!vat} onPress={() => setVat(false)} /></Row>
        {!!id && (<><Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Status</Text><Row style={{ gap: 6, marginBottom: 12 }}><Chip label="Active" active={active} onPress={() => setActive(true)} /><Chip label="Inactive" active={!active} onPress={() => setActive(false)} /></Row></>)}
        <Field label="Notes" value={f.notes} onChangeText={set('notes')} multiline style={{ minHeight: 60 }} />
      </Card>
      <Row style={{ gap: 8, marginBottom: 24 }}><Btn icon="save" label="Save supplier" loading={busy} onPress={save} /><Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} /></Row>
    </Screen>
  );
}
