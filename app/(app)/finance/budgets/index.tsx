import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { BudgetRow } from '@/lib/financeTypes';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Field, Row, Screen, Title } from '@/components/ui';

const TONE = { draft: { fg: C.soft, bg: C.mute, label: 'Draft' }, active: { fg: C.good, bg: C.goodSoft, label: 'Active' }, closed: { fg: C.bad, bg: C.badSoft, label: 'Closed' } };

export default function Budgets() {
  const { locations } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const [year, setYear] = useState(String(new Date().getFullYear())); const [branch, setBranch] = useState<number | null>(null);
  const [rows, setRows] = useState<BudgetRow[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  const load = useCallback(() => {
    const y = Number(year); if (!Number.isInteger(y) || y < 2000 || y > 2100) { setErr('Enter a year such as 2026.'); return; }
    setErr(null); fin.budgets(y, branch).then(setRows).catch((e) => setErr(e.message));
  }, [year, branch]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const canManage = !!me && (me.is_ceo || me.role === 'accountant');

  return (
    <Screen scroll>
      <Title sub="Budgets by year, branch, department and expense category" right={canManage ? <Btn small icon="add" label="New" onPress={() => router.navigate(`/finance/budgets/new?year=${year}` as never)} /> : undefined}>Budgets</Title>
      <Field label="Financial year" value={year} onChangeText={setYear} keyboardType="number-pad" />
      {myBranches.length > 1 && <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}><Chip label="All branches" active={branch === null} onPress={() => setBranch(null)} />{myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => setBranch(l.id)} />)}</Row>}
      {err && <ErrorBanner text={err} onRetry={load} />}
      {rows && rows.length === 0 && !err && <Card><Empty icon="pie-chart-outline" text={`No budgets for ${year} yet.`} action={canManage ? <Btn label="Create a budget" icon="add" onPress={() => router.navigate(`/finance/budgets/new?year=${year}` as never)} /> : undefined} /></Card>}
      {rows?.map((b) => { const t = TONE[b.status]; return (
        <Card key={b.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/budgets/${b.id}` as never)}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.ink }}>{b.name}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{b.branch} · {b.lines} line{b.lines === 1 ? '' : 's'}</Text></View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}><Text style={{ fontWeight: '800', color: C.ink }}>{ugx(b.budget)}</Text><Badge label={t.label} fg={t.fg} bg={t.bg} /></View>
          </Row>
        </Card>); })}
    </Screen>
  );
}
