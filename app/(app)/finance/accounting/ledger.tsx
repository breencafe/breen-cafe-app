import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { fin } from '@/lib/financeApi';
import type { Ledger } from '@/lib/financeTypes';
import { isIsoDate, onNormalSide } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Btn, Card, Empty, ErrorBanner, DateField, Field, Row, Screen, Title } from '@/components/ui';

export default function LedgerScreen() {
  const { account } = useLocalSearchParams<{ account: string }>(); const router = useRouter();
  const now = new Date();
  const [from, setFrom] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`); const [to, setTo] = useState(ymd(now));
  const [d, setD] = useState<Ledger | null>(null); const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!account) return;
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) { setErr('Enter a valid date range (YYYY-MM-DD).'); return; }
    setErr(null); fin.ledger(account, from, to).then(setD).catch((e) => setErr(e.message));
  }, [account, from, to]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const side = d?.account.normal_balance ?? 'debit';
  const shown = (n: number) => ugx(onNormalSide(n, side));
  const closing = d ? (d.rows.length ? d.rows[d.rows.length - 1].balance : d.opening) : 0;

  return (
    <Screen scroll>
      <Title sub="General ledger">{d ? `${d.account.code}  ${d.account.name}` : 'Account ledger'}</Title>
      <Row style={{ gap: 8 }}>
        <View style={{ flex: 1 }}><DateField label="From" value={from} onChangeText={setFrom} autoCapitalize="none" /></View>
        <View style={{ flex: 1 }}><DateField label="To" value={to} onChangeText={setTo} autoCapitalize="none" /></View>
      </Row>
      {err && <ErrorBanner text={err} onRetry={load} />}
      {d && (
        <>
          <Card style={{ marginBottom: 10 }}>
            <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: C.soft }}>Opening balance</Text><Text style={{ fontWeight: '800', color: C.ink }}>{shown(d.opening)}</Text></Row>
            <Row style={{ justifyContent: 'space-between', marginTop: 4 }}><Text style={{ color: C.soft }}>Closing balance</Text><Text style={{ fontWeight: '800', color: C.ink }}>{shown(closing)}</Text></Row>
            <Text style={{ color: C.faint, fontSize: 11, marginTop: 4 }}>Balances are shown on the {side} side, where this account normally sits.</Text>
          </Card>
          {d.rows.length === 0 && <Card><Empty icon="book-outline" text="No postings in this period." /></Card>}
          {d.rows.map((r, i) => (
            <Card key={`${r.entry_id}-${i}`} style={{ marginBottom: 6 }} onPress={() => router.navigate(`/finance/accounting/journals/${r.entry_id}` as never)}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.brandDark }}>{r.number} · {r.date}</Text><Text style={{ color: C.soft, fontSize: 12 }} numberOfLines={2}>{r.description || r.reference}</Text></View>
                <View style={{ alignItems: 'flex-end' }}><Text style={{ fontWeight: '800', color: C.ink }}>{r.debit > 0 ? `Dr ${ugx(r.debit)}` : `Cr ${ugx(r.credit)}`}</Text><Text style={{ color: C.soft, fontSize: 12 }}>bal {shown(r.balance)}</Text></View>
              </Row>
            </Card>))}
        </>
      )}
      <View style={{ marginTop: 8, marginBottom: 24 }}><Btn kind="ghost" label="Back" onPress={() => router.back()} /></View>
    </Screen>
  );
}
