import React, { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { saveCsv, toCsv } from '@/lib/csv';
import { METHOD_LABEL, ugx } from '@/lib/money';
import { canManage } from '@/lib/permissions';
import { shiftsCsvRows, varianceLabel } from '@/lib/shiftReport';
import { C, R, SHADOW } from '@/lib/theme';
import { dateTimeOf } from '@/lib/time';
import type { CashReport } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { useOutbox } from '@/context/Outbox';
import { usePolling } from '@/hooks/usePolling';
import {
  Badge, Btn, Card, Chip, Empty, ErrorBanner, Field, KV, Row, Screen, Segmented, SectionTitle, Sheet, SuccessBanner, Title, asInt, digits, useIsWide,
} from '@/components/ui';
import { ShiftReportSheet, varianceTone } from '@/components/ShiftReportSheet';

const FLOATS = [0, 50_000, 100_000, 200_000];
const DENOMS = [50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100, 50];
const PAY_IN_REASONS = ['Float top-up', 'Owner deposit', 'Change from bank'];
const PAY_OUT_REASONS = ['Bought ice', 'Bought milk or supplies', 'Paid a supplier', 'Transport', 'Bank deposit'];

type Tab = 'drawer' | 'history';

export default function Cash() {
  const { user, location, locations } = useAuth();
  const [histLoc, setHistLoc] = useState<number | null>(null);
  const { online } = useNetwork();
  const outbox = useOutbox();
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);
  const [tab, setTab] = useState<Tab>('drawer');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [float, setFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [move, setMove] = useState<'pay_in' | 'pay_out' | null>(null);
  const [closing, setClosing] = useState(false);
  const [report, setReport] = useState<CashReport | null>(null);

  const cur = usePolling(() => api.cashCurrent(), 20000, [], ['orders', 'payments']);
  const hist = usePolling(() => (manager ? api.cashHistory(30, histLoc) : Promise.resolve([] as CashReport[])), 0, [manager, histLoc]);
  const s = cur.data;

  const flash = (t: string) => { setMsg(t); setTimeout(() => setMsg(null), 3000); };
  const guard = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const openDrawer = () => guard(async () => { await api.cashOpen(asInt(float)); setFloat(''); flash('Drawer opened'); await cur.refresh(true); });

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={cur.loading && !!s} onRefresh={() => { void cur.refresh(); void hist.refresh(); }} />}>
        <Title sub={`${location ? `${location.name} · ` : ''}${s ? `open since ${dateTimeOf(s.opened_at)}` : 'count the till at the start and end of every shift'}`}>Cash drawer</Title>
        {manager && (
          <View style={{ maxWidth: 340 }}>
            <Segmented<Tab> value={tab} onChange={setTab} options={[{ value: 'drawer', label: 'This shift' }, { value: 'history', label: 'Past shifts' }]} />
          </View>
        )}
        {msg && <SuccessBanner text={msg} />}
        {(err || cur.error) && <ErrorBanner text={(err ?? cur.error) as string} onRetry={() => { setErr(null); void cur.refresh(); }} />}

        {tab === 'drawer' && !s && !cur.loading && (
          <Card style={{ maxWidth: 560 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
              <View style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: C.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="lock-closed" size={24} color={C.brand} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>The drawer is closed</Text>
                <Text style={{ color: C.soft }}>Count the cash in the till, then open the shift.</Text>
              </View>
            </View>
            <Field label="Opening float (UGX)" value={float} onChangeText={(v) => setFloat(digits(v))} keyboardType="number-pad" placeholder="0" />
            <Row style={{ flexWrap: 'wrap', marginBottom: 14 }}>
              {FLOATS.map((f) => <Chip key={f} label={f === 0 ? 'No float' : ugx(f)} active={asInt(float) === f && float !== ''} onPress={() => setFloat(String(f))} />)}
            </Row>
            <Btn label="Open drawer" icon="lock-open" loading={busy} disabled={!online} onPress={openDrawer} />
          </Card>
        )}

        {tab === 'drawer' && s && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
            <View style={{ flexBasis: 360, flexGrow: 1 }}>
              <View style={{ backgroundColor: C.sidebar, borderRadius: R.xl, padding: 20, marginBottom: 12, ...SHADOW }}>
                <Text style={{ color: C.sidebarText, fontWeight: '600' }}>Cash that should be in the drawer</Text>
                <Text style={{ color: '#fff', fontSize: 36, fontWeight: '800', marginTop: 4 }}>{ugx(s.expected_cash)}</Text>
                <Text style={{ color: C.sidebarText, marginTop: 2 }}>Opened by {s.opened_by ?? '–'} · {s.orders} orders this shift</Text>
                {outbox.items.length > 0 && <Text style={{ color: C.accent, fontWeight: '700', marginTop: 10 }}>{outbox.items.length} saved order{outbox.items.length === 1 ? '' : 's'} still to send. Send them before closing the shift so the count is right.</Text>}
                <Row style={{ marginTop: 16, flexWrap: 'wrap' }}>
                  <Btn small kind="accent" icon="add" label="Pay in" disabled={!online} onPress={() => setMove('pay_in')} />
                  <Btn small kind="accent" icon="remove" label="Pay out" disabled={!online} onPress={() => setMove('pay_out')} />
                  <Btn small kind="ghost" icon="lock-closed" label="Close shift" disabled={!online || outbox.items.length > 0} onPress={() => setClosing(true)} />
                </Row>
              </View>
              <Card>
                <SectionTitle>How that adds up</SectionTitle>
                <KV k="Opening float" v={ugx(s.opening_float)} />
                <KV k="+ Cash sales" v={ugx(s.cash_sales)} />
                <KV k="− Cash refunds" v={ugx(s.cash_refunds)} />
                <KV k="+ Pay-ins" v={ugx(s.pay_ins)} />
                <KV k="− Pay-outs" v={ugx(s.pay_outs)} />
                <KV k="Expected in drawer" v={ugx(s.expected_cash)} bold />
              </Card>
            </View>
            <View style={{ flexBasis: 320, flexGrow: 1 }}>
              <Card>
                <SectionTitle>Collected this shift</SectionTitle>
                {s.by_method.length === 0 ? <Text style={{ color: C.soft }}>No payments yet</Text> : s.by_method.map((m) => (
                  <KV key={m.method} k={`${METHOD_LABEL[m.method]} (${m.count})`} v={ugx(m.collected)} />
                ))}
                <Text style={{ color: C.faint, fontSize: 12, marginTop: 6 }}>Only cash goes in the drawer. Mobile money and card are banked separately.</Text>
              </Card>
              <Card>
                <SectionTitle>Pay-ins and pay-outs</SectionTitle>
                {s.movements.length === 0 ? <Text style={{ color: C.soft }}>None yet</Text> : s.movements.map((m) => (
                  <View key={m.id} style={{ paddingVertical: 6 }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{m.reason}</Text>
                      <Badge label={`${m.kind === 'pay_in' ? '+' : '−'} ${ugx(m.amount)}`} fg={m.kind === 'pay_in' ? C.good : C.bad} bg={m.kind === 'pay_in' ? C.goodSoft : C.badSoft} />
                    </Row>
                    <Text style={{ color: C.soft, fontSize: 12 }}>{m.by} · {dateTimeOf(m.at)}</Text>
                  </View>
                ))}
              </Card>
            </View>
          </View>
        )}

        {tab === 'history' && manager && (
          <>
            {locations.length > 1 && (
              <Row style={{ flexWrap: 'wrap', marginBottom: 8 }}>
                <Chip label="All branches" icon="location" active={histLoc === null} onPress={() => setHistLoc(null)} />
                {locations.map((l) => <Chip key={l.id} label={l.name} active={histLoc === l.id} onPress={() => setHistLoc(l.id)} />)}
              </Row>
            )}
            <Row style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <Text style={{ color: C.soft }}>{(hist.data ?? []).length} closed shifts</Text>
              <Btn small kind="soft" icon="download-outline" label="Export CSV" disabled={!(hist.data ?? []).length}
                onPress={() => saveCsv('breen-cash-shifts.csv', toCsv(shiftsCsvRows(hist.data ?? []))).catch((e: Error) => setErr(e.message))} />
            </Row>
            {hist.error && <ErrorBanner text={hist.error} onRetry={() => hist.refresh()} />}
            {(hist.data ?? []).length === 0 && !hist.loading && <Empty icon="wallet-outline" text="No closed shifts yet. Close the current shift to see it here." />}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {(hist.data ?? []).map((r) => {
                const tone = varianceTone(r.variance);
                return (
                  <View key={r.id} style={{ flexBasis: 320, flexGrow: 1, maxWidth: wide ? 520 : undefined }}>
                    <Card onPress={() => setReport(r)} style={{ marginBottom: 0 }}>
                      <Row style={{ justifyContent: 'space-between' }}>
                        <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{r.location ? `${r.location} · ` : ''}Shift #{r.id}</Text>
                        <Badge label={varianceLabel(r.variance)} fg={tone.fg} bg={tone.bg} />
                      </Row>
                      <Text style={{ color: C.soft, marginTop: 2 }}>{dateTimeOf(r.opened_at)} → {r.closed_at ? dateTimeOf(r.closed_at) : '…'}</Text>
                      <Text style={{ color: C.soft }}>{r.opened_by ?? '–'}{r.closed_by && r.closed_by !== r.opened_by ? ` / ${r.closed_by}` : ''}</Text>
                      <View style={{ marginTop: 8 }}>
                        <KV k="Gross sales" v={ugx(r.gross_sales)} />
                        <KV k="Expected cash" v={ugx(r.expected_cash)} />
                        <KV k="Counted" v={ugx(r.counted_cash)} />
                      </View>
                    </Card>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <MoveSheet kind={move} onClose={() => setMove(null)} busy={busy}
        onSave={(amount, reason) => guard(async () => { await api.cashMove(move as 'pay_in' | 'pay_out', amount, reason); setMove(null); flash(move === 'pay_in' ? 'Pay-in recorded' : 'Pay-out recorded'); await cur.refresh(true); })} />
      <CloseSheet visible={closing} report={s ?? null} onClose={() => setClosing(false)} busy={busy}
        onConfirm={(counted, note) => guard(async () => {
          const done = await api.cashClose(counted, note);
          setClosing(false); setReport(done); await cur.refresh(true); await hist.refresh(true);
        })} />
      <ShiftReportSheet report={report} onClose={() => setReport(null)} />
    </Screen>
  );
}

function MoveSheet({ kind, onClose, onSave, busy }: { kind: 'pay_in' | 'pay_out' | null; onClose: () => void; onSave: (amount: number, reason: string) => void; busy: boolean }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const out = kind === 'pay_out';
  const ok = asInt(amount) > 0 && reason.trim().length > 0;
  return (
    <Sheet visible={!!kind} onClose={() => { setAmount(''); setReason(''); onClose(); }} title={out ? 'Take cash out' : 'Put cash in'}
      footer={<Btn label={out ? 'Record pay-out' : 'Record pay-in'} kind={out ? 'danger' : 'good'} loading={busy} disabled={!ok}
        onPress={() => { onSave(asInt(amount), reason.trim()); setAmount(''); setReason(''); }} />}>
      <Text style={{ color: C.soft, marginBottom: 12 }}>{out ? 'Use this when cash leaves the drawer for the cafe, for example buying ice. It is recorded against your name.' : 'Use this when you add cash to the drawer, for example topping up the float.'}</Text>
      <Field label="Amount (UGX)" value={amount} onChangeText={(v) => setAmount(digits(v))} keyboardType="number-pad" placeholder="0" />
      <Field label="What is it for?" value={reason} onChangeText={setReason} placeholder={out ? 'e.g. Bought ice' : 'e.g. Float top-up'} />
      <Row style={{ flexWrap: 'wrap' }}>
        {(out ? PAY_OUT_REASONS : PAY_IN_REASONS).map((r) => <Chip key={r} label={r} active={reason === r} onPress={() => setReason(r)} />)}
      </Row>
    </Sheet>
  );
}

function CloseSheet({ visible, report, onClose, onConfirm, busy }: {
  visible: boolean; report: CashReport | null; onClose: () => void; onConfirm: (counted: number, note: string) => void; busy: boolean;
}) {
  const [mode, setMode] = useState<'count' | 'total'>('count');
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [total, setTotal] = useState('');
  const [note, setNote] = useState('');
  const counted = useMemo(
    () => (mode === 'total' ? asInt(total) : DENOMS.reduce((a, d) => a + d * asInt(counts[d] ?? ''), 0)),
    [mode, total, counts],
  );
  const expected = report?.expected_cash ?? 0;
  const variance = counted - expected;
  const entered = mode === 'total' ? total !== '' : Object.values(counts).some((v) => v !== '');
  const tone = varianceTone(variance);
  const canClose = entered && (variance === 0 || note.trim().length > 0);

  return (
    <Sheet visible={visible} onClose={onClose} title="Close shift and count the drawer" tall
      footer={<Btn label="Close shift" icon="lock-closed" loading={busy} disabled={!canClose} onPress={() => onConfirm(counted, note.trim())} />}>
      <Text style={{ color: C.soft, marginBottom: 12 }}>Count every note and coin in the drawer. The app compares it with what the system expects.</Text>
      <Segmented<'count' | 'total'> value={mode} onChange={setMode} options={[{ value: 'count', label: 'Count notes and coins' }, { value: 'total', label: 'Enter the total' }]} />
      {mode === 'total' ? (
        <Field label="Total cash counted (UGX)" value={total} onChangeText={(v) => setTotal(digits(v))} keyboardType="number-pad" placeholder="0" />
      ) : (
        <View style={{ backgroundColor: C.card, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, marginBottom: 12 }}>
          {DENOMS.map((d, i) => (
            <View key={d} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: C.line, gap: 10 }}>
              <Text style={{ width: 84, fontWeight: '700', color: C.ink }}>{ugx(d).replace('UGX ', '')}</Text>
              <Text style={{ color: C.soft }}>×</Text>
              <TextInput value={counts[d] ?? ''} onChangeText={(v) => setCounts((c) => ({ ...c, [d]: digits(v) }))} keyboardType="number-pad" placeholder="0"
                placeholderTextColor={C.faint} accessibilityLabel={`Number of ${d} shilling notes or coins`}
                style={{ width: 72, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: C.surface2, color: C.ink, textAlign: 'center', fontSize: 16 }} />
              <Text style={{ flex: 1, textAlign: 'right', color: C.soft }}>{asInt(counts[d] ?? '') ? ugx(d * asInt(counts[d] ?? '')) : ''}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={{ backgroundColor: entered ? tone.bg : C.mute, borderRadius: R.lg, padding: 14, marginBottom: 12 }}>
        <KV k="Counted" v={ugx(counted)} bold />
        <KV k="Expected" v={ugx(expected)} />
        {entered && <Text style={{ color: tone.fg, fontWeight: '800', marginTop: 6, fontSize: 16 }}>{varianceLabel(variance)}</Text>}
      </View>
      <Field label={variance !== 0 && entered ? 'Why is it different? (required)' : 'Note (optional)'} value={note} onChangeText={setNote} multiline
        placeholder={variance !== 0 && entered ? 'e.g. Gave wrong change to a customer' : ''} error={entered && variance !== 0 && !note.trim() ? 'Add a short explanation to close' : undefined} />
    </Sheet>
  );
}
