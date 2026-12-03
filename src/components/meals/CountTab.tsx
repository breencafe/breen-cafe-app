import React, { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { MEALS, NO_RATES, fmtDay, mealMoney, mealRate, pricesSet } from '@/lib/meals';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import type { MealKind, MealLog, MealRates } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { usePolling } from '@/hooks/usePolling';
import { Btn, Card, Chip, ErrorBanner, Row, Stat, SuccessBanner, asInt, digits } from '@/components/ui';
import { MEAL_COLOR } from './shared';

const keyOf = (meal: MealKind, cls: string) => `${meal}|${cls}`;

function QtyBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const n = asInt(value);
  const btn = { width: 36, height: 40, textAlign: 'center', textAlignVertical: 'center', lineHeight: 40, fontSize: 22 } as const;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: n ? C.accent : C.line, borderRadius: 12, backgroundColor: n ? C.accentSoft : C.card, overflow: 'hidden' }}>
      <Text onPress={() => onChange(String(Math.max(0, n - 1)))} accessibilityLabel={`${label}, one less`} style={[btn, { color: C.soft }]}>−</Text>
      <TextInput value={value} onChangeText={(v) => onChange(digits(v))} keyboardType="number-pad" placeholder="0" placeholderTextColor={C.faint}
        accessibilityLabel={label} selectTextOnFocus style={{ width: 62, height: 40, textAlign: 'center', fontSize: 17, fontWeight: '800', color: C.ink, paddingVertical: 0 }} />
      <Text onPress={() => onChange(String(n + 1))} accessibilityLabel={`${label}, one more`} style={[btn, { color: C.brand }]}>+</Text>
    </View>
  );
}

