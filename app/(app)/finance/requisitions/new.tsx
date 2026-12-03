import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { Lookups, ReqDetail } from '@/lib/financeTypes';
import { FormItem, itemsTotal, lineTotal, parseAmount, validateRequisition } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, DateField, Field, Row, Screen, SectionTitle, Title } from '@/components/ui';

const blank = (): FormItem => ({ description: '', quantity: '1', unit_price: '' });

function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T | null; options: { id: T; name: string }[]; onChange: (v: T | null) => void }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>{label}</Text>
      <Row style={{ flexWrap: 'wrap', gap: 6 }}>
        <Chip label="None" active={value === null} onPress={() => onChange(null)} />
        {options.map((o) => <Chip key={String(o.id)} label={o.name} active={value === o.id} onPress={() => onChange(o.id)} />)}
      </Row>
    </View>
  );
}

export default function RequisitionForm() {
  const { id, revise } = useLocalSearchParams<{ id?: string; revise?: string }>();
  const { locations } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const isRevise = revise === '1';
  const myBranches = useMemo(() => locations.filter((l) => me?.branches.includes(l.id)), [locations, me]);

  const [loc, setLoc] = useState<number | null>(null);
  const [lk, setLk] = useState<Lookups | null>(null);
  const [purpose, setPurpose] = useState(''); const [just, setJust] = useState(''); const [needed, setNeeded] = useState('');
  const [dept, setDept] = useState<string | null>(null); const [cat, setCat] = useState<string | null>(null);
  const [line, setLine] = useState<string | null>(null); const [sup, setSup] = useState<number | null>(null);
  const [items, setItems] = useState<FormItem[]>([blank()]); const [reason, setReason] = useState('');
  const [existing, setExisting] = useState<ReqDetail | null>(null);
  const [errs, setErrs] = useState<string[]>([]); const [busy, setBusy] = useState(false);

  // pre-fill when editing a draft / returned requisition, or revising an approved one
  useEffect(() => {
    if (!id) return;
    fin.get(id).then((d) => {
      setExisting(d); setLoc(d.location_id); setPurpose(d.purpose); setJust(d.justification); setNeeded(d.required_by ?? '');
      setDept(d.department_id); setCat(d.expense_category_id); setLine(d.budget_line_id); setSup(d.preferred_supplier_id);
      setItems(d.items.map((i) => ({ description: i.description, quantity: String(i.quantity), unit_price: String(i.unit_price) })));
    }).catch((e) => setErrs([e.message]));
  }, [id]);
  useEffect(() => { if (!loc && myBranches.length === 1) setLoc(myBranches[0].id); }, [loc, myBranches]);
  useEffect(() => { if (loc) fin.lookups(loc).then(setLk).catch((e) => setErrs([e.message])); }, [loc]);

  if (!me?.grants.includes('requester')) return <Screen><ErrorBanner text="You need the owner to give you permission to raise requisitions." /></Screen>;

  const setItem = (i: number, patch: Partial<FormItem>) => setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const draftTotal = itemsTotal(items.map((i) => ({ quantity: parseAmount(i.quantity) ?? 0, unit_price: parseAmount(i.unit_price) ?? 0 })));
  const lines = (lk?.budget_lines ?? []).map((b) => ({ id: b.id, name: b.label }));

  const submit = async (andSubmit: boolean) => {
    const v = validateRequisition({ purpose, required_by: needed, items, location_id: loc }, ymd(new Date()));
    const problems = [...v.errors];
    if (isRevise && !reason.trim()) problems.push('Explain why the request is changing.');
    setErrs(problems);
    if (problems.length) return;
    setBusy(true);
    try {
      if (isRevise && id) { await fin.revise(id, reason.trim(), v.items); router.replace(`/finance/requisitions/${id}` as never); return; }
      const rid = await fin.save({ id, location_id: loc!, department_id: dept, expense_category_id: cat, budget_line_id: line, preferred_supplier_id: sup,
        required_by: needed.trim() || null, purpose: purpose.trim(), justification: just.trim(), items: v.items });
      if (andSubmit) await fin.submit(rid);
      router.replace(`/finance/requisitions/${rid}` as never);
    } catch (e) { setErrs([e instanceof Error ? e.message : 'Could not save']); } finally { setBusy(false); }
  };

  return (
    <Screen scroll>
      <Title sub={isRevise ? 'Changing an approved request sends it back to the CEO for approval.' : undefined}>
        {isRevise ? `Change ${existing?.number ?? 'requisition'}` : id ? `Edit ${existing?.number ?? 'requisition'}` : 'New requisition'}
      </Title>
      {errs.map((e) => <ErrorBanner key={e} text={e} />)}

      {!isRevise && (
        <Card style={{ marginBottom: 12 }}>
          {myBranches.length > 1 && !id && (
            <View style={{ marginBottom: 12 }}>
              <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Branch</Text>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>{myBranches.map((b) => <Chip key={b.id} label={b.name} active={loc === b.id} onPress={() => { setLoc(b.id); setLine(null); }} />)}</Row>
            </View>
          )}
          {myBranches.length === 0 && <Text style={{ color: C.warn }}>No branch is assigned to you yet. Ask the Owner/CEO.</Text>}
          <Field label="What is this for?" value={purpose} onChangeText={setPurpose} placeholder="e.g. Monthly flour and sugar stock" />
          <Field label="Why is it needed? (justification)" value={just} onChangeText={setJust} multiline style={{ minHeight: 70 }} />
          <DateField allowClear label="Needed by (optional)" value={needed} onChangeText={setNeeded} placeholder="2026-12-05" autoCapitalize="none" />
          {lk && (
            <>
              <Pick label="Department" value={dept} options={lk.departments} onChange={setDept} />
              <Pick label="Expense category" value={cat} options={lk.categories} onChange={setCat} />
              <Pick label="Budget line" value={line} options={lines} onChange={setLine} />
              {lines.length === 0 && <Text style={{ color: C.warn, marginTop: -6, marginBottom: 10 }}>This branch has no active budget lines, so the request will be flagged as a budget exception.</Text>}
              <Pick label="Preferred supplier (optional)" value={sup} options={lk.suppliers} onChange={setSup} />
            </>
          )}
        </Card>
      )}

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Items</SectionTitle>
        {items.map((it, i) => (
          <View key={i} style={{ paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
            <Field label={`Item ${i + 1}`} value={it.description} onChangeText={(v) => setItem(i, { description: v })} placeholder="Description" />
            <Row style={{ gap: 8 }}>
              <View style={{ flex: 1 }}><Field label="Quantity" value={it.quantity} onChangeText={(v) => setItem(i, { quantity: v })} keyboardType="decimal-pad" /></View>
              <View style={{ flex: 2 }}><Field label="Unit price (UGX)" value={it.unit_price} onChangeText={(v) => setItem(i, { unit_price: v })} keyboardType="decimal-pad" /></View>
            </Row>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ color: C.ink, fontWeight: '700' }}>{ugx(lineTotal(parseAmount(it.quantity) ?? 0, parseAmount(it.unit_price) ?? 0))}</Text>
              {items.length > 1 && <Btn small kind="ghost" icon="trash" label="Remove" onPress={() => setItems((xs) => xs.filter((_, k) => k !== i))} />}
            </Row>
          </View>
        ))}
        <View style={{ marginTop: 8 }}><Btn small kind="soft" icon="add" label="Add item" onPress={() => setItems((xs) => [...xs, blank()])} /></View>
        <Row style={{ justifyContent: 'space-between', marginTop: 12 }}><Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>Estimated total</Text><Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{ugx(draftTotal)}</Text></Row>
      </Card>

      {isRevise && <Card style={{ marginBottom: 12 }}><Field label="Why is it changing? (required)" value={reason} onChangeText={setReason} multiline style={{ minHeight: 70 }} /></Card>}

      <Row style={{ gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
        {isRevise ? <Btn icon="send" label="Send for re-approval" loading={busy} onPress={() => submit(true)} /> : (
          <>
            <Btn kind="soft" icon="save" label="Save draft" disabled={busy} onPress={() => submit(false)} />
            <Btn icon="send" label="Save and submit" loading={busy} onPress={() => submit(true)} />
          </>
        )}
        <Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} />
      </Row>
    </Screen>
  );
}
