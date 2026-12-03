import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { C, PAY_COLOR, R, SHADOW, STATUS_COLOR, TYPE_ICON, TYPE_LABEL } from '@/lib/theme';
import { addDays, timeOf, ymd } from '@/lib/time';
import type { Order, OrderType } from '@/lib/types';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Btn, Chip, Empty, ErrorBanner, Row, Screen, SearchField, Segmented, Title } from '@/components/ui';
import { OrderDetailSheet } from '@/components/OrderDetail';
import { ExportOrdersSheet } from '@/components/ExportOrdersSheet';
import { useAuth } from '@/context/Auth';
import { canManage } from '@/lib/permissions';


type Filter = 'open' | 'unpaid' | 'today' | 'recent';
type TypeFilter = 'all' | OrderType;
const TYPE_FILTERS: TypeFilter[] = ['all', 'dine_in', 'takeaway', 'delivery'];

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}

export default function Orders() {
  const { width } = useWindowDimensions();
  const cols = width >= 1500 ? 3 : width >= 1000 ? 2 : 1;
  const [filter, setFilter] = useState<Filter>('open');
  const [type, setType] = useState<TypeFilter>('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const [selected, setSelected] = useState<number | null>(null);
  const { user, locations } = useAuth();
  const manager = !!user && canManage(user.role);
  const [loc, setLoc] = useState<number | null>(null);
  const locName = (id: number) => locations.find((l) => l.id === id)?.name ?? '';
  const [exporting, setExporting] = useState(false);

  const { data, error, loading, refresh } = usePolling(async () => {
    const today = ymd(new Date());
    const L = loc ?? undefined;
    if (filter === 'open') return api.orders({ active: 1, q: dq, sort: 'asc', location: L });
    if (filter === 'today') return api.orders({ from: today, to: today, q: dq, location: L });
    if (filter === 'unpaid') return (await api.orders({ from: ymd(addDays(new Date(), -7)), q: dq, location: L })).filter((o) => o.status !== 'cancelled' && o.balance > 0);
    return api.orders({ from: ymd(addDays(new Date(), -30)), q: dq, limit: 150, location: L });
  }, 20000, [filter, dq, loc], ['orders', 'payments']);

  const list = useMemo(() => (data ?? []).filter((o) => type === 'all' || o.order_type === type), [data, type]);
  const total = list.reduce((s, o) => s + o.total, 0);
  const due = list.reduce((s, o) => s + (o.status === 'cancelled' ? 0 : o.balance), 0);

  const renderItem = ({ item: o }: { item: Order }) => {
    const st = STATUS_COLOR[o.status]; const ps = PAY_COLOR[o.payment_status];
    return (
      <Pressable onPress={() => setSelected(o.id)} accessibilityRole="button" accessibilityLabel={`Order ${o.number}`}
        style={({ pressed }) => ({ flex: cols > 1 ? 1 : undefined, backgroundColor: C.card, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, flexDirection: 'row', overflow: 'hidden', opacity: pressed ? 0.9 : 1, ...SHADOW })}>
        <View style={{ width: 5, backgroundColor: st.fg }} />
        <View style={{ flex: 1, padding: 14 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row>
              <Ionicons name={TYPE_ICON[o.order_type]} size={18} color={C.brand} />
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{o.number}</Text>
            </Row>
            <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{ugx(o.total)}</Text>
          </Row>
          <Text style={{ color: C.soft, marginTop: 2 }}>
            {manager && locName(o.location_id) ? `${locName(o.location_id)} · ` : ''}{TYPE_LABEL[o.order_type]}{o.order_type === 'dine_in' && o.table_number ? ` · Table ${o.table_number}` : ''}{o.customer_name ? ` · ${o.customer_name}` : ''} · {timeOf(o.created_at)}
          </Text>
          <Text numberOfLines={1} style={{ color: C.ink, marginTop: 4 }}>{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</Text>
          <Row style={{ marginTop: 10, flexWrap: 'wrap' }}>
            <Badge label={st.label} fg={st.fg} bg={st.bg} />
            {o.status !== 'cancelled' && <Badge label={o.balance > 0 && o.paid > 0 ? `${ps.label} · ${ugx(o.balance)} due` : ps.label} fg={ps.fg} bg={ps.bg} />}
          </Row>
        </View>
      </Pressable>
    );
  };

  return (
    <Screen>
      <Title right={user && canManage(user.role) ? <Btn small kind="soft" icon="download-outline" label="Export" onPress={() => setExporting(true)} /> : undefined}
        sub={list.length ? `${list.length} order${list.length === 1 ? '' : 's'} · ${ugx(total)}${due > 0 ? ` · ${ugx(due)} unpaid` : ''}` : undefined}>Orders</Title>
      <View style={{ maxWidth: 520 }}>
        <Segmented<Filter> value={filter} onChange={setFilter}
          options={[{ value: 'open', label: 'Open' }, { value: 'unpaid', label: 'Unpaid' }, { value: 'today', label: 'Today' }, { value: 'recent', label: '30 days' }]} />
      </View>
      <SearchField value={q} onChangeText={setQ} placeholder="Search number, name, phone or table" style={{ maxWidth: 520 }} />
      <View style={{ height: 46 }}>
        <FlatList horizontal data={TYPE_FILTERS} keyExtractor={(t) => t} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}
          renderItem={({ item: t }) => <Chip label={t === 'all' ? 'All types' : TYPE_LABEL[t]} icon={t === 'all' ? undefined : TYPE_ICON[t]} active={type === t} onPress={() => setType(t)} />} />
      </View>
      {manager && locations.length > 1 && (
        <Row style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          <Chip label="All branches" icon="location" active={loc === null} onPress={() => setLoc(null)} />
          {locations.map((l) => <Chip key={l.id} label={l.name} active={loc === l.id} onPress={() => setLoc(l.id)} />)}
        </Row>
      )}
      {error && <ErrorBanner text={error} onRetry={() => refresh()} />}
      <FlatList key={cols} data={list} numColumns={cols} keyExtractor={(o) => String(o.id)} renderItem={renderItem}
        columnWrapperStyle={cols > 1 ? { gap: 12 } : undefined} contentContainerStyle={{ gap: 12, paddingTop: 8, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => refresh()} />}
        ListEmptyComponent={!loading ? <Empty icon="receipt-outline" text={filter === 'open' ? 'No open orders right now' : 'No orders found'} /> : <View />} />
      <ExportOrdersSheet visible={exporting} onClose={() => setExporting(false)} />
      <OrderDetailSheet orderId={selected} onClose={() => setSelected(null)} onChanged={() => refresh(true)} />
    </Screen>
  );
}
