import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { fin } from '@/lib/financeApi';
import type { BankAccount } from '@/lib/financeTypes';
import { C } from '@/lib/theme';
import { Badge, Card, Empty, ErrorBanner, Row, Screen, Title } from '@/components/ui';

export default function BankHome() {
  const router = useRouter();
  const [rows, setRows] = useState<BankAccount[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { setErr(null); fin.bankAccounts().then(setRows).catch((e) => setErr(e.message)); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  return (
    <Screen scroll>
      <Title sub="Match the bank or mobile money statement to the books, account by account.">Bank reconciliation</Title>
      {err && <ErrorBanner text={err} onRetry={load} />}
      {rows && rows.length === 0 && <Card><Empty icon="business-outline" text="No payment accounts yet. The Accountant adds them under Payments, Accounts." /></Card>}
      {rows?.filter((a) => a.active).map((a) => (
        <Card key={a.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/accounting/bank/${a.id}` as never)}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.ink }}>{a.name}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{a.location_name}{a.account_number ? ` · ${a.account_number}` : ''}</Text></View>
            <Badge label={a.kind === 'mobile_money' ? 'Mobile money' : a.kind === 'bank' ? 'Bank' : 'Cash'} fg={C.brand} bg={C.brandSoft} />
          </Row>
        </Card>))}
    </Screen>
  );
}
