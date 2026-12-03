import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { branchEodComparison } from '@/lib/api';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import { usePolling } from '@/hooks/usePolling';
import { Btn, Card, Empty, ErrorBanner, Row, SectionTitle } from './ui';

/** End-of-day comparison of every branch for one day (today by default, with day-by-day arrows). */
export function BranchComparisonCard() {
  const [offset, setOffset] = useState(0);       // 0 = today, -1 = yesterday ...
  const day = ymd(addDays(new Date(), offset));
  const q = usePolling(() => branchEodComparison(day), 60000, [day], ['orders', 'payments']);
  const rows = q.data ?? [];
  const best = Math.max(1, ...rows.map((r) => r.sales_total));
  const total = rows.reduce((s, r) => s + r.sales_total, 0);
  if (q.error) return <ErrorBanner text={q.error} onRetry={() => q.refresh(true)} />;
  return (
    <Card>
      <SectionTitle right={
        <Row style={{ gap: 6 }}>
          <Btn small kind="ghost" icon="chevron-back" label="" onPress={() => setOffset((o) => o - 1)} />
          <Btn small kind="ghost" label="Today" disabled={offset === 0} onPress={() => setOffset(0)} />
          <Btn small kind="ghost" icon="chevron-forward" label="" disabled={offset === 0} onPress={() => setOffset((o) => Math.min(0, o + 1))} />
        </Row>}>End of day by branch</SectionTitle>
      <Text style={{ color: C.soft, marginBottom: 6 }}>{day} · {ugx(total)} across {rows.length} branch{rows.length === 1 ? '' : 'es'}</Text>
      {rows.length === 0 && !q.loading && <Empty text="No branches to compare." />}
      {rows.map((r) => (
        <View key={r.location_id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{r.branch_name}</Text>
            <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(r.sales_total)}</Text>
          </Row>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: C.mute, marginTop: 5 }}>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: C.brand, width: `${Math.max(2, (Math.max(0, r.sales_total) / best) * 100)}%` }} />
          </View>
          <Text style={{ color: C.soft, fontSize: 12, marginTop: 4 }}>
            {r.orders_count} orders · cash {ugx(r.cash_total)} · mobile money {ugx(r.momo_total)}
            {r.refunds_total ? ` · ${ugx(r.refunds_total)} refunded` : ''}{r.meals_served ? ` · ${r.meals_served} meals served` : ''}
          </Text>
        </View>
      ))}
    </Card>
  );
}
