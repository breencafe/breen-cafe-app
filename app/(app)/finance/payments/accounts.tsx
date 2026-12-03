import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { BankAccount } from '@/lib/financeTypes';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Field, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

const KINDS: { key: BankAccount['kind']; label: string }[] = [{ key: 'bank', label: 'Bank' }, { key: 'mobile_money', label: 'Mobile money' }, { key: 'cash', label: 'Cash' }];

export default function PaymentAccounts() {
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const [rows, setRows] = useState<BankAccount[] | null>(null); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const [loc, setLoc] = useState<number | null>(null); const [kind, setKind] = useState<BankAccount['kind']>('bank'); const [name, setName] = useState(''); const [no, setNo] = useState(''); const [busy, setBusy] = useState(false);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  const load = useCallback(() => { setErr(null); fin.bankAccounts().then(setRows).catch((e) => setErr(e.message)); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const add = async () => {
    const l = loc ?? (myBranches.length === 1 ? myBranches[0].id : null);
    if (!l) { setErr('Choose the branch.'); return; }
    if (!name.trim()) { setErr('Name the account, for example "Stanbic main" or "MTN MoMo till".'); return; }
    setBusy(true); setErr(null); setOk(null);
    try { await fin.saveBankAccount({ location_id: l, kind, name, account_number: no }); setOk('Account added'); setName(''); setNo(''); load(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not add the account'); } finally { setBusy(false); }
  };
  const toggle = (a: BankAccount) => fin.saveBankAccount({ id: a.id, name: a.name, kind: a.kind, active: !a.active }).then(load).catch((e) => setErr(e.message));

  return (
    <Screen scroll>
      <Title sub="Where payments leave from: bank accounts, mobile money wallets and cash boxes, branch by branch.">Payment accounts</Title>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      {rows && rows.length === 0 && <Card style={{ marginBottom: 12 }}><Empty icon="wallet-outline" text="No accounts yet. Add at least one before preparing a payment." /></Card>}
      {rows?.map((a) => (
        <Card key={a.id} style={{ marginBottom: 8, opacity: a.active ? 1 : 0.6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.ink }}>{a.name}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{a.location_name}{a.account_number ? ` · ${a.account_number}` : ''}</Text></View>
            <Badge label={KINDS.find((k) => k.key === a.kind)?.label ?? a.kind} fg={C.brand} bg={C.brandSoft} />
          </Row>
          <View style={{ marginTop: 8 }}><Btn small kind="ghost" label={a.active ? 'Deactivate' : 'Activate'} onPress={() => toggle(a)} /></View>
        </Card>
      ))}
      <Card style={{ marginTop: 6, marginBottom: 24 }}>
        <SectionTitle>Add an account</SectionTitle>
        {myBranches.length > 1 && <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{myBranches.map((b) => <Chip key={b.id} label={b.name} active={loc === b.id} onPress={() => setLoc(b.id)} />)}</Row>}
        <Row style={{ gap: 6, marginBottom: 10 }}>{KINDS.map((k) => <Chip key={k.key} label={k.label} active={kind === k.key} onPress={() => setKind(k.key)} />)}</Row>
        <Field label="Name" value={name} onChangeText={setName} />
        <Field label="Account or wallet number (optional)" value={no} onChangeText={setNo} />
        <Btn icon="add" label="Add account" loading={busy} onPress={add} />
      </Card>
    </Screen>
  );
}
