import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { AccountPicker } from '@/components/finance/AccountPicker';
import { fin } from '@/lib/financeApi';
import type { AccountRow } from '@/lib/financeTypes';
import { JLine, JOURNAL_TYPE_LABEL, JournalForm, MANUAL_JOURNAL_TYPES, journalTotals, validateJournal } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, DateField, Field, Row, Screen, Title } from '@/components/ui';

const blank = (): JLine => ({ account_id: null, debit: '', credit: '', description: '' });

export default function JournalFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>(); const router = useRouter();
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const myBranches = useMemo(() => locations.filter((l) => me?.branches.includes(l.id)), [locations, me]);
  const [accts, setAccts] = useState<AccountRow[]>([]);
  const [f, setF] = useState<JournalForm>({ location_id: null, entry_date: ymd(new Date()), journal_type: 'manual', reference: '', description: '', lines: [blank(), blank()] });
  const [savedId, setSavedId] = useState<string | null>(id ?? null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (p: Partial<JournalForm>) => setF((x) => ({ ...x, ...p }));
  const setLine = (i: number, p: Partial<JLine>) => setF((x) => ({ ...x, lines: x.lines.map((l, k) => (k === i ? { ...l, ...p } : l)) }));

  useEffect(() => { fin.accounts().then(setAccts).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { if (!f.location_id && !id && myBranches.length === 1) set({ location_id: myBranches[0].id }); }, [f.location_id, id, myBranches]);
  useEffect(() => {
    if (!id) return;
    fin.journalGet(id).then((j) => {
      if (j.status !== 'draft') { setErr('Only a draft can be edited. Reverse a posted journal instead.'); return; }
      setF({ location_id: j.location_id, entry_date: j.entry_date, journal_type: j.journal_type, reference: j.reference, description: j.description,
        lines: j.lines.map((l) => ({ account_id: l.account_id, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '', description: l.description })) });
    }).catch((e) => setErr(e.message));
  }, [id]);

  const t = journalTotals(f.lines);
  const save = async (andPost: boolean) => {
    const v = validateJournal(f);
    if (v.errors.length) { setErr(v.errors[0]); return; }
    setBusy(true); setErr(null);
    try {
      const jid = await fin.saveJournal({ id: savedId ?? undefined, location_id: f.location_id!, entry_date: f.entry_date.trim(), journal_type: f.journal_type, reference: f.reference.trim(), description: f.description.trim(), lines: v.lines });
      setSavedId(jid);
      if (andPost) await fin.postJournal(jid);
      router.replace(`/finance/accounting/journals/${jid}` as never);
    } catch (e) { setErr(`${e instanceof Error ? e.message : 'Could not save'}${savedId || andPost ? ' (the draft is kept)' : ''}`); } finally { setBusy(false); }
  };

  return (
    <Screen scroll>
      <Title sub="Debits must equal credits. A posted journal can never be edited, only reversed.">{id ? 'Edit draft journal' : 'New journal'}</Title>
      {err && <ErrorBanner text={err} />}
      <Card style={{ marginBottom: 12 }}>
        {myBranches.length > 1 && !id && (<View style={{ marginBottom: 10 }}><Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Branch</Text><Row style={{ flexWrap: 'wrap', gap: 6 }}>{myBranches.map((b) => <Chip key={b.id} label={b.name} active={f.location_id === b.id} onPress={() => set({ location_id: b.id })} />)}</Row></View>)}
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Type</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{MANUAL_JOURNAL_TYPES.map((k) => <Chip key={k} label={JOURNAL_TYPE_LABEL[k]} active={f.journal_type === k} onPress={() => set({ journal_type: k })} />)}</Row>
        <DateField label="Transaction date" value={f.entry_date} onChangeText={(v) => set({ entry_date: v })} autoCapitalize="none" />
        <Field label="Reference (optional)" value={f.reference} onChangeText={(v) => set({ reference: v })} />
        <Field label="Description" value={f.description} onChangeText={(v) => set({ description: v })} />
      </Card>
      {f.lines.map((l, i) => (
        <Card key={i} style={{ marginBottom: 8 }}>
          <AccountPicker accounts={accts} value={l.account_id} onChange={(a) => setLine(i, { account_id: a })} label={`Line ${i + 1}`} />
          <Row style={{ gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="Debit" value={l.debit} onChangeText={(v) => setLine(i, { debit: v })} keyboardType="decimal-pad" /></View>
            <View style={{ flex: 1 }}><Field label="Credit" value={l.credit} onChangeText={(v) => setLine(i, { credit: v })} keyboardType="decimal-pad" /></View>
          </Row>
          <Field label="Note (optional)" value={l.description} onChangeText={(v) => setLine(i, { description: v })} />
          {f.lines.length > 2 && <Btn small kind="ghost" icon="trash" label="Remove line" onPress={() => setF((x) => ({ ...x, lines: x.lines.filter((_, k) => k !== i) }))} />}
        </Card>
      ))}
      <View style={{ marginBottom: 10 }}><Btn small kind="soft" icon="add" label="Add line" onPress={() => setF((x) => ({ ...x, lines: [...x.lines, blank()] }))} /></View>
      <Card style={{ marginBottom: 12, backgroundColor: t.balanced ? C.goodSoft : C.warnSoft }}>
        <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontWeight: '800', color: C.ink }}>Debits {ugx(t.debit)}</Text><Text style={{ fontWeight: '800', color: C.ink }}>Credits {ugx(t.credit)}</Text></Row>
        <Text style={{ color: t.balanced ? C.good : C.warn, fontWeight: '700', marginTop: 4 }}>{t.balanced ? 'Balanced' : t.debit === 0 && t.credit === 0 ? 'Enter the amounts' : `Out of balance by ${ugx(Math.abs(t.difference))}`}</Text>
      </Card>
      <Row style={{ gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
        <Btn kind="soft" icon="save" label="Save draft" disabled={busy} onPress={() => save(false)} />
        <Btn icon="checkmark-circle" label="Save and post" loading={busy} onPress={() => save(true)} />
        <Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} />
      </Row>
    </Screen>
  );
}
