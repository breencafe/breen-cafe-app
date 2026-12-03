import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { JournalDetail } from '@/lib/financeTypes';
import { JOURNAL_STATUS_LABEL, JOURNAL_TYPE_LABEL, journalActions, journalTone } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { dateTimeOf } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { toneColors } from '@/components/finance/bits';

export default function JournalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { me } = useFinanceAccess();
  const [d, setD] = useState<JournalDetail | null>(null); const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { if (!id) return; setErr(null); fin.journalGet(id).then(setD).catch((e) => setErr(e.message)); }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const a = journalActions(d, me); const c = toneColors(journalTone(d.status));
  const dr = d.lines.reduce((s, l) => s + l.debit, 0); const cr = d.lines.reduce((s, l) => s + l.credit, 0);
  const run = (p: Promise<unknown>, msg: string, then?: () => void) => { setBusy(true); setErr(null); setOk(null); p.then(() => { setOk(msg); then ? then() : load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); };

  return (
    <Screen scroll>
      <Title sub={`${d.location_name} · ${JOURNAL_TYPE_LABEL[d.journal_type]}`}>{d.number}</Title>
      <Row style={{ gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <Badge label={JOURNAL_STATUS_LABEL[d.status]} fg={c.fg} bg={c.bg} />{d.source_type && <Badge label="Posted automatically" fg={C.info} bg={C.infoSoft} />}
      </Row>
      {err && <ErrorBanner text={err} />}{ok && <SuccessBanner text={ok} />}
      <Card style={{ marginBottom: 12 }}>
        <KV k="Transaction date" v={d.entry_date} />{!!d.reference && <KV k="Reference" v={d.reference} />}{!!d.description && <KV k="Description" v={d.description} />}
        <KV k="Prepared by" v={d.created_by_name ?? 'System'} />{d.posted_by_name && <KV k="Posted by" v={`${d.posted_by_name}${d.posted_at ? `, ${dateTimeOf(d.posted_at)}` : ''}`} />}
        {d.reverses_number && <KV k="Reverses" v={d.reverses_number} />}
      </Card>
      {d.reversed_by && <Card style={{ marginBottom: 12, backgroundColor: C.warnSoft }}><Text style={{ color: C.warn, fontWeight: '800' }}>Reversed</Text><Text style={{ color: C.ink }} onPress={() => router.navigate(`/finance/accounting/journals/${d.reversed_by!.id}` as never)}>Corrected by {d.reversed_by.number}. Tap to open it.</Text></Card>}
      {d.reverses_id && <Card style={{ marginBottom: 12 }}><Text style={{ color: C.brand, fontWeight: '700' }} onPress={() => router.navigate(`/finance/accounting/journals/${d.reverses_id}` as never)}>Open the journal this reverses ({d.reverses_number})</Text></Card>}

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Lines</SectionTitle>
        {d.lines.map((l) => (
          <View key={l.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ flex: 1, fontWeight: '700', color: C.brand }} onPress={() => router.navigate(`/finance/accounting/ledger?account=${l.account_id}` as never)}>{l.code}  {l.name}</Text>
              <Text style={{ fontWeight: '800', color: C.ink }}>{l.debit > 0 ? `Dr ${ugx(l.debit)}` : `Cr ${ugx(l.credit)}`}</Text>
            </Row>
            {!!l.description && <Text style={{ color: C.soft, fontSize: 12 }}>{l.description}</Text>}
          </View>))}
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}><Text style={{ fontWeight: '800', color: C.ink }}>Total debits {ugx(dr)}</Text><Text style={{ fontWeight: '800', color: C.ink }}>Total credits {ugx(cr)}</Text></Row>
      </Card>

      {(a.edit || a.post || a.discard || a.reverse) && (
        <Card style={{ marginBottom: 24 }}>
          <SectionTitle>Actions</SectionTitle>
          {a.reverse && <Field label="Why is it being reversed? (required)" value={reason} onChangeText={setReason} multiline style={{ minHeight: 60 }} />}
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            {a.edit && <Btn kind="soft" icon="create" label="Edit draft" disabled={busy} onPress={() => router.navigate(`/finance/accounting/journals/new?id=${d.id}` as never)} />}
            {a.post && <Btn icon="checkmark-circle" label="Post journal" loading={busy} onPress={() => confirmAction('Post this journal?', `${d.number}: debits ${ugx(dr)} = credits ${ugx(cr)}. A posted journal cannot be edited, only reversed.`, () => run(fin.postJournal(d.id), 'Journal posted'), 'Post')} />}
            {a.discard && <Btn kind="danger" icon="trash" label="Discard draft" disabled={busy} onPress={() => confirmAction('Discard this draft?', `${d.number} will be deleted. Posted journals can never be deleted.`, () => run(fin.discardJournal(d.id), 'Draft discarded', () => router.replace('/finance/accounting' as never)), 'Discard')} />}
            {a.reverse && <Btn kind="danger" icon="swap-horizontal" label="Reverse journal" disabled={busy} onPress={() => { if (!reason.trim()) { setErr('Write the reason for reversing first.'); return; }
              confirmAction('Reverse this journal?', `A mirror-image entry will be posted today. ${d.number} stays in the books, marked reversed.\n\nReason: ${reason.trim()}`, () => { setBusy(true); setErr(null); fin.reverseJournal(d.id, reason.trim()).then((nid) => router.replace(`/finance/accounting/journals/${nid}` as never)).catch((e) => setErr(e.message)).finally(() => setBusy(false)); }, 'Reverse'); }} />}
          </Row>
        </Card>
      )}
    </Screen>
  );
}