/** Daily totals by class for people served WITHOUT a meal card. Card servings are added automatically. */
export function CountTab({ manager }: { manager: boolean }) {
  const { location } = useAuth();
  const { online } = useNetwork();
  const loc = location?.id ?? null;
  const today = ymd(new Date());
  const minDate = manager ? '2000-01-01' : ymd(addDays(new Date(), -3));
  const [date, setDate] = useState(today);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const classes = usePolling(() => api.mealClasses(), 0);
  const day = usePolling(() => api.mealDay(date, loc), 0, [date, loc]);
  const cards = usePolling(() => api.mealCardCounts(date, loc), 20000, [date, loc]);
  const ratesQ = usePolling(() => (manager ? api.mealRates() : Promise.resolve(NO_RATES)), 0, [manager]);
  const rates: MealRates = ratesQ.data ?? NO_RATES;

  const saved = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of day.data ?? []) m[keyOf(l.meal, l.class_name)] = l.quantity;
    return m;
  }, [day.data]);
  useEffect(() => {
    if (!day.data) return;
    const next: Record<string, string> = {};
    for (const l of day.data) next[keyOf(l.meal, l.class_name)] = String(l.quantity);
    setEdits(next);
  }, [day.data]);

  const names = useMemo(() => {
    const act = (classes.data ?? []).filter((c) => c.active).map((c) => c.name);
    const extra = Array.from(new Set((day.data ?? []).map((l: MealLog) => l.class_name))).filter((n) => n && !act.includes(n));
    return [...act, ...extra, ''];
  }, [classes.data, day.data]);

  const val = (meal: MealKind, cls: string) => edits[keyOf(meal, cls)] ?? '';
  const manual = (meal: MealKind) => names.reduce((a, n) => a + asInt(val(meal, n)), 0);
  const byCard = (meal: MealKind, holder?: 'student' | 'staff', cls?: string) =>
    (cards.data ?? []).filter((c) => c.meal === meal && (!holder || c.holder === holder) && (cls === undefined || c.class === cls)).reduce((a, c) => a + c.n, 0);
  const total = (meal: MealKind) => manual(meal) + byCard(meal);

  const changed = names.flatMap((n) => MEALS.map((m) => ({ meal: m.key, class: n, qty: asInt(val(m.key, n)) })))
    .filter((e) => e.qty !== (saved[keyOf(e.meal, e.class)] ?? 0));
  const dirty = changed.length > 0;
  const money = mealMoney(rates, total('breakfast'), total('lunch'));

  const save = async () => {
    setSaving(true); setErr(null);
    try { await api.mealSaveDay(date, changed, loc); setMsg('Saved'); setTimeout(() => setMsg(null), 2500); await day.refresh(true); }
    catch (e) { setErr((e as Error).message); } finally { setSaving(false); }
  };
  const copyYesterday = async () => {
    try {
      const prev = await api.mealDay(ymd(addDays(new Date(`${date}T12:00:00`), -1)), loc);
      if (!prev.length) { setErr('Nothing was counted by hand the day before.'); return; }
      const next: Record<string, string> = {};
      for (const l of prev) next[keyOf(l.meal, l.class_name)] = String(l.quantity);
      setErr(null); setEdits(next);
    } catch (e) { setErr((e as Error).message); }
  };
  const go = (n: number) => { const d = ymd(addDays(new Date(`${date}T12:00:00`), n)); if (d <= today && d >= minDate) setDate(d); };
  const label = date === today ? 'Today' : date === ymd(addDays(new Date(), -1)) ? 'Yesterday' : fmtDay(date);

  return (
    <>
      <Row style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <Chip label="‹ Earlier" onPress={() => go(-1)} />
        <View style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: C.brandSoft }}>
          <Text style={{ fontWeight: '800', color: C.brandDark }}>{label} · {fmtDay(date)}</Text>
        </View>
        <Chip label="Later ›" onPress={() => go(1)} />
        {date !== today && <Chip label="Today" onPress={() => setDate(today)} />}
      </Row>
      {msg && <SuccessBanner text={msg} />}
      {(err || day.error) && <ErrorBanner text={(err ?? day.error) as string} onRetry={() => { setErr(null); void day.refresh(); }} />}
      <Text style={{ color: C.soft, marginBottom: 10 }}>
        Type the plates served <Text style={{ fontWeight: '700', color: C.ink }}>without a meal card</Text>. Meals served by scanning a card are counted automatically, so do not count them again.
        {!manager ? ' You can correct the last 3 days; ask a manager for older dates.' : ''}
      </Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
        {MEALS.map((m) => (
          <Stat key={m.key} icon={m.icon} label={`${m.label} plates`} value={String(total(m.key))}
            sub={`${manual(m.key)} by hand · ${byCard(m.key)} by card${mealRate(rates, m.key, 'cost') ? ` · ${ugx(total(m.key) * mealRate(rates, m.key, 'cost'))} food cost` : ''}`} />
        ))}
        <Stat icon="people" label="Total plates" value={String(total('breakfast') + total('lunch'))} sub={pricesSet(rates) && money.charge ? `${ugx(money.charge)} to invoice` : undefined} />
      </View>

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, backgroundColor: C.surface2, borderBottomWidth: 1, borderBottomColor: C.line }}>
          <Text style={{ flex: 1, fontWeight: '700', color: C.soft }}>Class</Text>
          {MEALS.map((m) => (
            <View key={m.key} style={{ width: 150, flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
              <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: MEAL_COLOR[m.key] }} />
              <Text style={{ fontWeight: '700', color: C.soft }}>{m.label}</Text>
            </View>
          ))}
        </View>
        {names.map((n, i) => (
          <View key={n || 'none'} style={{ flexDirection: 'row', alignItems: 'center', padding: 10, paddingHorizontal: 12, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: C.ink, fontSize: 15 }}>{n || 'No class'}</Text>
              {n !== '' && MEALS.some((m) => byCard(m.key, 'student', n) > 0) && (
                <Text style={{ color: C.soft, fontSize: 11 }}>{MEALS.map((m) => `${byCard(m.key, 'student', n)} ${m.label.toLowerCase()}`).join(' · ')} by card</Text>
              )}
            </View>
            {MEALS.map((m) => (
              <View key={m.key} style={{ width: 150, alignItems: 'center' }}>
                <QtyBox value={val(m.key, n)} onChange={(v) => setEdits((e) => ({ ...e, [keyOf(m.key, n)]: v }))} label={`${n || 'No class'} ${m.label}`} />
              </View>
            ))}
          </View>
        ))}
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.accentSoft }}>
          <Text style={{ flex: 1, fontWeight: '700', color: C.ink }}>Staff (by card)</Text>
          {MEALS.map((m) => <Text key={m.key} style={{ width: 150, textAlign: 'center', fontWeight: '800', color: C.ink }}>{byCard(m.key, 'staff')}</Text>)}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, backgroundColor: C.surface2, borderTopWidth: 1, borderTopColor: C.line }}>
          <Text style={{ flex: 1, fontWeight: '800', color: C.ink }}>Total</Text>
          {MEALS.map((m) => <Text key={m.key} style={{ width: 150, textAlign: 'center', fontWeight: '800', fontSize: 17, color: C.ink }}>{total(m.key)}</Text>)}
        </View>
      </Card>

      <Row style={{ marginTop: 4, flexWrap: 'wrap' }}>
        <Btn icon="save" label={dirty ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Saved'} loading={saving} disabled={!dirty || !online} onPress={save} />
        <Btn kind="ghost" icon="copy-outline" label="Copy from the day before" onPress={copyYesterday} />
        {dirty && <Btn kind="ghost" icon="close" label="Discard" onPress={() => setEdits(Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, String(v)])))} />}
      </Row>
      {!online && <Text style={{ color: C.bad, marginTop: 8 }}>You are offline. Your numbers stay on this screen. Save once the connection is back.</Text>}
    </>
  );
}
