import React, { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { METHOD_LABEL, compactUgx, ugx } from '@/lib/money';
import { C, R, TYPE_LABEL } from '@/lib/theme';
import { saveCsv, toCsv } from '@/lib/csv';
import { addDays, humanDuration, ymd } from '@/lib/time';
import type { LocationSales, Summary } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { usePolling } from '@/hooks/usePolling';
import { BranchComparisonCard } from '@/components/BranchComparisonCard';
import { Btn, Card, Chip, Empty, ErrorBanner, KV, Row, Screen, Segmented, SectionTitle, Stat, Title, useIsWide } from '@/components/ui';

type Range = 'today' | '7d' | '30d' | 'month';
const RANGE_LABEL: Record<Range, string> = { today: 'today', '7d': 'the last 7 days', '30d': 'the last 30 days', month: 'this month' };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

const rangeDates = (r: Range): [string, string] => {
  const t = new Date();
  if (r === 'today') return [ymd(t), ymd(t)];
  if (r === '7d') return [ymd(addDays(t, -6)), ymd(t)];
  if (r === '30d') return [ymd(addDays(t, -29)), ymd(t)];
  return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(t)];
};
/** The period of equal length straight before the selected one, used for "vs previous" changes. */
const previousDates = ([from, to]: [string, string]): [string, string] => {
  const len = dayDiff(from, to);
  const prevTo = ymd(addDays(new Date(`${from}T12:00:00`), -1));
  const prevFrom = ymd(addDays(new Date(`${prevTo}T12:00:00`), -(len - 1)));
  return [prevFrom, prevTo];
};
const pct = (cur: number, prev?: number | null) => (prev && prev > 0 ? ((cur - prev) / prev) * 100 : null);

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

