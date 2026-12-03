import React, { useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { C, PAY_COLOR, STATUS_COLOR, TYPE_LABEL } from '@/lib/theme';
import { timeOf } from '@/lib/time';
import type { Order, OrderStatus } from '@/lib/types';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Card, Empty, ErrorBanner, Row, Screen, Title } from '@/components/ui';
import { ClientOrderSheet } from '@/components/ClientOrderSheet';
import { NotifyCard } from '@/components/NotifyCard';
import { ClientNotificationsCard } from '@/components/ClientNotificationsCard';

const STEPS: { key: OrderStatus; label: string }[] = [
  { key: 'pending', label: 'Received' }, { key: 'preparing', label: 'Preparing' }, { key: 'ready', label: 'Ready' }, { key: 'completed', label: 'Done' },
];

/** Four-step progress bar so a customer can see where their order is at a glance. */
function Progress({ status }: { status: OrderStatus }) {
  const idx = status === 'out_for_delivery' ? 2 : STEPS.findIndex((s) => s.key === status);
  if (idx < 0) return null;
  return (
    <View style={{ marginTop: 12 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {STEPS.map((s, i) => <View key={s.key} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= idx ? (status === 'ready' ? C.good : C.brand) : C.mute }} />)}
      </View>
      <View style={{ flexDirection: 'row', marginTop: 4 }}>
        {STEPS.map((s, i) => <Text key={s.key} style={{ flex: 1, fontSize: 11, color: i === idx ? C.ink : C.faint, fontWeight: i === idx ? '700' : '500' }}>{s.label}</Text>)}
      </View>
    </View>
  );
}

export default function MyOrders() {
  const [selected, setSelected] = useState<number | null>(null);
  const { data, error, loading, refresh } = usePolling(
    () => api.orders({ sort: 'desc', limit: 50 }),
    15000, [], ['orders'],
  );
  const live = (data ?? []).filter((o) => ['pending', 'preparing', 'ready', 'out_for_delivery'].includes(o.status)).length;

  return (
    <Screen>
      <Title sub={live > 0 ? `${live} order${live === 1 ? '' : 's'} in progress` : 'Your recent orders'}>My orders</Title>
      <NotifyCard />
      <ClientNotificationsCard orders={data ?? []} onOpenOrder={setSelected} />
      {error && <ErrorBanner text={error} onRetry={() => refresh()} />}
      <FlatList
        data={data ?? []}
        keyExtractor={(o) => String(o.id)}
        contentContainerStyle={{ maxWidth: 720, width: '100%', paddingBottom: 30 }}
        refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => refresh()} />}
        ListEmptyComponent={!loading ? <Empty icon="receipt-outline" text="No orders yet. Open the menu to place your first one." /> : <View />}
        renderItem={({ item: o }: { item: Order }) => (
          <Card onPress={() => setSelected(o.id)}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{o.number}</Text>
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{ugx(o.total)}</Text>
            </Row>
            <Text style={{ color: C.soft, marginTop: 2 }}>{TYPE_LABEL[o.order_type]} · {timeOf(o.created_at)}</Text>
            <Text numberOfLines={1} style={{ color: C.ink, marginTop: 4 }}>
              {o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
            </Text>
            <Progress status={o.status} />
            <Row style={{ marginTop: 10 }}>
              <Badge label={STATUS_COLOR[o.status].label} fg={STATUS_COLOR[o.status].fg} bg={STATUS_COLOR[o.status].bg} />
              <Badge label={PAY_COLOR[o.payment_status].label} fg={PAY_COLOR[o.payment_status].fg} bg={PAY_COLOR[o.payment_status].bg} />
            </Row>
          </Card>
        )}
      />
      <ClientOrderSheet orderId={selected} onClose={() => setSelected(null)} />
    </Screen>
  );
}
