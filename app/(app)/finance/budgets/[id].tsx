import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { AccountPicker } from '@/components/finance/AccountPicker';
import { UseBar } from '@/components/finance/bits';
import { fin } from '@/lib/financeApi';
import type { AccountRow, BudgetRow, BvaRow, Lookups } from '@/lib/financeTypes';
import { parseAmount } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

export default function BudgetDetail() {
  const { id } = useLocalSearchParams<{ id: string }>(); const { me } = useFinanceAccess();
  const [b, setB] = useState<BudgetRow | null>(null); const [lines, setLines] = useState<BvaRow[]>([]); const [lk, setLk] = useState<Lookups | null>(null); const [accts, setAccts] = useState<AccountRow[]>([]);
  const [edit, setEdit] = useState<string | 'new' | null>(null); const [dept, setDept] = useState<string | null>(null); const [cat, setCat] = useState<string | null>(null); const [acc, setAcc] = useState<string | null>(null);
  const [amount, setAmount] = useState(''); const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) return; setErr(null);
    fin.budgets().then((all) => { const r = all.find((x) => x.id === id); if (!r) { setErr('Budget not found'); return; } setB(r); fin.budgetVsActual(r.financial_year, r.location_id, id).then(setLines).catch((e) => setErr(e.message)); fin.lookups(r.location_id).then(setLk).catch(() => {}); }).catch((e) => setErr(e.message));
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { fin.accounts().then(setAccts).catch(() => {}); }, []);
  if (!me) return null;
  if (!b) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const canManage = me.is_ceo || (me.role === 'accountant' && me.branches.includes(b.location_id));
  const draft = b.status === 'draft'; const closed = b.status === 'closed';
  const total = lines.reduce((s, l) => s + l.revised_amount, 0); const used = lines.reduce((s, l) => s + l.actual, 0); const com = lines.reduce((s, l) => s + l.committed, 0);
  const run = (p: Promise<unknown>, msg: string, then?: () => void) => { setBusy(true); setErr(null); setOk(null); p.then(() => { setOk(msg); then?.(); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); };
  const startEdit = (l: BvaRow | null) => {
    setEdit(l ? l.id : 'new'); setNote(''); setAmount(l ? String(l.revised_amount) : '');
    const d = lk?.departments.find((x) => x.name === l?.department)?.id ?? null; const c = lk?.categories.find((x) => x.name === l?.category)?.id ?? null;
    setDept(d); setCat(c); setAcc(l?.account_code ? (accts.find((a) => a.code === l.account_code)?.id ?? null) : null);
  };
  const saveLine = () => {
    const a = parseAmount(amount); if (a === null) { setErr('Enter the amount.'); return; }
    run(fin.saveBudgetLine({ id: edit === 'new' ? null : edit, budget_id: b.id, department_id: dept, expense_category_id: cat, account_id: acc, amount: a, note }), 'Saved', () => setEdit(null));
  };
  const setStatus = (status: 'active' | 'closed') => confirmAction(status === 'active' ? 'Activate this budget?' : 'Close this budget?',
    status === 'active' ? 'Requisitions can then be checked against it. From now on a line can only be revised, with a written reason.' : 'No further changes can be made to a closed budget.',
    () => run(fin.saveBudget({ id: b.id, name: b.name, status }), status === 'active' ? 'Budget activated' : 'Budget closed'), status === 'active' ? 'Activate' : 'Close');

  return (
    <Screen scroll>
      <Title sub={`${b.branch} · ${b.financial_year}`}>{b.name}</Title>
      <Row style={{ gap: 6, marginBottom: 12 }}><Badge label={draft ? 'Draft' : closed ? 'Closed' : 'Active'} fg={draft ? C.soft : closed ? C.bad : C.good} bg={draft ? C.mute : closed ? C.badSoft : C.goodSoft} /></Row>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      <Card style={{ marginBottom: 12 }}>
        <KV k="Budget (revised)" v={ugx(total)} /><KV k="Committed (approved, unpaid)" v={ugx(com)} /><KV k="Spent" v={ugx(used)} /><KV k="Available" v={ugx(total - com - used)} bold color={total - com - used < 0 ? C.bad : undefined} />
        <View style={{ height: 8 }} /><UseBar used={used} committed={com} budget={total} />
      </Card>
      {canManage && !closed && (
        <Row style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <Btn small icon="add" label="Add line" disabled={busy || !draft} onPress={() => startEdit(null)} />
          {draft && <Btn small kind="good" icon="checkmark-circle" label="Activate" disabled={busy || lines.length === 0} onPress={() => setStatus('active')} />}
          {!draft && <Btn small kind="danger" label="Close budget" disabled={busy} onPress={() => setStatus('closed')} />}
        </Row>
      )}
      {lines.length === 0 && <Card><Text style={{ color: C.soft }}>No lines yet. Add a line for each department, expense category or account you want to control.</Text></Card>}
      {lines.map((l) => (
        <Card key={l.id} style={{ marginBottom: 8 }}>
          <Text style={{ fontWeight: '800', color: C.ink }}>{[l.department, l.category, l.account_name].filter(Boolean).join(' / ') || 'Budget line'}</Text>
          <Text style={{ color: C.soft, fontSize: 12, marginBottom: 6 }}>{l.revised_amount !== l.original_amount ? `Revised from ${ugx(l.original_amount)}` : 'Original amount'}{l.note ? ` · ${l.note}` : ''}</Text>
          <UseBar used={l.actual} committed={l.committed} budget={l.revised_amount} />
          <Row style={{ justifyContent: 'space-between', marginTop: 6 }}><Text style={{ color: C.ink, fontWeight: '700' }}>{ugx(l.revised_amount)}</Text><Text style={{ color: l.available < 0 ? C.bad : C.soft }}>{ugx(l.available)} left · {l.pct_used}% used</Text></Row>
          {canManage && !closed && <Row style={{ gap: 8, marginTop: 8 }}><Btn small kind="soft" label={draft ? 'Edit' : 'Revise'} disabled={busy} onPress={() => startEdit(l)} />{draft && <Btn small kind="ghost" icon="trash" label="Remove" disabled={busy} onPress={() => confirmAction('Remove this line?', 'It is not used by any requisition.', () => run(fin.deleteBudgetLine(l.id), 'Removed'))} />}</Row>}
        </Card>))}

      {edit && lk && (
        <Card style={{ marginBottom: 24 }}>
          <SectionTitle>{edit === 'new' ? 'New budget line' : draft ? 'Edit line' : 'Revise line'}</SectionTitle>
          {(draft || edit === 'new') && (
            <>
              <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Department</Text>
              <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}><Chip label="None" active={dept === null} onPress={() => setDept(null)} />{lk.departments.map((d) => <Chip key={d.id} label={d.name} active={dept === d.id} onPress={() => setDept(d.id)} />)}</Row>
              <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Expense category</Text>
              <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}><Chip label="None" active={cat === null} onPress={() => setCat(null)} />{lk.categories.map((d) => <Chip key={d.id} label={d.name} active={cat === d.id} onPress={() => setCat(d.id)} />)}</Row>
              <AccountPicker accounts={accts} value={acc} onChange={setAcc} label="Ledger account (optional, lets the budget read actual postings)" />
            </>
          )}
          <Field label={draft || edit === 'new' ? 'Amount (UGX)' : 'New revised amount (UGX)'} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          <Field label={!draft && edit !== 'new' ? 'Reason for the revision (required)' : 'Note (optional)'} value={note} onChangeText={setNote} />
          <Row style={{ gap: 8 }}><Btn icon="save" label="Save line" loading={busy} onPress={saveLine} /><Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => setEdit(null)} /></Row>
        </Card>)}
    </Screen>
  );
}