export default function Dashboard() {
  const { user } = useAuth();
  const wide = useIsWide();
  const [range, setRange] = useState<Range>('today');
  const [branch, setBranch] = useState<number | null>(null);
  const { locations } = useAuth();
  const [picked, setPicked] = useState<number | null>(null);

  const { data, error, loading, refresh } = usePolling(async () => {
    const cur = rangeDates(range);
    const [s, prev, byLoc] = await Promise.all([
      api.summary(cur[0], cur[1], branch),
      api.summary(...previousDates(cur), branch).catch(() => null),   // the comparison is a bonus; never block the dashboard on it
      api.locationSales(...cur).catch(() => [] as LocationSales[]),
    ]);
    return { s, prev, byLoc };
  }, 30000, [range, branch], ['orders', 'payments']);
  const s: Summary | undefined = data?.s;
  const prev: Summary | null | undefined = data?.prev;
  const byLoc: LocationSales[] = data?.byLoc ?? [];

  const daily = s?.daily.slice(-30) ?? [];
  const maxDay = Math.max(1, ...daily.map((d) => d.net));
  const sel = picked != null ? daily[picked] : null;
  const colBasis = wide ? 360 : 300;
  const first = user?.name?.split(' ')[0] ?? '';
  const exportCsv = () => {
    if (!s) return;
    const [from, to] = rangeDates(range);
    void saveCsv(`breen-sales-${from}_to_${to}.csv`, toCsv([
      ['Sales summary', `${from} to ${to}`],
      ['Orders', s.orders], ['Gross sales', s.gross_sales], ['Discounts', s.discounts], ['Delivery fees', s.delivery_fees], ['Refunds', s.refunds],
      ['Net sales', s.net_sales], ['Cost of goods sold', s.cogs], ['Gross profit', s.gross_profit], ['Margin %', s.margin_pct], ['Average order', s.avg_order],
      [],
      ['Branch', 'Orders', 'Gross', 'Refunds', 'Net'], ...byLoc.map((l) => [l.name, l.orders, l.gross, l.refunds, l.net]),
      [],
      ['Date', 'Orders', 'Net sales'], ...s.daily.map((d) => [d.date, d.orders, d.net]),
      [],
      ['Money collected', 'Payments', 'Collected', 'Refunded', 'Net'], ...s.by_method.map((m) => [METHOD_LABEL[m.method], m.count, m.collected, m.refunded, m.net]),
      [],
      ['Top sellers', 'Quantity', 'Revenue'], ...s.top_items.map((t) => [t.name, t.qty, t.revenue]),
    ]));
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={loading && !!s} onRefresh={() => refresh()} />}>
        <Title right={<Btn small kind="soft" icon="download-outline" label="Export" disabled={!s} onPress={exportCsv} />} sub={`Here is how the cafe is doing ${RANGE_LABEL[range]}.`}>{greeting()}{first ? `, ${first}` : ''}</Title>
        <View style={{ maxWidth: 420 }}>
          <Segmented<Range> value={range} onChange={(r) => { setRange(r); setPicked(null); }}
            options={[{ value: 'today', label: 'Today' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }, { value: 'month', label: 'This month' }]} />
        </View>
        {locations.length > 1 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Chip label="All branches" icon="location" active={branch === null} onPress={() => { setBranch(null); setPicked(null); }} />
            {locations.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => { setBranch(l.id); setPicked(null); }} />)}
          </View>
        )}
        {branch !== null && <Text style={{ color: C.faint, fontSize: 12, marginBottom: 8 }}>Sales cover this branch only. Purchases, suppliers and low-stock alerts cover all branches.</Text>}
        {error && <ErrorBanner text={error} onRetry={() => refresh()} />}

        {s && (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
              <Stat icon="cash" label="Net sales" value={ugx(s.net_sales)} delta={pct(s.net_sales, prev?.net_sales)} sub={`${s.orders} orders`} />
              <Stat icon="trending-up" label="Gross profit" value={ugx(s.gross_profit)} delta={pct(s.gross_profit, prev?.gross_profit)}
                sub={`${s.margin_pct}% margin`} color={s.gross_profit >= 0 ? C.good : C.bad} />
              <Stat icon="receipt" label="Average order" value={ugx(s.avg_order)} delta={pct(s.avg_order, prev?.avg_order)} sub={`${s.orders} orders`} />
              <Stat icon="pricetag" label="Discounts and refunds" value={ugx(s.discounts + s.refunds)} goodWhenUp={false}
                delta={pct(s.discounts + s.refunds, prev ? prev.discounts + prev.refunds : null)} sub={`${ugx(s.discounts)} off · ${ugx(s.refunds)} refunded`} />
            </View>
            {prev && <Text style={{ color: C.faint, fontSize: 12, marginTop: -4, marginBottom: 12 }}>Arrows compare with the previous {dayDiff(...rangeDates(range)) === 1 ? 'day' : `${dayDiff(...rangeDates(range))} days`}.</Text>}

            {(s.open_tabs.count > 0 || s.low_stock_count > 0 || s.supplier_owed > 0) && (
              <View style={{ backgroundColor: C.warnSoft, borderRadius: R.lg, padding: 14, marginBottom: 12, gap: 8, borderWidth: 1, borderColor: C.accent }}>
                <Row><Ionicons name="alert-circle" size={18} color={C.warn} /><Text style={{ fontWeight: '800', color: C.warn }}>Needs attention</Text></Row>
                {s.open_tabs.count > 0 && <Text style={{ color: C.ink }}>{s.open_tabs.count} order{s.open_tabs.count > 1 ? 's' : ''} not fully paid ({ugx(s.open_tabs.due)} due)</Text>}
                {s.low_stock_count > 0 && <Text style={{ color: C.ink }}>{s.low_stock_count} inventory item{s.low_stock_count > 1 ? 's are' : ' is'} at or below the minimum</Text>}
                {s.supplier_owed > 0 && <Text style={{ color: C.ink }}>{ugx(s.supplier_owed)} owed to suppliers</Text>}
              </View>
            )}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
              <View style={{ flexBasis: wide ? 560 : colBasis, flexGrow: 2 }}>
                <Card>
                  <SectionTitle right={sel ? <Text style={{ color: C.soft, fontSize: 13 }}>{sel.date} · {sel.orders} orders</Text> : undefined}>Net sales by day</SectionTitle>
                  {daily.length === 0 ? <Empty icon="bar-chart-outline" text="No sales in this period yet" /> : (
                    <>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: C.ink, marginBottom: 8 }}>{ugx(sel ? sel.net : s.net_sales)}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 160, gap: daily.length > 14 ? 3 : 8 }}>
                        {daily.map((d, i) => (
                          <Pressable key={d.date} onPress={() => setPicked(picked === i ? null : i)} accessibilityLabel={`${d.date}: ${ugx(d.net)}`}
                            style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
                            <View style={{ width: '100%', maxWidth: 36, height: Math.max(4, (d.net / maxDay) * 130), backgroundColor: picked === i || picked == null ? C.brand : C.brandSoft, borderRadius: 6 }} />
                            <Text style={{ fontSize: 10, color: picked === i ? C.ink : C.faint, marginTop: 4, fontWeight: picked === i ? '800' : '500' }}>
                              {daily.length > 14 && i % 3 !== 0 ? '' : d.date.slice(8)}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                      <Text style={{ color: C.faint, fontSize: 12, marginTop: 8 }}>Best day {compactUgx(maxDay)} UGX · tap a bar for details</Text>
                    </>
                  )}
                </Card>

                <Card>
                  <SectionTitle>Top sellers</SectionTitle>
                  {s.top_items.length === 0 ? <Text style={{ color: C.soft }}>Nothing sold yet</Text> : s.top_items.map((t, i) => {
                    const top = s.top_items[0].revenue || 1;
                    return (
                      <View key={t.name} style={{ paddingVertical: 7 }}>
                        <Row style={{ justifyContent: 'space-between' }}>
                          <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{i + 1}. {t.name}</Text>
                          <Text style={{ color: C.soft, width: 46, textAlign: 'right' }}>×{t.qty}</Text>
                          <Text style={{ color: C.ink, fontWeight: '700', width: 112, textAlign: 'right' }}>{ugx(t.revenue)}</Text>
                        </Row>
                        <View style={{ height: 4, borderRadius: 2, backgroundColor: C.mute, marginTop: 6 }}>
                          <View style={{ height: 4, borderRadius: 2, backgroundColor: C.accent, width: `${Math.max(4, (t.revenue / top) * 100)}%` }} />
                        </View>
                      </View>
                    );
                  })}
                </Card>
              </View>

              <View style={{ flexBasis: colBasis, flexGrow: 1 }}>
                {user && ['owner', 'manager', 'accountant'].includes(user.role) && <BranchComparisonCard />}
                {byLoc.length > 1 && (
                  <Card>
                    <SectionTitle>Sales by branch</SectionTitle>
                    {byLoc.map((l) => {
                      const top = Math.max(1, ...byLoc.map((x) => x.net));
                      return (
                        <View key={l.location_id} style={{ paddingVertical: 6 }}>
                          <Row style={{ justifyContent: 'space-between' }}>
                            <Text style={{ fontWeight: '700', color: C.ink }}>{l.name}</Text>
                            <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(l.net)}</Text>
                          </Row>
                          <View style={{ height: 6, borderRadius: 3, backgroundColor: C.mute, marginTop: 5 }}>
                            <View style={{ height: 6, borderRadius: 3, backgroundColor: C.brand, width: `${Math.max(3, (Math.max(0, l.net) / top) * 100)}%` }} />
                          </View>
                          <Text style={{ color: C.soft, fontSize: 12, marginTop: 3 }}>{l.orders} orders{l.refunds ? ` · ${ugx(l.refunds)} refunded` : ''}</Text>
                        </View>
                      );
                    })}
                  </Card>
                )}
                <Card>
                  <SectionTitle>Money collected</SectionTitle>
                  {s.by_method.length === 0 ? <Text style={{ color: C.soft }}>No payments yet</Text> : s.by_method.map((m) => (
                    <KV key={m.method} k={`${METHOD_LABEL[m.method]} (${m.count})`} v={ugx(m.net)} />
                  ))}
                  <Text style={{ color: C.faint, fontSize: 12, marginTop: 6 }}>Payments received minus refunds paid out.</Text>
                </Card>

                <Card>
                  <SectionTitle>Order types</SectionTitle>
                  {s.by_type.length === 0 ? <Text style={{ color: C.soft }}>No orders yet</Text> : s.by_type.map((t) => <KV key={t.type} k={`${TYPE_LABEL[t.type]} · ${t.orders}`} v={ugx(t.total)} />)}
                </Card>

                <Card>
                  <SectionTitle>Kitchen speed</SectionTitle>
                  <KV k="Average preparation" v={humanDuration(s.avg_prep_seconds)} />
                  <KV k="Average wait before cooking" v={humanDuration(s.avg_wait_seconds)} />
                </Card>

                <Card>
                  <SectionTitle>Costs and suppliers</SectionTitle>
                  <KV k="Cost of goods sold" v={ugx(s.cogs)} />
                  <KV k={`Bought this period (${s.purchases_count})`} v={ugx(s.purchases_total)} />
                  <KV k="Owed to suppliers" v={ugx(s.supplier_owed)} color={s.supplier_owed > 0 ? C.bad : C.ink} />
                </Card>
              </View>
            </View>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
