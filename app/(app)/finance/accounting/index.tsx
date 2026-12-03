import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { AccountRow, JournalRow, PeriodRow, TrialBalance } from '@/lib/financeTypes';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABEL, JOURNAL_STATUS_LABEL, JOURNAL_TYPE_LABEL, journalTone, periodActions } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, DateField, Field, KV, Row, Screen, SearchField, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { Pager, toneColors } from '@/components/finance/bits';

type Tab = 'journals' | 'accounts' | 'periods' | 'trial';
const JSTATUS = [{ key: 'all', label: 'All', v: null as string[] | null }, { key: 'draft', label: 'Drafts', v: ['draft'] }, { key: 'posted', label: 'Posted', v: ['posted'] }, { key: 'reversed', label: 'Reversed', v: ['reversed'] }];
const PAGE = 20;

export default function Accounting() {
  const { locations } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const [tab, setTab] = useState<Tab>('journals');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  const [branch, setBranch] = useState<number | null>(null);
  // journals
  const [js, setJs] = useState('all'); const [jq, setJq] = useState(''); const [jSearch, setJSearch] = useState(''); const [jOff, setJOff] = useState(0); const [jRows, setJRows] = useState<JournalRow[] | null>(null); const [jTotal, setJTotal] = useState(0);
  // accounts
  const [aq, setAq] = useState(''); const [inactive, setInactive] = useState(false); const [accts, setAccts] = useState<AccountRow[] | null>(null);
  // periods
  const [periods, setPeriods] = useState<PeriodRow[] | null>(null); const [reason, setReason] = useState(''); const [pn, setPn] = useState(''); const [ps, setPs] = useState(''); const [pe, setPe] = useState('');
  // trial balance
  const [asAt, setAsAt] = useState(ymd(new Date())); const [tb, setTb] = useState<TrialBalance | null>(null);
  useEffect(() => { const t = setTimeout(() => { setJSearch(jq); setJOff(0); }, 300); return () => clearTimeout(t); }, [jq]);

  const load = useCallback(() => {
    setErr(null);
    if (tab === 'journals') fin.journals({ statuses: JSTATUS.find((s) => s.key === js)?.v ?? null, location: branch, search: jSearch, limit: PAGE, offset: jOff }).then((r) => { setJRows(r.rows); setJTotal(r.total); }).catch((e) => setErr(e.message));
    if (tab === 'accounts') fin.accounts(aq, inactive).then(setAccts).catch((e) => setErr(e.message));
    if (tab === 'periods') fin.periods().then(setPeriods).catch((e) => setErr(e.message));
    if (tab === 'trial') fin.trialBalance(asAt, branch).then(setTb).catch((e) => { setTb(null); setErr(e.message); });
  }, [tab, js, branch, jSearch, jOff, aq, inactive, asAt]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  const isAcc = me.role === 'accountant';
  const today = ymd(new Date());
  const run = (p: Promise<unknown>, msg: string) => { setErr(null); setOk(null); p.then(() => { setOk(msg); setReason(''); load(); }).catch((e) => setErr(e.message)); };

  return (
    <Screen scroll>
      <Title sub="Journals, the chart of accounts, periods and the trial balance">Accounting</Title>
      <Row style={{ gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <Chip label="Journals" icon="book" active={tab === 'journals'} onPress={() => setTab('journals')} />
        <Chip label="Accounts" icon="list" active={tab === 'accounts'} onPress={() => setTab('accounts')} />
        <Chip label="Periods" icon="calendar" active={tab === 'periods'} onPress={() => setTab('periods')} />
        <Chip label="Trial balance" icon="scale" active={tab === 'trial'} onPress={() => setTab('trial')} />
        <Chip label="Bank" icon="business" active={false} onPress={() => router.navigate('/finance/accounting/bank' as never)} />
        <Chip label="Post sales and stock" icon="cloud-upload" active={false} onPress={() => router.navigate('/finance/accounting/integration' as never)} />
      </Row>
      {err && <ErrorBanner text={err} onRetry={load} />}{ok && <SuccessBanner text={ok} />}
      {(tab === 'journals' || tab === 'trial') && myBranches.length > 1 && (
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          <Chip label="All branches" active={branch === null} onPress={() => { setBranch(null); setJOff(0); }} />
          {myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => { setBranch(l.id); setJOff(0); }} />)}
        </Row>
      )}

      {tab === 'journals' && (
        <>
          <Row style={{ gap: 8, marginBottom: 10, alignItems: 'center' }}>
            <View style={{ flex: 1 }}><SearchField value={jq} onChangeText={setJq} placeholder="Search number, reference or description" /></View>
            {isAcc && <Btn small icon="add" label="New" onPress={() => router.navigate('/finance/accounting/journals/new' as never)} />}
          </Row>
          <Row style={{ gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>{JSTATUS.map((s) => <Chip key={s.key} label={s.label} active={js === s.key} onPress={() => { setJs(s.key); setJOff(0); }} />)}</Row>
          {jRows && jRows.length === 0 && <Card><Empty icon="book-outline" text="No journals match." /></Card>}
          {jRows?.map((j) => { const c = toneColors(journalTone(j.status)); return (
            <Card key={j.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/accounting/journals/${j.id}` as never)}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: C.brandDark }}>{j.number} · {j.entry_date}</Text>
                  <Text style={{ color: C.ink, fontWeight: '600' }} numberOfLines={2}>{j.description || j.reference || JOURNAL_TYPE_LABEL[j.journal_type]}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{j.location_name} · {JOURNAL_TYPE_LABEL[j.journal_type]}{j.source_type ? ' · automatic' : ''}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(j.amount)}</Text>
              </Row>
              <Row style={{ marginTop: 8 }}><Badge label={JOURNAL_STATUS_LABEL[j.status]} fg={c.fg} bg={c.bg} /></Row>
            </Card>); })}
          <Pager total={jTotal} offset={jOff} limit={PAGE} onChange={setJOff} />
        </>
      )}

      {tab === 'accounts' && (
        <>
          <Row style={{ gap: 8, marginBottom: 10, alignItems: 'center' }}>
            <View style={{ flex: 1 }}><SearchField value={aq} onChangeText={setAq} placeholder="Search code or name" /></View>
            {isAcc && <Btn small icon="add" label="Add" onPress={() => router.navigate('/finance/accounting/account' as never)} />}
          </Row>
          <Row style={{ gap: 6, marginBottom: 10 }}><Chip label="Show switched-off accounts" active={inactive} onPress={() => setInactive((x) => !x)} /></Row>
          {ACCOUNT_TYPES.map((t) => { const rows = (accts ?? []).filter((a) => a.account_type === t); if (!rows.length) return null; return (
            <View key={t}>
              <SectionTitle>{ACCOUNT_TYPE_LABEL[t]}</SectionTitle>
              {rows.map((a) => (
                <Card key={a.id} style={{ marginBottom: 6, opacity: a.active ? 1 : 0.6 }} onPress={() => router.navigate(`/finance/accounting/ledger?account=${a.id}` as never)}>
                  <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.ink }}>{a.code}  {a.name}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{a.category || ACCOUNT_TYPE_LABEL[a.account_type]}</Text></View>
                    <Row style={{ gap: 6 }}>
                      {a.system && <Badge label="Automatic" fg={C.info} bg={C.infoSoft} />}{!a.is_postable && <Badge label="Heading" fg={C.soft} bg={C.mute} />}{!a.active && <Badge label="Off" fg={C.bad} bg={C.badSoft} />}
                      {isAcc && <Btn small kind="ghost" label="Edit" onPress={() => router.navigate(`/finance/accounting/account?id=${a.id}` as never)} />}
                    </Row>
                  </Row>
                </Card>))}
            </View>); })}
          {accts && accts.length === 0 && <Card><Empty icon="list-outline" text="No accounts match." /></Card>}
        </>
      )}

      {tab === 'periods' && (
        <>
          <Text style={{ color: C.soft, marginBottom: 8 }}>Journals can only be posted into an open period. A period closes after it has ended, once its drafts are posted or discarded. Only the Owner can re-open one.</Text>
          {(isAcc || me.is_ceo) && <Field label="Reason (needed to re-open a closed period)" value={reason} onChangeText={setReason} />}
          {periods?.map((p) => { const a = periodActions(p, me, today); return (
            <Card key={p.id} style={{ marginBottom: 8 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.ink }}>{p.name}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{p.start_date} to {p.end_date} · {p.posted} posted{p.drafts > 0 ? ` · ${p.drafts} draft` : ''}</Text></View>
                <Badge label={p.status === 'open' ? 'Open' : 'Closed'} fg={p.status === 'open' ? C.good : C.soft} bg={p.status === 'open' ? C.goodSoft : C.mute} />
              </Row>
              {(a.close || a.reopen) && (
                <Row style={{ gap: 8, marginTop: 8 }}>
                  {a.close && <Btn small kind="soft" icon="lock-closed" label="Close period" onPress={() => confirmAction('Close this period?', `${p.name} will no longer accept journals. Only the Owner can re-open it.`, () => run(fin.closePeriod(p.id), `${p.name} closed`), 'Close')} />}
                  {a.reopen && <Btn small kind="danger" icon="lock-open" label="Re-open" onPress={() => { if (!reason.trim()) { setErr('Write the reason for re-opening first.'); return; } confirmAction('Re-open this period?', `${p.name}: ${reason.trim()}`, () => run(fin.reopenPeriod(p.id, reason.trim()), `${p.name} re-opened`), 'Re-open'); }} />}
                </Row>)}
            </Card>); })}
          {isAcc && (
            <Card style={{ marginTop: 6, marginBottom: 24 }}>
              <SectionTitle>Add a period</SectionTitle>
              <Field label="Name" value={pn} onChangeText={setPn} placeholder="2028-01" /><DateField label="Starts" value={ps} onChangeText={setPs} autoCapitalize="none" /><DateField label="Ends" value={pe} onChangeText={setPe} autoCapitalize="none" />
              <Btn small icon="add" label="Add period" onPress={() => run(fin.addPeriod(pn, ps, pe).then(() => { setPn(''); setPs(''); setPe(''); }), 'Period added')} />
            </Card>)}
        </>
      )}

      {tab === 'trial' && (
        <>
          <DateField label="As at" value={asAt} onChangeText={setAsAt} autoCapitalize="none" />
          {tb && (
            <>
              <Card style={{ marginBottom: 10 }}>
                <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontWeight: '800', color: C.ink }}>Total debits {ugx(tb.total_debit)}</Text><Badge label={tb.balanced ? 'Balanced' : 'Out of balance'} fg={tb.balanced ? C.good : C.bad} bg={tb.balanced ? C.goodSoft : C.badSoft} /></Row>
                <KV k="Total credits" v={ugx(tb.total_credit)} />
              </Card>
              {tb.rows.length === 0 && <Card><Empty icon="scale-outline" text="Nothing has been posted yet." /></Card>}
              {tb.rows.map((r) => (
                <Card key={r.account_id} style={{ marginBottom: 6 }} onPress={() => router.navigate(`/finance/accounting/ledger?account=${r.account_id}` as never)}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.ink }}>{r.code}  {r.name}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{ACCOUNT_TYPE_LABEL[r.account_type]}</Text></View>
                    <View style={{ alignItems: 'flex-end' }}>{r.debit > 0 ? <Text style={{ fontWeight: '800', color: C.ink }}>Dr {ugx(r.debit)}</Text> : <Text style={{ fontWeight: '800', color: C.ink }}>Cr {ugx(r.credit)}</Text>}</View>
                  </Row>
                </Card>))}
            </>
          )}
        </>
      )}
    </Screen>
  );
}
