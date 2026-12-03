import React, { useEffect, useMemo, useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import * as Print from 'expo-print';
import { api } from '@/lib/api';
import { saveCsv, toCsv, eat } from '@/lib/csv';
import { MEALS, NO_RATES, eachDay, fmtDay, mealCsvRows, mealMoney, mealRate, mealReportHtml, periodLabel, pricesSet } from '@/lib/meals';
import { ugx } from '@/lib/money';
import { C, R, SHADOW } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import type { MealKind, MealRates } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { usePolling } from '@/hooks/usePolling';
import {
  Btn, Card, Chip, Empty, ErrorBanner, Field, Row, Segmented, SectionTitle, Sheet, Stat, SuccessBanner, asInt, digits, useIsWide,
} from '@/components/ui';
import { MEAL_COLOR, PRESETS, presetRange, type Preset } from './shared';

/* ------------------------------------------------------------------ report */

export function ReportTab() {
  const { settings, locations } = useAuth();
  const [loc, setLoc] = useState<number | null>(null);
  const wide = useIsWide();
  const [preset, setPreset] = useState<Preset>('month');
  const [meal, setMeal] = useState<'both' | MealKind>('both');
  const [err, setErr] = useState<string | null>(null);
  const [from, to] = presetRange(preset);
  const kind: MealKind | null = meal === 'both' ? null : meal;
  const rep = usePolling(() => api.mealReport(from, to, kind, loc), 0, [preset, meal, loc]);
  const ratesQ = usePolling(() => api.mealRates(), 0);
  const rates: MealRates = ratesQ.data ?? NO_RATES;
  const r = rep.data;

  const days = useMemo(() => (r ? eachDay(r.from, r.to) : []), [r]);
  const byDay = useMemo(() => new Map((r?.daily ?? []).map((d) => [d.date, d])), [r]);
  const maxDay = Math.max(1, ...(r?.daily ?? []).map((d) => d.breakfast + d.lunch));
  const topClass = Math.max(1, ...(r?.by_class ?? []).map((c) => c.plates));
  const money = r ? mealMoney(rates, r.breakfast, r.lunch) : { cost: 0, charge: 0 };
  const show = (k: MealKind) => !kind || kind === k;
  const run = (fn: () => Promise<unknown>) => { setErr(null); fn().catch((e: Error) => setErr(e.message)); };

  return (
    <>
      <Row style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        {(Object.keys(PRESETS) as Preset[]).map((p) => <Chip key={p} label={PRESETS[p]} active={preset === p} onPress={() => setPreset(p)} />)}
      </Row>
      {locations.length > 1 && (
        <Row style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          <Chip label="All branches" icon="location" active={loc === null} onPress={() => setLoc(null)} />
          {locations.map((l) => <Chip key={l.id} label={l.name} active={loc === l.id} onPress={() => setLoc(l.id)} />)}
        </Row>
      )}
      <View style={{ maxWidth: 380 }}>
        <Segmented<'both' | MealKind> value={meal} onChange={setMeal} options={[{ value: 'both', label: 'Both meals' }, { value: 'breakfast', label: 'Breakfast' }, { value: 'lunch', label: 'Lunch' }]} />
      </View>
      {(err || rep.error) && <ErrorBanner text={(err ?? rep.error) as string} onRetry={() => { setErr(null); void rep.refresh(); }} />}
      {r && (
        <>
          <Row style={{ marginBottom: 12, flexWrap: 'wrap' }}>
            <Btn small kind="soft" icon="download-outline" label="Export CSV" onPress={() => run(() => saveCsv(`breen-school-meals-${r.from}_to_${r.to}.csv`, toCsv(mealCsvRows(r, kind, settings, rates))))} />
            <Btn small kind="soft" icon="people-outline" label="Card attendance CSV" onPress={() => run(async () => {
              const rows = await api.mealServesList(r.from, r.to, loc);
              if (!rows.length) throw new Error('No card servings in this period.');
              await saveCsv(`breen-meal-attendance-${r.from}_to_${r.to}.csv`, toCsv([
                ['Date', 'Time (EAT)', 'Branch', 'Card', 'Name', 'Type', 'Class', 'Meal', 'Served by'],
                ...rows.map((x) => [x.date, eat(x.served_at).slice(11), x.location, x.card_no, x.name, x.type, x.class, x.meal, x.served_by]),
              ]));
            })} />
            <Btn small kind="soft" icon="print-outline" label="Print / PDF" onPress={() => run(() => Print.printAsync({ html: mealReportHtml(r, kind, settings, rates) }))} />
            <Text style={{ color: C.soft, fontSize: 12 }}>{periodLabel(r, kind)}</Text>
          </Row>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
            <Stat icon="restaurant" label="Plates served" value={String(r.plates)} sub={[show('breakfast') && `${r.breakfast} breakfast`, show('lunch') && `${r.lunch} lunch`].filter(Boolean).join(' · ')} />
            <Stat icon="calendar" label="Serving days" value={String(r.serving_days)} sub={`of ${days.length} days`} />
            <Stat icon="analytics" label="Average per day" value={String(r.serving_days ? Math.round(r.plates / r.serving_days) : 0)} sub="on serving days" />
            <Stat icon="cash" label="Food cost" value={money.cost ? ugx(money.cost) : '–'} sub={money.charge ? `Invoice value ${ugx(money.charge)}` : 'Set prices above'} />
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
            <View style={{ flexBasis: wide ? 560 : 300, flexGrow: 2 }}>
              <Card>
                <SectionTitle>Plates per day</SectionTitle>
                {r.plates === 0 ? <Empty icon="bar-chart-outline" text="No meals recorded in this period" /> : (
                  <>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 170, gap: days.length > 20 ? 2 : 6 }}>
                      {days.map((d, i) => {
                        const x = byDay.get(d); const b = show('breakfast') ? x?.breakfast ?? 0 : 0; const l = show('lunch') ? x?.lunch ?? 0 : 0;
                        const h = ((b + l) / maxDay) * 140;
                        return (
                          <View key={d} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' }} accessibilityLabel={`${fmtDay(d)}: ${b + l} plates`}>
                            <View style={{ width: '100%', maxWidth: 30, height: b + l ? Math.max(3, h) : 2, borderRadius: 4, overflow: 'hidden', backgroundColor: C.mute }}>
                              {l > 0 && <View style={{ flex: l, backgroundColor: MEAL_COLOR.lunch }} />}
                              {b > 0 && <View style={{ flex: b, backgroundColor: MEAL_COLOR.breakfast }} />}
                            </View>
                            <Text style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>{days.length > 20 && i % 3 !== 0 ? '' : d.slice(8)}</Text>
                          </View>
                        );
                      })}
                    </View>
                    <Row style={{ marginTop: 8 }}>
                      {MEALS.filter((m) => show(m.key)).map((m) => (
                        <Row key={m.key} style={{ gap: 5 }}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: MEAL_COLOR[m.key] }} /><Text style={{ color: C.soft, fontSize: 12 }}>{m.label}</Text></Row>
                      ))}
                    </Row>
                  </>
                )}
              </Card>
              <Card>
                <SectionTitle>Day by day</SectionTitle>
                <View style={{ flexDirection: 'row', paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: C.line }}>
                  <Text style={{ flex: 1, color: C.soft, fontWeight: '700' }}>Date</Text>
                  {show('breakfast') && <Text style={{ width: 84, textAlign: 'right', color: C.soft, fontWeight: '700' }}>Breakfast</Text>}
                  {show('lunch') && <Text style={{ width: 64, textAlign: 'right', color: C.soft, fontWeight: '700' }}>Lunch</Text>}
                  <Text style={{ width: 60, textAlign: 'right', color: C.soft, fontWeight: '700' }}>Total</Text>
                </View>
                {r.daily.length === 0 ? <Text style={{ color: C.soft, paddingTop: 10 }}>Nothing recorded</Text> : r.daily.map((d) => (
                  <View key={d.date} style={{ flexDirection: 'row', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: C.line }}>
                    <Text style={{ flex: 1, color: C.ink }}>{fmtDay(d.date)}</Text>
                    {show('breakfast') && <Text style={{ width: 84, textAlign: 'right', color: C.ink }}>{d.breakfast}</Text>}
                    {show('lunch') && <Text style={{ width: 64, textAlign: 'right', color: C.ink }}>{d.lunch}</Text>}
                    <Text style={{ width: 60, textAlign: 'right', color: C.ink, fontWeight: '700' }}>{d.breakfast + d.lunch}</Text>
                  </View>
                ))}
                <View style={{ flexDirection: 'row', paddingTop: 8 }}>
                  <Text style={{ flex: 1, fontWeight: '800', color: C.ink }}>Total</Text>
                  {show('breakfast') && <Text style={{ width: 84, textAlign: 'right', fontWeight: '800', color: C.ink }}>{r.breakfast}</Text>}
                  {show('lunch') && <Text style={{ width: 64, textAlign: 'right', fontWeight: '800', color: C.ink }}>{r.lunch}</Text>}
                  <Text style={{ width: 60, textAlign: 'right', fontWeight: '800', color: C.ink }}>{r.plates}</Text>
                </View>
              </Card>
            </View>
            <View style={{ flexBasis: 300, flexGrow: 1 }}>
              <Card>
                <SectionTitle right={<Text style={{ color: C.soft, fontSize: 12 }}>plates in period</Text>}>By class</SectionTitle>
                {r.by_class.length === 0 ? <Text style={{ color: C.soft }}>No plates recorded</Text> : r.by_class.map((c) => (
                  <View key={c.class || 'none'} style={{ paddingVertical: 7 }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Text style={{ fontWeight: '700', color: C.ink }}>{c.class || 'No class'}</Text>
                      <Text style={{ fontWeight: '800', color: C.ink }}>{c.plates}</Text>
                    </Row>
                    <View style={{ height: 8, borderRadius: 4, backgroundColor: C.mute, marginTop: 5, overflow: 'hidden', flexDirection: 'row', width: `${Math.max(4, (c.plates / topClass) * 100)}%` }}>
                      {show('breakfast') && c.breakfast > 0 && <View style={{ flex: c.breakfast, backgroundColor: MEAL_COLOR.breakfast }} />}
                      {show('lunch') && c.lunch > 0 && <View style={{ flex: c.lunch, backgroundColor: MEAL_COLOR.lunch }} />}
                    </View>
                    {!kind && <Text style={{ color: C.soft, fontSize: 11, marginTop: 3 }}>{c.breakfast} breakfast · {c.lunch} lunch</Text>}
                  </View>
                ))}
              </Card>
              {(r.by_holder?.length ?? 0) > 0 && (
                <Card>
                  <SectionTitle>Who was served</SectionTitle>
                  {r.by_holder!.map((h) => (
                    <Row key={h.holder} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
                      <Text style={{ color: C.ink }}>{h.holder === 'student' ? 'Students (meal cards)' : h.holder === 'staff' ? 'Staff (meal cards)' : 'Counted by hand, no card'}</Text>
                      <Text style={{ fontWeight: '800', color: C.ink }}>{h.plates}</Text>
                    </Row>
                  ))}
                </Card>
              )}
              {loc === null && (r.by_location?.length ?? 0) > 1 && (
                <Card>
                  <SectionTitle>By branch</SectionTitle>
                  {r.by_location!.map((b) => (
                    <View key={b.location_id} style={{ paddingVertical: 5 }}>
                      <Row style={{ justifyContent: 'space-between' }}>
                        <Text style={{ fontWeight: '700', color: C.ink }}>{b.name}</Text>
                        <Text style={{ fontWeight: '800', color: C.ink }}>{b.plates}</Text>
                      </Row>
                      {!kind && <Text style={{ color: C.soft, fontSize: 11 }}>{b.breakfast} breakfast · {b.lunch} lunch</Text>}
                    </View>
                  ))}
                </Card>
              )}
              {money.charge > 0 && (
                <Card>
                  <SectionTitle>Money</SectionTitle>
                  <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: C.soft }}>Amount to invoice the school</Text><Text style={{ fontWeight: '800', color: C.ink }}>{ugx(money.charge)}</Text></Row>
                  <Row style={{ justifyContent: 'space-between', marginTop: 6 }}><Text style={{ color: C.soft }}>Food cost</Text><Text style={{ fontWeight: '700', color: C.ink }}>{ugx(money.cost)}</Text></Row>
                  <Row style={{ justifyContent: 'space-between', marginTop: 6 }}><Text style={{ color: C.soft }}>Margin</Text><Text style={{ fontWeight: '800', color: money.charge - money.cost >= 0 ? C.good : C.bad }}>{ugx(money.charge - money.cost)}</Text></Row>
                </Card>
              )}
            </View>
          </View>
        </>
      )}
    </>
  );
}

