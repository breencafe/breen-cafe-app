import React, { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { eat, saveCsv, toCsv } from '@/lib/csv';
import { C, R, SHADOW } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import type { AuditEntry } from '@/lib/types';
import { usePolling } from '@/hooks/usePolling';
import { Btn, Chip, Empty, ErrorBanner, Row, Screen, SearchField, Title } from '@/components/ui';

type Cat = 'all' | 'sales' | 'cash' | 'menu' | 'stock' | 'staff' | 'meals' | 'settings';
type Span = 'today' | '7d' | '30d';

const CATS: { key: Cat; label: string; prefixes: string[]; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { key: 'all', label: 'Everything', prefixes: [], icon: 'list' },
  { key: 'sales', label: 'Sales', prefixes: ['order.', 'refund.'], icon: 'receipt' },
  { key: 'cash', label: 'Cash', prefixes: ['cash.'], icon: 'wallet' },
  { key: 'menu', label: 'Menu', prefixes: ['menu.'], icon: 'restaurant' },
  { key: 'stock', label: 'Stock', prefixes: ['inventory.', 'purchase.'], icon: 'cube' },
  { key: 'staff', label: 'Staff', prefixes: ['staff.'], icon: 'people' },
  { key: 'meals', label: 'School meals', prefixes: ['meals.'], icon: 'school' },
  { key: 'settings', label: 'Settings', prefixes: ['settings.'], icon: 'settings' },
];
const catOf = (action: string) => CATS.find((c) => c.key !== 'all' && c.prefixes.some((p) => action.startsWith(p))) ?? CATS[0];

/** Things worth a second look: money leaving, prices dropping, discounts and cancellations. */
const flagged = (e: AuditEntry) => ['order.cancel', 'order.discount', 'refund.create', 'cash.pay_out', 'inventory.adjust'].includes(e.action)
  || (e.action === 'cash.close' && Number((e.detail as { variance?: number }).variance ?? 0) !== 0);

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}

const PAGE = 200;

export default function Activity() {
  const { width } = useWindowDimensions();
  const [cat, setCat] = useState<Cat>('all');
  const [span, setSpan] = useState<Span>('7d');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const [open, setOpen] = useState<number | null>(null);
  const [more, setMore] = useState<AuditEntry[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const range = () => {
    const t = new Date();
    return { from: ymd(span === 'today' ? t : addDays(t, span === '7d' ? -6 : -29)), to: ymd(t) };
  };
  const prefixes = CATS.find((c) => c.key === cat)?.prefixes ?? [];

  const { data, error, loading, refresh } = usePolling(
    () => api.auditLog({ prefixes, q: dq, ...range(), limit: PAGE }), 30000, [cat, span, dq]);
  useEffect(() => { setMore([]); setExhausted(false); setOpen(null); }, [cat, span, dq]);

  const rows = [...(data ?? []), ...more];
  const loadMore = async () => {
    try {
      const next = await api.auditLog({ prefixes, q: dq, ...range(), limit: PAGE, offset: rows.length });
      setMore((m) => [...m, ...next]); if (next.length < PAGE) setExhausted(true);
    } catch (e) { setErr((e as Error).message); }
  };
  const exportCsv = () => saveCsv(`breen-activity-${range().from}_to_${range().to}.csv`, toCsv([
    ['Time (EAT)', 'Who', 'Category', 'Action', 'What happened', 'Details'],
    ...rows.map((e) => [eat(e.at), e.user_name, catOf(e.action).label, e.action, e.summary, JSON.stringify(e.detail)]),
  ])).catch((e: Error) => setErr(e.message));

  const cols = width >= 1500 ? 2 : 1;

  return (
    <Screen>
      <Title sub="A permanent record of changes. Entries cannot be edited or deleted."
        right={<Btn small kind="soft" icon="download-outline" label="Export CSV" disabled={!rows.length} onPress={exportCsv} />}>Activity</Title>
      <Row style={{ marginBottom: 10, flexWrap: 'wrap' }}>
        {(['today', '7d', '30d'] as Span[]).map((s) => <Chip key={s} label={s === 'today' ? 'Today' : s === '7d' ? 'Last 7 days' : 'Last 30 days'} active={span === s} onPress={() => setSpan(s)} />)}
      </Row>
      <SearchField value={q} onChangeText={setQ} placeholder="Search by person or what happened" style={{ maxWidth: 520 }} />
      <View style={{ height: 46 }}>
        <FlatList horizontal data={CATS} keyExtractor={(c) => c.key} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}
          renderItem={({ item: c }) => <Chip label={c.label} icon={c.icon} active={cat === c.key} onPress={() => setCat(c.key)} />} />
      </View>
      {(error || err) && <ErrorBanner text={(error ?? err) as string} onRetry={() => { setErr(null); void refresh(); }} />}
      <FlatList key={cols} data={rows} numColumns={cols} keyExtractor={(e) => String(e.id)}
        columnWrapperStyle={cols > 1 ? { gap: 10 } : undefined} contentContainerStyle={{ gap: 10, paddingTop: 8, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => { setMore([]); setExhausted(false); void refresh(); }} />}
        ListEmptyComponent={!loading ? <Empty icon="time-outline" text="No activity recorded for these filters" /> : <View />}
        ListFooterComponent={rows.length >= PAGE && !exhausted ? <View style={{ paddingTop: 8 }}><Btn kind="ghost" label="Load older entries" onPress={loadMore} /></View> : null}
        renderItem={({ item: e }) => {
          const c = catOf(e.action); const flag = flagged(e); const isOpen = open === e.id;
          const detail = Object.entries(e.detail ?? {}).filter(([, v]) => v !== null && v !== '');
          return (
            <Pressable onPress={() => setOpen(isOpen ? null : e.id)} accessibilityRole="button"
              style={{ flex: cols > 1 ? 1 : undefined, backgroundColor: C.card, borderRadius: R.lg, borderWidth: 1, borderColor: flag ? C.accent : C.line, padding: 12, flexDirection: 'row', gap: 12, ...SHADOW }}>
              <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: flag ? C.warnSoft : C.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={c.icon} size={19} color={flag ? C.warn : C.brand} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.ink, fontWeight: '600' }}>{e.summary}</Text>
                <Text style={{ color: C.soft, fontSize: 12, marginTop: 2 }}>{e.user_name} · {eat(e.at)} · {c.label}</Text>
                {isOpen && detail.length > 0 && (
                  <View style={{ marginTop: 8, backgroundColor: C.surface2, borderRadius: 10, padding: 10, gap: 3 }}>
                    {detail.map(([k, v]) => (
                      <Text key={k} style={{ color: C.soft, fontSize: 12 }}>
                        <Text style={{ fontWeight: '700', color: C.ink }}>{k.replace(/_/g, ' ')}: </Text>{typeof v === 'object' ? JSON.stringify(v) : String(v)}
                      </Text>
                    ))}
                  </View>
                )}
              </View>
              {flag && <Ionicons name="flag" size={16} color={C.warn} />}
            </Pressable>
          );
        }} />
    </Screen>
  );
}
