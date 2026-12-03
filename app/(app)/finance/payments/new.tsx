import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { fin } from '@/lib/financeApi';
import type { BankAccount, InvoiceDetail, PayMethod } from '@/lib/financeTypes';
import { ACCOUNT_KIND_FOR, METHOD_LABEL, validateVoucher } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, Field, KV, Row, Screen, Title } from '@/components/ui';

const METHODS: PayMethod[] = ['bank', 'mtn_momo', 'airtel_money', 'cash', 'card', 'other'];

export default function NewVoucher() {
  const { invoice } = useLocalSearchParams<{ invoice?: string }>(); const router = useRouter();
  const [inv, setInv] = useState<InvoiceDetail | null>(null); const [accts, setAccts] = useState<BankAccount[]>([]);
  const [amount, setAmount] = useState(''); const [method, setMethod] = useState<PayMethod | null>(null); const [acct, setAcct] = useState<string | null>(null); const [who, setWho] = useState('');
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!invoice) return;
    fin.invoiceGet(invoice).then((d) => { setInv(d); const reserved = d.vouchers.filter((v) => v.status === 'pending_approval' || v.status === 'approved').reduce((s, v) => s + v.amount, 0); setAmount(String(Math.max(0, d.balance - reserved))); return fin.bankAccounts(d.location_id); })
      .then(setAccts).catch((e) => setErr(e.message));
  }, [invoice]);
  if (!inv) return <Screen scroll>{err ? <ErrorBanner text={err} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const reserved = inv.vouchers.filter((v) => v.status === 'pending_approval' || v.status === 'approved').reduce((s, v) => s + v.amount, 0);
  const available = Math.max(0, inv.balance - reserved);
  const usable = accts.filter((a) => a.active && (!method || ACCOUNT_KIND_FOR[method].includes(a.kind)));
  const save = async () => {
    const v = validateVoucher({ amount, method, bank_account_id: acct }, available);
    if (v.errors.length) { setErr(v.errors[0]); return; }
    setBusy(true); setErr(null);
    try { const id = await fin.createVoucher({ supplier_invoice_id: inv.id, amount: v.amount, method, bank_account_id: acct, beneficiary: who }); router.replace(`/finance/payments/${id}` as never); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not prepare the voucher'); } finally { setBusy(false); }
  };

  return (
    <Screen scroll>
      <Title sub="The Owner/CEO must approve it before anyone can pay.">Prepare payment</Title>
      {err && <ErrorBanner text={err} />}
      <Card style={{ marginBottom: 12 }}>
        <KV k="Invoice" v={`${inv.invoice_number} · ${inv.supplier}`} /><KV k="Balance owing" v={ugx(inv.balance)} />
        {reserved > 0 && <KV k="Already in other vouchers" v={ugx(reserved)} />}<KV k="Available to pay" v={ugx(available)} bold />
      </Card>
      <Card style={{ marginBottom: 12 }}>
        <Field label="Amount to pay now (UGX). A part payment is fine." value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>How will it be paid?</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>{METHODS.map((m) => <Chip key={m} label={METHOD_LABEL[m]} active={method === m} onPress={() => { setMethod(m); setAcct(null); }} />)}</Row>
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Paid from</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>{usable.map((a) => <Chip key={a.id} label={a.name} active={acct === a.id} onPress={() => setAcct(a.id)} />)}</Row>
        {method && usable.length === 0 && <Text style={{ color: C.warn, marginBottom: 8 }}>This branch has no suitable account for {METHOD_LABEL[method]}. Add one under Payments, Accounts.</Text>}
        <Field label={`Beneficiary (empty = ${inv.supplier})`} value={who} onChangeText={setWho} />
      </Card>
      <Row style={{ gap: 8, marginBottom: 24 }}><Btn icon="send" label="Send for CEO approval" loading={busy} onPress={save} /><Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} /></Row>
    </Screen>
  );
}
