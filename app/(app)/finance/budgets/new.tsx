import React, { useMemo, useState } from 'react';
import { Text } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, Field, Row, Screen, Title } from '@/components/ui';

export default function NewBudget() {
  const { year: y } = useLocalSearchParams<{ year?: string }>(); const router = useRouter();
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const mine = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  const [year, setYear] = useState(y ?? String(new Date().getFullYear())); const [loc, setLoc] = useState<number | null>(mine.length === 1 ? mine[0].id : null); const [name, setName] = useState('Operating budget');
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!loc) { setErr('Choose the branch.'); return; }
    setBusy(true); setErr(null);
    try { const id = await fin.saveBudget({ financial_year: Number(year), location_id: loc, name }); router.replace(`/finance/budgets/${id}` as never); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save'); } finally { setBusy(false); }
  };
  return (
    <Screen scroll>
      <Title sub="You add the lines on the next screen, then activate it.">New budget</Title>
      {err && <ErrorBanner text={err} />}
      <Card style={{ marginBottom: 12 }}>
        <Field label="Financial year" value={year} onChangeText={setYear} keyboardType="number-pad" />
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Branch</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>{mine.map((l) => <Chip key={l.id} label={l.name} active={loc === l.id} onPress={() => setLoc(l.id)} />)}</Row>
        <Field label="Name" value={name} onChangeText={setName} />
      </Card>
      <Row style={{ gap: 8, marginBottom: 24 }}><Btn icon="save" label="Create budget" loading={busy} onPress={save} /><Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} /></Row>
    </Screen>
  );
}
