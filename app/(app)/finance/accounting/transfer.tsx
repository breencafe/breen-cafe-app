import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { TransferRow } from '@/lib/financeTypes';
import { validateTransfer } from '@/lib/financeIntegration';
import { parseAmount } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, Empty, ErrorBanner, DateField, Field, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

export default function Transfers() {
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const mine = useMemo(() => locations.filter((l) => me?.branches.includes(l.id)), [locations, me]);
  const [rows, setRows] = useState<TransferRow[] | null>(null); const [from, setFrom] = useState<number | null>(null); const [to, setTo] = useState<number | null>(null);
  const [amount, setAmount] = useState(''); const [desc, setDesc] = useState(''); const [date, setDate] = useState(ymd(new Date()));
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { fin.transfers().then((r) => setRows(r.rows)).catch((e) => setErr(e.message)); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  const canRecord = me.role === 'accountant';

  const save = () => {
    const errs = validateTransfer({ from, to, amount, description: desc }); if (errs.length) { setErr(errs[0]); return; }
    confirmAction('Record this transfer?', `${ugx(parseAmount(amount) ?? 0)} of stock from ${locations.find((l) => l.id === from)?.name} to ${locations.find((l) => l.id === to)?.name}. Two journals are posted, one in each branch. Mistakes are corrected by reversing them.`, () => {
      setBusy(true); setErr(null); setOk(null);
      fin.transfer({ from_location_id: from, to_location_id: to, amount: parseAmount(amount), transfer_date: date, description: desc.trim() }).then(() => { setOk('Transfer recorded'); setAmount(''); setDesc(''); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false));
    }, 'Record');
  };

  return (
    <Screen scroll>
      <Title sub="Stock moved between branches is recorded by value, so each branch's books stay right and the clearing account nets to zero.">Inter-branch transfers</Title>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      {canRecord && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>New transfer</SectionTitle>
          <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>From</Text>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{mine.map((l) => <Chip key={l.id} label={l.name} active={from === l.id} onPress={() => setFrom(l.id)} />)}</Row>
          <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>To</Text>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{mine.map((l) => <Chip key={l.id} label={l.name} active={to === l.id} onPress={() => setTo(l.id)} />)}</Row>
          <Field label="Value of the stock moved (UGX)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          <Field label="What was moved" value={desc} onChangeText={setDesc} />
          <DateField label="Date" value={date} onChangeText={setDate} autoCapitalize="none" />
          {mine.length < 2 && <Text style={{ color: C.warn, marginBottom: 8 }}>You need access to at least two branches to record a transfer.</Text>}
          <Btn icon="swap-horizontal" label="Record transfer" loading={busy} onPress={save} />
        </Card>)}
      {rows && rows.length === 0 && <Card><Empty icon="swap-horizontal-outline" text="No transfers yet." /></Card>}
      {rows?.map((t) => (
        <Card key={t.id} style={{ marginBottom: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.brandDark }}>{t.number} · {t.transfer_date}</Text><Text style={{ color: C.ink }}>{t.from_branch} → {t.to_branch}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{t.description}</Text></View>
            <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(t.amount)}</Text>
          </Row>
        </Card>))}
    </Screen>
  );
}
