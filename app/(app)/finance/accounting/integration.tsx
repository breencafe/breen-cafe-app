import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { PostResult, PostingPreview } from '@/lib/financeTypes';
import { SOURCE_LABEL, defaultPostingRange, describeResult, reconciliation, unpostedTotal, validateGoLive } from '@/lib/financeIntegration';
import { PRESET_LABEL, RangePreset, rangeFor } from '@/lib/financeUi';
import { fmt } from '@/lib/financeReports';
import { confirmAction } from '@/lib/confirm';
import { dateTimeOf, ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, DateField, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

const PRESETS: RangePreset[] = ['week', 'month', 'prev_month', 'custom'];

export default function Integration() {
  const { locations } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const [data, setData] = useState<PostingPreview | null>(null); const [live, setLive] = useState(''); const [liveSaved, setLiveSaved] = useState<string | null>(null);
  const [preset, setPreset] = useState<RangePreset>('week'); const [custom, setCustom] = useState({ from: '', to: '' }); const [branch, setBranch] = useState<number | null>(null);
  const [result, setResult] = useState<PostResult | null>(null); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const mine = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  const range = useMemo(() => (preset === 'custom' ? rangeFor('custom', new Date(), custom) : (rangeFor(preset, new Date()) ?? defaultPostingRange(new Date(), liveSaved))), [preset, custom, liveSaved]);

  const load = useCallback(() => {
    fin.settings().then((s) => { setLiveSaved(s.ledger_go_live || null); setLive((x) => x || s.ledger_go_live || ''); }).catch(() => {});
    if (!range) { setErr('Enter a valid start and end date.'); return; }
    setErr(null); fin.postingPreview(range.from, range.to, branch).then(setData).catch((e) => { setData(null); setErr(e.message); });
  }, [range, branch]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  const isAcc = me.role === 'accountant'; const today = ymd(new Date());
  const rec = data ? reconciliation(data) : null;
  const run = (p: Promise<unknown>, msg: string) => { setBusy(true); setErr(null); setOk(null); p.then(() => { setOk(msg); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); };

  const saveLive = () => {
    const v = validateGoLive(live, today); if (!v.ok) { setErr(v.error); return; }
    confirmAction(v.value ? 'Set the go-live date?' : 'Switch posting off?', `${v.value ? `From ${v.value} the till, cash drawer, stock and supplier activity can be posted to the ledger. Nothing before that date is ever posted.` : 'Nothing more can be posted until a date is set.'}${v.warning ? `\n\n${v.warning}` : ''}`,
      () => run(fin.setSetting('ledger_go_live', v.value), v.value ? `Go-live date set to ${v.value}` : 'Posting switched off'), 'Confirm');
  };
  const post = () => {
    if (!range) return;
    confirmAction('Post to the ledger?', `${range.from} to ${range.to}${branch ? '' : ', all your branches'}.\n\nTill days are posted as one summary journal per branch per day. If you run it again, only changes since the last run are posted. Mistakes are corrected by reversing, never by editing.`,
      () => { setBusy(true); setErr(null); setOk(null); fin.postRange(range.from, range.to, branch).then((r) => { setResult(r); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)); }, 'Post');
  };

  return (
    <Screen scroll>
      <Title sub="Sales, refunds, cash drawer, stock purchases and supplier activity, branch by branch">Post to the ledger</Title>
      {err && <ErrorBanner text={err} onRetry={load} />}{ok && <SuccessBanner text={ok} />}

      <Card style={{ marginBottom: 12, backgroundColor: liveSaved ? C.card : C.warnSoft }}>
        <SectionTitle>Go-live date</SectionTitle>
        <Text style={{ color: C.ink, marginBottom: 6 }}>{liveSaved ? `Posting starts on ${liveSaved}. Earlier history is not posted: it belongs in your opening balances.` : 'Posting is switched off until the Owner sets a go-live date.'}</Text>
        {me.is_ceo && (<><DateField allowClear label="Go-live date" value={live} onChangeText={setLive} autoCapitalize="none" placeholder="2026-12-01" /><Btn small icon="save" label="Save date" disabled={busy} onPress={saveLive} /></>)}
      </Card>

      <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>{PRESETS.map((p) => <Chip key={p} label={PRESET_LABEL[p]} active={preset === p} onPress={() => setPreset(p)} />)}</Row>
      {preset === 'custom' && <Row style={{ gap: 8 }}><View style={{ flex: 1 }}><DateField label="From" value={custom.from} onChangeText={(v) => setCustom((c) => ({ ...c, from: v }))} placeholder="2026-11-01" autoCapitalize="none" /></View><View style={{ flex: 1 }}><DateField label="To" value={custom.to} onChangeText={(v) => setCustom((c) => ({ ...c, to: v }))} placeholder="2026-11-30" autoCapitalize="none" /></View></Row>}
      {mine.length > 1 && <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}><Chip label="All my branches" active={branch === null} onPress={() => setBranch(null)} />{mine.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => setBranch(l.id)} />)}</Row>}

      {data && rec && liveSaved && (
        <>
          <Card style={{ marginBottom: 12 }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontWeight: '800', fontSize: 16, color: C.ink }}>Till against the ledger</Text>
              <Badge label={rec.upToDate ? 'Up to date' : `${rec.pendingDays} day${rec.pendingDays === 1 ? '' : 's'} to post`} fg={rec.upToDate ? C.good : C.warn} bg={rec.upToDate ? C.goodSoft : C.warnSoft} />
            </Row>
            <Text style={{ color: C.faint, fontSize: 11, marginBottom: 6 }}>{data.effective_from} to {range?.to}. UGX.</Text>
            {rec.rows.map((r) => (
              <View key={r.label} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
                <Text style={{ color: C.ink, fontWeight: '600' }}>{r.label}</Text>
                <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: C.soft }}>Till {fmt(r.source)}</Text><Text style={{ color: C.soft }}>Ledger {fmt(r.ledger)}</Text><Text style={{ fontWeight: '800', color: r.difference === 0 ? C.good : C.bad }}>{r.difference === 0 ? 'Agrees' : `Differs ${fmt(r.difference)}`}</Text></Row>
              </View>))}
          </Card>

          {unpostedTotal(data.unposted) > 0 && (
            <Card style={{ marginBottom: 12 }}>
              <SectionTitle>Waiting to be posted</SectionTitle>
              <KV k="Cash drawer differences" v={String(data.unposted.cash_sessions)} /><KV k="Cash paid in or out" v={String(data.unposted.cash_movements)} />
              <KV k="Stock purchases" v={String(data.unposted.purchases)} /><KV k="Stock purchase payments" v={String(data.unposted.purchase_payments)} />
              <KV k="Verified supplier invoices" v={String(data.unposted.invoices)} /><KV k="Supplier payments" v={String(data.unposted.payments)} />
            </Card>)}

          <SectionTitle>Till days</SectionTitle>
          {data.days.length === 0 && <Card style={{ marginBottom: 12 }}><Empty icon="calendar-outline" text="No till activity in this range after the go-live date." /></Card>}
          {data.days.map((d) => (
            <Card key={`${d.location_id}-${d.date}`} style={{ marginBottom: 6 }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.ink }}>{d.date} · {d.branch}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{d.orders} order{d.orders === 1 ? '' : 's'} · sales {fmt(d.sales + d.delivery)} · paid {fmt(d.payments)}{d.refunds > 0 ? ` · refunds ${fmt(d.refunds)}` : ''}</Text></View>
                <Badge label={d.pending ? 'To post' : 'Posted'} fg={d.pending ? C.warn : C.good} bg={d.pending ? C.warnSoft : C.goodSoft} />
              </Row>
            </Card>))}
        </>
      )}

      {isAcc && liveSaved && <View style={{ marginVertical: 12 }}><Btn icon="cloud-upload" label="Post to the ledger" loading={busy} disabled={!range} onPress={post} /></View>}
      {!isAcc && <Text style={{ color: C.soft, marginVertical: 8 }}>Only the Accountant can post. You can see here what has and has not been posted.</Text>}
      {result && <Card style={{ marginBottom: 12, backgroundColor: C.goodSoft }}>{describeResult(result).map((l, i) => <Text key={i} style={{ color: C.ink, marginBottom: 2 }}>{l}</Text>)}</Card>}

      {data && data.errors.length > 0 && (
        <Card style={{ marginBottom: 12, backgroundColor: C.badSoft }}>
          <SectionTitle>Could not be posted ({data.errors.length})</SectionTitle>
          {data.errors.map((e) => (<View key={e.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ fontWeight: '700', color: C.bad }}>{SOURCE_LABEL[e.source_type] ?? e.source_type} {e.source_id}</Text><Text style={{ color: C.ink, fontSize: 12 }}>{e.error}</Text><Text style={{ color: C.faint, fontSize: 11 }}>{dateTimeOf(e.created_at)}</Text>
          </View>))}
          {isAcc && <View style={{ marginTop: 8 }}><Btn small kind="soft" icon="refresh" label="Retry all" disabled={busy} onPress={() => run(fin.retryPostings().then((r) => setOk(`${r.cleared} cleared, ${r.still_failing} still failing`)), 'Retried')} /></View>}
        </Card>)}

      <View style={{ marginBottom: 24 }}><Btn kind="ghost" icon="swap-horizontal" label="Inter-branch stock transfers" onPress={() => router.navigate('/finance/accounting/transfer' as never)} /></View>
    </Screen>
  );
}
