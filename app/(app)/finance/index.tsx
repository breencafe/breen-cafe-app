import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { limitedHome } from '@/lib/financeAccess';
import { fin } from '@/lib/financeApi';
import type { Dashboard, FinNotifications } from '@/lib/financeTypes';
import { PRESET_LABEL, RangePreset, pct, rangeFor } from '@/lib/financeUi';
import { compactUgx, ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, DateField, Field, KV, Row, Screen, SectionTitle, Stat, Title, useIsWide } from '@/components/ui';
import { Grid, UseBar, toneColors } from '@/components/finance/bits';
import { dateTimeOf } from '@/lib/time';
import { Redirect } from 'expo-router';

const PRESETS: RangePreset[] = ['today', 'week', 'month', 'prev_month', 'quarter', 'year', 'custom'];

export default function FinanceDashboard() {
  const { me, decision } = useFinanceAccess();
  if (decision === 'limited' && me) return <Redirect href={limitedHome(me) as never} />;
  if (!me) return null;
  return <Body />;
}

function Body() {
  const { user, locations } = useAuth();
  const { me } = useFinanceAccess();
  const router = useRouter(); const wide = useIsWide();
  const [preset, setPreset] = useState<RangePreset>('month');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [branch, setBranch] = useState<number | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [notes, setNotes] = useState<FinNotifications | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const range = useMemo(() => rangeFor(preset, new Date(), custom), [preset, custom]);
  const myBranches = useMemo(() => locations.filter((l) => me?.branches.includes(l.id)), [locations, me]);
  const isCeo = !!me?.is_ceo;

  const load = useCallback(() => {
    if (!range) return;
    setLoading(true); setErr(null);
    Promise.all([fin.dashboard(range.from, range.to, branch), fin.notifications(6).catch(() => null)])
      .then(([d, n]) => { setData(d); setNotes(n); })
      .catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [range, branch]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const t = data?.totals;
  const cash = data?.banks.filter((b) => b.kind === 'cash').reduce((s, b) => s + b.balance, 0) ?? 0;
  const bank = data?.banks.filter((b) => b.kind !== 'cash').reduce((s, b) => s + b.balance, 0) ?? 0;
  const noAccounts = !!data && data.banks.length === 0;
  const bud = data?.budget;
  const markRead = () => fin.markRead().then(load).catch(() => {});

  return (
    <Screen scroll>
      <Title sub={isCeo ? 'Owner / CEO view' : 'Accountant view'} right={loading ? <Text style={{ color: C.soft }}>Updating…</Text> : undefined}>Finance & Accounting</Title>

      {/* what needs this person first */}
      {isCeo && t && (
        <Card style={{ marginBottom: 14, backgroundColor: t.pending_ceo > 0 ? C.warnSoft : C.card }} onPress={() => router.navigate('/finance/approvals' as never)}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{t.pending_ceo > 0 ? `${t.pending_ceo} requisition${t.pending_ceo === 1 ? '' : 's'} waiting for your approval` : 'Nothing is waiting for your approval'}</Text>
              <Text style={{ color: C.soft, marginTop: 2 }}>Open the approval centre</Text>
            </View>
            <Text style={{ color: C.brand, fontWeight: '800' }}>Open</Text>
          </Row>
        </Card>
      )}
      {!isCeo && t && (
        <Card style={{ marginBottom: 14 }} onPress={() => router.navigate('/finance/requisitions' as never)}>
          <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{t.pending_requisitions} requisition{t.pending_requisitions === 1 ? '' : 's'} in review</Text>
          <Text style={{ color: C.soft, marginTop: 2 }}>{t.pending_ceo} with the CEO · tap to open the requisitions</Text>
        </Card>
      )}

      {/* filters */}
      <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {PRESETS.map((p) => <Chip key={p} label={PRESET_LABEL[p]} active={preset === p} onPress={() => setPreset(p)} />)}
      </Row>
      {preset === 'custom' && (
        <Row style={{ gap: 8, marginBottom: 8 }}>
          <View style={{ flex: 1 }}><DateField label="From" value={custom.from} onChangeText={(v) => setCustom((c) => ({ ...c, from: v }))} placeholder="2026-11-01" autoCapitalize="none" /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={custom.to} onChangeText={(v) => setCustom((c) => ({ ...c, to: v }))} placeholder="2026-11-30" autoCapitalize="none" /></View>
        </Row>
      )}
      {preset === 'custom' && !range && <Text style={{ color: C.warn, marginBottom: 8 }}>Enter a valid start and end date.</Text>}
      {(isCeo || myBranches.length > 1) && (
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
          <Chip label="All branches" active={branch === null} onPress={() => setBranch(null)} />
          {(isCeo ? locations.filter((l) => l.active !== false) : myBranches).map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => setBranch(l.id)} />)}
        </Row>
      )}

      {err && <ErrorBanner text={err} onRetry={load} />}

      {t && (
        <>
          <Grid wide={wide}>
            <Stat label="Revenue" value={ugx(t.revenue)} sub={`${t.orders} orders, after refunds`} icon="cash" />
            <Stat label="Expenditure" value={ugx(t.expenditure)} sub="Payments made through Finance" icon="card" />
            <Stat label="Gross profit" value={ugx(t.gross_profit)} sub="Revenue less cost of goods" icon="trending-up" color={t.gross_profit < 0 ? C.bad : undefined} />
            <Stat label="Net profit" value={ugx(t.net_profit)} sub="Gross profit less expenditure" icon="podium" color={t.net_profit < 0 ? C.bad : C.good} />
            <Stat label="Cash balances" value={ugx(cash)} sub={noAccounts ? 'No cash accounts set up yet' : 'From the ledger'} icon="wallet" />
            <Stat label="Bank & mobile money" value={ugx(bank)} sub={noAccounts ? 'No bank accounts set up yet' : 'From the ledger'} icon="business" />
            <Stat label="Owed to suppliers" value={ugx(data!.invoices.outstanding)} sub={`${data!.invoices.count} open · ${ugx(data!.invoices.overdue_amount)} overdue`} icon="receipt" color={data!.invoices.overdue_count > 0 ? C.warn : undefined} />
            <Stat label="Approved commitments" value={ugx(t.committed)} sub="Approved, not yet paid" icon="lock-closed" />
            <Stat label="Pending requisitions" value={String(t.pending_requisitions)} sub="Being reviewed" icon="hourglass" />
            <Stat label="Pending CEO approval" value={String(t.pending_ceo)} sub="Ready for decision" icon="alert-circle" color={t.pending_ceo > 0 ? C.warn : undefined} />
          </Grid>

          <Card style={{ marginBottom: 14 }}>
            <SectionTitle>Budget use, {range ? range.to.slice(0, 4) : ''}</SectionTitle>
            {bud && bud.budget > 0 ? (
              <>
                <UseBar used={bud.spent} committed={bud.committed} budget={bud.budget} />
                <Text style={{ color: C.soft, marginTop: 8 }}>{pct(bud.spent + bud.committed, bud.budget)}% used or committed · {ugx(bud.budget - bud.spent - bud.committed)} left of {ugx(bud.budget)}</Text>
              </>
            ) : <Text style={{ color: C.soft }}>No active budget for this year and branch yet.</Text>}
          </Card>

          {data!.branches.length > 1 && (
            <>
              <SectionTitle>Branch performance</SectionTitle>
              {data!.branches.map((b) => (
                <Card key={b.id} style={{ marginBottom: 8 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{b.name}</Text>
                    <Text style={{ color: b.net_profit < 0 ? C.bad : C.good, fontWeight: '800' }}>{compactUgx(b.net_profit)} net</Text>
                  </Row>
                  <KV k="Revenue" v={ugx(b.revenue)} /><KV k="Gross profit" v={ugx(b.gross_profit)} /><KV k="Expenditure" v={ugx(b.expenditure)} />
                  <KV k="Requisitions in review / with CEO" v={`${b.pending_requisitions} / ${b.pending_ceo}`} />
                </Card>
              ))}
            </>
          )}

          <SectionTitle>Recent payments</SectionTitle>
          {data!.payments.length === 0 ? <Card><Empty icon="card-outline" text="No payments recorded yet." /></Card> : data!.payments.map((p) => {
            const c = toneColors(p.status === 'successful' ? 'good' : p.status === 'failed' ? 'bad' : 'warn');
            return (
              <Card key={p.id} style={{ marginBottom: 8 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.ink }}>{p.voucher}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{p.payment_date} · {p.method.replace('_', ' ')}</Text></View>
                  <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(p.amount)}</Text>
                  <Badge label={p.status} fg={c.fg} bg={c.bg} />
                </Row>
              </Card>
            );
          })}
          <Text style={{ color: C.faint, fontSize: 12, marginTop: 6 }}>{data!.expenditure_basis}</Text>
        </>
      )}

      {notes && notes.rows.length > 0 && (
        <Card style={{ marginTop: 14 }}>
          <SectionTitle right={notes.unread > 0 ? <Btn small kind="soft" label="Mark all read" onPress={markRead} /> : undefined}>Notifications{notes.unread > 0 ? ` (${notes.unread})` : ''}</SectionTitle>
          {notes.rows.map((n) => (
            <Pressable2 key={n.id} unread={!n.read_at} title={n.title} body={n.body} when={dateTimeOf(n.created_at)}
              onPress={n.entity === 'requisition' && n.entity_id ? () => router.navigate(`/finance/requisitions/${n.entity_id}` as never) : undefined} />
          ))}
        </Card>
      )}
      <Text style={{ color: C.faint, fontSize: 12, marginTop: 14 }}>Signed in as {user?.name}.</Text>
    </Screen>
  );
}

function Pressable2({ unread, title, body, when, onPress }: { unread: boolean; title: string; body: string; when: string; onPress?: () => void }) {
  return (
    <View style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
      <Text onPress={onPress} style={{ fontWeight: unread ? '800' : '600', color: C.ink }}>{title}</Text>
      <Text style={{ color: C.soft }} numberOfLines={2}>{body}</Text>
      <Text style={{ color: C.faint, fontSize: 11, marginTop: 2 }}>{when}</Text>
    </View>
  );
}
