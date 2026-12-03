import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { RecurringExpense, RecurringFrequency, RecurringRun } from '@/lib/financeTypes';
import { asInt } from '@/components/ui';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { ymd } from '@/lib/time';
import { Badge, Btn, Card, Chip, DateField, Empty, ErrorBanner, Field, Row, Screen, SectionTitle, Sheet, SuccessBanner, Title } from '@/components/ui';

const FREQ: { value: RecurringFrequency; label: string }[] = [{ value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }];
const CATEGORIES = ['Utilities', 'Rent', 'Internet & phone', 'Security', 'Licences', 'Other'];

interface Draft { id?: string; title: string; category: string; location: number | null; vendor: string; amount: string; frequency: RecurringFrequency; nextRun: string; active: boolean }
const blank = (loc: number | null): Draft => ({ title: '', category: 'Utilities', location: loc, vendor: '', amount: '', frequency: 'monthly', nextRun: ymd(new Date()), active: true });

/** Bills that repeat (rent, electricity, internet). "Run due" records every occurrence that has come due so the accountant can pay it. */
export default function RecurringExpenses() {
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const canEdit = !!me && (me.is_ceo || me.role === 'accountant');
  const [rows, setRows] = useState<RecurringExpense[] | null>(null);
  const [runs, setRuns] = useState<RecurringRun[]>([]);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const branches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);

  const load = useCallback(() => {
    setErr(null);
    Promise.all([fin.recurringList(), fin.recurringRuns(30)]).then(([r, h]) => { setRows(r); setRuns(h); }).catch((e) => setErr(e.message));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const today = ymd(new Date());
  const dueCount = (rows ?? []).filter((r) => r.active && r.next_run_date <= today).length;

  const runDue = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const res = await fin.runRecurring();
      setMsg(res.processed > 0 ? `${res.processed} due payment${res.processed === 1 ? '' : 's'} recorded below.` : 'Nothing was due.');
      load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const save = async () => {
    if (!draft) return;
    const amount = asInt(draft.amount);
    if (!draft.title.trim()) { setErr('Enter a title, for example "Shop rent".'); return; }
    if (!draft.location) { setErr('Choose the branch.'); return; }
    if (amount <= 0) { setErr('Enter the amount.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.nextRun)) { setErr('Enter the next due date as YYYY-MM-DD.'); return; }
    setBusy(true); setErr(null);
    try {
      await fin.recurringSave({ id: draft.id ?? null, title: draft.title, category: draft.category, location: draft.location, vendor: draft.vendor, amount, frequency: draft.frequency, nextRun: draft.nextRun, active: draft.active });
      setDraft(null); load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const edit = (r: RecurringExpense) => setDraft({ id: r.id, title: r.title, category: r.category, location: r.location_id, vendor: r.vendor_name, amount: String(Math.round(r.amount)), frequency: r.frequency, nextRun: r.next_run_date, active: r.active });

  return (
    <Screen scroll>
      <Title sub="Rent, utilities and other bills that repeat"
        right={canEdit ? <Btn small icon="add" label="New" onPress={() => setDraft(blank(branches[0]?.id ?? null))} /> : undefined}>Recurring expenses</Title>
      {err && !draft && <ErrorBanner text={err} onRetry={load} />}
      {msg && <SuccessBanner text={msg} />}

      {canEdit && (
        <Card style={{ marginBottom: 14, backgroundColor: dueCount > 0 ? C.warnSoft : C.card }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>{dueCount > 0 ? `${dueCount} bill${dueCount === 1 ? '' : 's'} due` : 'No bills due today'}</Text>
              <Text style={{ color: C.soft }}>Recording a due bill also moves its next date forward.</Text>
            </View>
            <Btn small kind={dueCount > 0 ? 'primary' : 'ghost'} label="Run due" loading={busy} disabled={dueCount === 0} onPress={runDue} />
          </Row>
        </Card>
      )}

      {rows && rows.length === 0 && <Empty icon="repeat-outline" text="No recurring expenses yet." />}
      {(rows ?? []).map((r) => (
        <Card key={r.id} style={{ marginBottom: 10 }} onPress={canEdit ? () => edit(r) : undefined}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>{r.title}</Text>
              <Text style={{ color: C.soft }}>{r.location_name} · {r.category}{r.vendor_name ? ` · ${r.vendor_name}` : ''}</Text>
              <Text style={{ color: C.soft }}>{FREQ.find((f) => f.value === r.frequency)?.label} · next {r.next_run_date}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(r.amount)}</Text>
              {!r.active ? <Badge label="Paused" fg={C.soft} bg={C.mute} /> : r.next_run_date <= today ? <Badge label="Due" fg={C.warn} bg={C.warnSoft} /> : null}
            </View>
          </Row>
        </Card>
      ))}

      {runs.length > 0 && (
        <>
          <SectionTitle>Recently recorded</SectionTitle>
          {runs.map((h) => (
            <Row key={h.id} style={{ justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.ink, fontWeight: '600' }}>{h.title}</Text>
                <Text style={{ color: C.soft, fontSize: 12 }}>Due {h.due_date} · {h.location_name}{h.vendor_name ? ` · ${h.vendor_name}` : ''}</Text>
              </View>
              <Text style={{ color: C.ink, fontWeight: '700' }}>{ugx(h.amount)}</Text>
            </Row>
          ))}
        </>
      )}

      <Sheet visible={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit recurring expense' : 'New recurring expense'}
        footer={<Btn label="Save" loading={busy} onPress={save} />}>
        {draft && (
          <View style={{ gap: 12 }}>
            {err && <ErrorBanner text={err} />}
            <Field label="Title" value={draft.title} onChangeText={(v) => setDraft({ ...draft, title: v })} placeholder="Shop rent" />
            <Field label="Supplier / landlord (optional)" value={draft.vendor} onChangeText={(v) => setDraft({ ...draft, vendor: v })} />
            <Field label="Amount (UGX)" value={draft.amount} onChangeText={(v) => setDraft({ ...draft, amount: v })} keyboardType="number-pad" />
            <Text style={{ color: C.soft, fontWeight: '700' }}>Branch</Text>
            <Row style={{ gap: 6, flexWrap: 'wrap' }}>{branches.map((l) => <Chip key={l.id} label={l.name} active={draft.location === l.id} onPress={() => setDraft({ ...draft, location: l.id })} />)}</Row>
            <Text style={{ color: C.soft, fontWeight: '700' }}>Category</Text>
            <Row style={{ gap: 6, flexWrap: 'wrap' }}>{CATEGORIES.map((c) => <Chip key={c} label={c} active={draft.category === c} onPress={() => setDraft({ ...draft, category: c })} />)}</Row>
            <Text style={{ color: C.soft, fontWeight: '700' }}>How often</Text>
            <Row style={{ gap: 6 }}>{FREQ.map((f) => <Chip key={f.value} label={f.label} active={draft.frequency === f.value} onPress={() => setDraft({ ...draft, frequency: f.value })} />)}</Row>
            <DateField label="Next due date" value={draft.nextRun} onChangeText={(v) => setDraft({ ...draft, nextRun: v })} />
            <Chip label={draft.active ? 'Active (tap to pause)' : 'Paused (tap to resume)'} active={draft.active} onPress={() => setDraft({ ...draft, active: !draft.active })} />
          </View>
        )}
      </Sheet>
    </Screen>
  );
}
