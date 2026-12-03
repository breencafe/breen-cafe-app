import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, Text, Vibration, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { api } from '@/lib/api';
import { C, R, SHADOW, TYPE_ICON, TYPE_LABEL } from '@/lib/theme';
import { humanDuration, mmss, secondsSince } from '@/lib/time';
import type { Order } from '@/lib/types';
import { Ionicons } from '@expo/vector-icons';
import { usePolling, useNow } from '@/hooks/usePolling';
import { Btn, Empty, ErrorBanner, Row, Screen, Segmented, Title } from '@/components/ui';

type Col = 'pending' | 'preparing' | 'ready';
const COLS: { key: Col; label: string; color: string }[] = [
  { key: 'pending', label: 'Pending', get color() { return C.warn; } },
  { key: 'preparing', label: 'Preparing', get color() { return C.info; } },
  { key: 'ready', label: 'Ready', get color() { return C.good; } },
];
const LATE_WARN = 8 * 60, LATE_BAD = 15 * 60;

export default function Kitchen() {
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const [col, setCol] = useState<Col>('pending');
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(1000);
  const knownPending = useRef<Set<number> | null>(null);

  useFocusEffect(useCallback(() => {
    void activateKeepAwakeAsync('kitchen');
    return () => { void deactivateKeepAwake('kitchen'); };
  }, []));

  const { data, error, refresh } = usePolling(async () => {
    const list = await api.orders({ status: 'pending,preparing,ready', sort: 'asc', limit: 100 });
    const pendingIds = new Set(list.filter((o) => o.status === 'pending').map((o) => o.id));
    if (knownPending.current && [...pendingIds].some((id) => !knownPending.current!.has(id))) {
      Vibration.vibrate([0, 250, 120, 250]);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    }
    knownPending.current = pendingIds;
    return list;
  }, 15000, [], ['orders']);

  const orders = data ?? [];
  const by = (s: Col) => orders.filter((o) => o.status === s);

  // "To make" totals across everything still pending or being prepared, so the cook can batch similar items.
  const toMake = useMemo(() => {
    const tally = new Map<string, number>();
    for (const o of orders) {
      if (o.status === 'ready') continue;
      for (const i of o.items) {
        const left = i.quantity - i.refunded_qty;
        if (left > 0) tally.set(i.name, (tally.get(i.name) ?? 0) + left);
      }
    }
    return [...tally.entries()].sort((a, b) => b[1] - a[1]);
  }, [orders]);

  const move = async (o: Order, status: string) => {
    setBusy(o.id); setErr(null);
    try { await api.setStatus(o.id, status); await refresh(true); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };

  const Ticket = ({ o }: { o: Order }) => {
    const since = o.status === 'pending' ? o.created_at : o.status === 'preparing' ? (o.started_at ?? o.created_at) : (o.ready_at ?? o.created_at);
    const secs = secondsSince(since, now);
    const late = o.status === 'ready' ? false : secs > LATE_BAD ? 'bad' : secs > LATE_WARN ? 'warn' : false;
    const accent = late === 'bad' ? C.bad : late === 'warn' ? C.warn : COLS.find((c) => c.key === o.status)!.color;
    return (
      <View style={{ backgroundColor: C.card, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, borderTopWidth: 6, borderTopColor: accent, padding: 14, marginBottom: 12, ...SHADOW }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 20, fontWeight: '900', color: C.ink }}>{o.number.split('-').pop()}</Text>
          <Row>
            <Ionicons name="time-outline" size={18} color={accent} />
            <Text style={{ fontSize: 20, fontWeight: '800', color: accent, fontVariant: ['tabular-nums'] }}>{mmss(secs)}</Text>
          </Row>
        </Row>
        <Row style={{ marginVertical: 4 }}>
          <Ionicons name={TYPE_ICON[o.order_type]} size={15} color={C.brand} />
          <Text style={{ color: C.brand, fontWeight: '700' }}>
            {TYPE_LABEL[o.order_type]}{o.order_type === 'dine_in' && o.table_number ? ` · Table ${o.table_number}` : ''}{o.customer_name ? ` · ${o.customer_name}` : ''}
          </Text>
        </Row>
        <View style={{ height: 1, backgroundColor: C.line, marginVertical: 6 }} />
        {o.items.filter((i) => i.quantity - i.refunded_qty > 0).map((i) => (
          <View key={i.id} style={{ marginBottom: 5 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: C.ink }}>{i.quantity - i.refunded_qty} × {i.name}</Text>
            {!!i.note && <Text style={{ color: C.warn, fontWeight: '700', marginLeft: 22 }}>↳ {i.note}</Text>}
          </View>
        ))}
        {!!o.note && <Text style={{ backgroundColor: C.warnSoft, color: C.warn, padding: 8, borderRadius: 8, marginTop: 4, fontWeight: '700' }}>{o.note}</Text>}
        {o.status === 'ready' && (
          <Text style={{ color: C.soft, marginTop: 4 }}>
            Prep time {humanDuration(o.prep_seconds)}{o.waiter_name ? ` · waiter ${o.waiter_name} notified` : ''}
          </Text>
        )}
        <View style={{ marginTop: 10, gap: 6 }}>
          {o.status === 'pending' && <Btn icon="flame" label="Start preparing" loading={busy === o.id} onPress={() => move(o, 'preparing')} />}
          {o.status === 'preparing' && (
            <Row>
              <Btn small kind="ghost" label="Back" onPress={() => move(o, 'pending')} />
              <Btn style={{ flex: 1 }} kind="good" icon="checkmark-circle" label="Mark ready" loading={busy === o.id} onPress={() => move(o, 'ready')} />
            </Row>
          )}
          {o.status === 'ready' && (
            <Btn small kind="ghost" label="Not done yet" onPress={() => Alert.alert('Move back to preparing?', 'The waiter has been notified already.', [
              { text: 'No', style: 'cancel' }, { text: 'Yes', onPress: () => void move(o, 'preparing') }])} />
          )}
        </View>
      </View>
    );
  };

  const column = (c: typeof COLS[number]) => {
    const list = by(c.key);
    return (
      <View key={c.key} style={wide ? { flex: 1 } : undefined}>
        {wide && (
          <Row style={{ marginBottom: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.color }} />
            <Text style={{ fontWeight: '800', fontSize: 16, color: C.ink }}>{c.label}</Text>
            <Text style={{ color: C.soft, fontWeight: '700' }}>{list.length}</Text>
          </Row>
        )}
        {list.length === 0 ? <Empty icon="checkmark-done-outline" text={`Nothing ${c.label.toLowerCase()}`} /> : list.map((o) => <Ticket key={o.id} o={o} />)}
      </View>
    );
  };

  return (
    <Screen>
      <Title sub={orders.length ? `${orders.length} active order${orders.length === 1 ? '' : 's'}` : 'All caught up'}>Kitchen</Title>
      {(error || err) && <ErrorBanner text={(error || err)!} onRetry={() => refresh()} />}
      {toMake.length > 0 && (
        <View style={{ backgroundColor: C.sidebar, borderRadius: R.lg, padding: 12, marginBottom: 12 }}>
          <Text style={{ color: C.sidebarText, fontSize: 13, fontWeight: '600', marginBottom: 8 }}>To make now</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {toMake.map(([name, n]) => (
              <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 999, paddingVertical: 6, paddingLeft: 6, paddingRight: 12 }}>
                <View style={{ minWidth: 26, height: 26, borderRadius: 13, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                  <Text style={{ color: C.onAccent, fontWeight: '800' }}>{n}</Text>
                </View>
                <Text style={{ color: '#fff', fontWeight: '600' }}>{name}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      )}
      {!wide && (
        <Segmented<Col> value={col} onChange={setCol} options={COLS.map((c) => ({ value: c.key, label: c.label, badge: by(c.key).length }))} />
      )}
      <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
        {wide ? <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>{COLS.map(column)}</View> : column(COLS.find((c) => c.key === col)!)}
      </ScrollView>
    </Screen>
  );
}