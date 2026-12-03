import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { AccountPicker } from '@/components/finance/AccountPicker';
import { fin } from '@/lib/financeApi';
import type { AccountRow, BankWorkspace, ReconRow } from '@/lib/financeTypes';
import { isIsoDate, parseAmount, parseStatementLines, reconcileDiff } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Empty, ErrorBanner, DateField, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

export default function BankWorkspaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(); const { me } = useFinanceAccess();
  const [d, setD] = useState<BankWorkspace | null>(null); const [recs, setRecs] = useState<ReconRow[]>([]); const [accts, setAccts] = useState<AccountRow[]>([]);
  const [date, setDate] = useState(ymd(new Date())); const [balance, setBalance] = useState(''); const [paste, setPaste] = useState('');
  const [booking, setBooking] = useState<string | null>(null); const [contra, setContra] = useState<string | null>(null); const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) return; setErr(null);
    fin.bankWorkspace(id, isIsoDate(date) ? date : null).then(setD).catch((e) => setErr(e.message));
    fin.reconciliations(id).then(setRecs).catch(() => {});
  }, [id, date]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { fin.accounts().then(setAccts).catch(() => {}); }, []);
  if (!me) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const acc = me.role === 'accountant' && me.branches.includes(d.account.location_id);
  const outstanding = d.ledger.reduce((s, l) => s + l.amount, 0);
  const bal = parseAmount(balance.replace(/^-/, '')); const signed = bal === null ? null : balance.trim().startsWith('-') ? -bal : bal;
  const diff = signed === null ? null : reconcileDiff(signed, outstanding, d.book_balance);
  const unmatched = d.statement.filter((s) => !s.matched).length;
  const run = (p: Promise<unknown>, msg: string, then?: () => void) => { setBusy(true); setErr(null); setOk(null); p.then(() => { setOk(msg); then?.(); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); };
  const addLines = () => {
    const r = parseStatementLines(paste); if (r.errors.length) { setErr(r.errors[0]); return; } if (!r.rows.length) { setErr('Paste at least one statement line.'); return; }
    setBusy(true); setErr(null); setOk(null);
    fin.addBankLines(d.account.id, r.rows).then((x) => { setOk(`${x.added} line(s) added${x.skipped ? `, ${x.skipped} skipped as duplicates` : ''}`); setPaste(''); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false));
  };

  return (
    <Screen scroll>
      <Title sub={`Books show ${ugx(d.book_balance)} as at ${d.as_at}${d.last_reconciled ? ` · last reconciled ${d.last_reconciled}` : ''}`}>{d.account.name}</Title>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}

      {acc && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Add statement lines</SectionTitle>
          <Text style={{ color: C.soft, marginBottom: 6 }}>One per line: date, description, reference, amount. Money in is positive; money out is negative or in brackets.</Text>
          <Field label="Paste lines" value={paste} onChangeText={setPaste} multiline style={{ minHeight: 90 }} autoCapitalize="none" placeholder={'2026-11-02, Deposit MoMo, REF1, 250000\n2026-11-03, Bank charge, , (5000)'} />
          <Btn small icon="add" label="Add lines" loading={busy} onPress={addLines} />
        </Card>
      )}

      <SectionTitle>Statement lines waiting ({unmatched})</SectionTitle>
      {d.statement.length === 0 && <Card style={{ marginBottom: 12 }}><Empty icon="document-outline" text="No statement lines yet." /></Card>}
      {d.statement.map((s) => (
        <Card key={s.id} style={{ marginBottom: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.ink }}>{s.txn_date} · {s.description || 'No description'}</Text>{!!s.reference && <Text style={{ color: C.soft, fontSize: 12 }}>ref {s.reference}</Text>}</View>
            <Text style={{ fontWeight: '800', color: s.amount < 0 ? C.bad : C.good }}>{s.amount < 0 ? '-' : '+'}{ugx(Math.abs(s.amount))}</Text>
          </Row>
          {s.matched ? (
            <Row style={{ gap: 8, marginTop: 6, alignItems: 'center' }}><Badge label="Matched" fg={C.good} bg={C.goodSoft} />{acc && <Btn small kind="ghost" label="Unmatch" disabled={busy} onPress={() => run(fin.unmatchBank(s.id), 'Unmatched')} />}</Row>
          ) : acc && (
            <View style={{ marginTop: 6 }}>
              {s.suggestion && <Text style={{ color: C.soft, fontSize: 12, marginBottom: 4 }}>Looks like {s.suggestion.number} ({s.suggestion.date}): {s.suggestion.description}</Text>}
              <Row style={{ gap: 8, flexWrap: 'wrap' }}>
                {s.suggestion && <Btn small kind="good" icon="link" label="Match" disabled={busy} onPress={() => run(fin.matchBank(s.id, s.suggestion!.line_id), 'Matched')} />}
                <Btn small kind="soft" label={booking === s.id ? 'Cancel' : 'Book it'} onPress={() => { setBooking(booking === s.id ? null : s.id); setContra(null); setNote(''); }} />
              </Row>
              {booking === s.id && (
                <View style={{ marginTop: 8 }}>
                  <AccountPicker accounts={accts} value={contra} onChange={setContra} label="Book it against" />
                  <Field label="Description (optional)" value={note} onChangeText={setNote} />
                  <Btn small icon="checkmark" label="Post and match" loading={busy} onPress={() => { if (!contra) { setErr('Choose the account to book it against.'); return; }
                    confirmAction('Book this statement line?', `A journal for ${ugx(Math.abs(s.amount))} will be posted and matched. Mistakes are corrected by reversing it.`, () => run(fin.bankAdjust(s.id, contra, note), 'Booked and matched', () => setBooking(null)), 'Post'); }} />
                </View>)}
            </View>)}
        </Card>))}

      <SectionTitle>In the books, not yet on the statement ({d.ledger.length})</SectionTitle>
      {d.ledger.length === 0 && <Card style={{ marginBottom: 12 }}><Empty icon="checkmark-done-outline" text="Everything in the books is matched." /></Card>}
      {d.ledger.map((l) => (
        <Card key={l.id} style={{ marginBottom: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.ink }}>{l.number} · {l.date}</Text><Text style={{ color: C.soft, fontSize: 12 }} numberOfLines={2}>{l.description || l.reference}</Text></View>
            <Text style={{ fontWeight: '800', color: l.amount < 0 ? C.bad : C.good }}>{l.amount < 0 ? '-' : '+'}{ugx(Math.abs(l.amount))}</Text>
          </Row>
        </Card>))}

      {acc && (
        <Card style={{ marginTop: 8, marginBottom: 12 }}>
          <SectionTitle>Complete the reconciliation</SectionTitle>
          <DateField label="Statement date" value={date} onChangeText={setDate} autoCapitalize="none" />
          <Field label="Closing balance on the statement (UGX)" value={balance} onChangeText={setBalance} keyboardType="numbers-and-punctuation" />
          <KV k="Books as at the statement date" v={ugx(d.book_balance)} /><KV k="Items in the books, not yet on the statement" v={ugx(outstanding)} />
          {diff !== null && <Text style={{ marginTop: 6, fontWeight: '800', color: diff === 0 ? C.good : C.bad }}>{diff === 0 ? 'It reconciles.' : `Difference ${ugx(Math.abs(diff))}`}</Text>}
          {unmatched > 0 && <Text style={{ color: C.warn, marginTop: 4 }}>{unmatched} statement line(s) still need matching or booking.</Text>}
          <View style={{ marginTop: 10 }}><Btn icon="checkmark-circle" label="Complete reconciliation" loading={busy} disabled={signed === null || !isIsoDate(date)}
            onPress={() => confirmAction('Complete this reconciliation?', `Statement UGX ${signed!.toLocaleString('en-US')} as at ${date}. Matched lines are locked once it is complete.`, () => run(fin.completeRecon(d.account.id, date, signed!), 'Reconciliation complete', () => setBalance('')), 'Complete')} /></View>
        </Card>)}

      {recs.length > 0 && (
        <Card style={{ marginBottom: 24 }}>
          <SectionTitle>Past reconciliations</SectionTitle>
          {recs.map((r) => (<View key={r.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{r.statement_date} · statement {ugx(r.statement_balance)}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{r.lines} line(s) · by {r.prepared_by ?? 'Unknown'}</Text>
          </View>))}
        </Card>)}
    </Screen>
  );
}
