import { useCallback, useEffect, useRef, useState } from 'react';
import { Vibration } from 'react-native';
import { api } from '@/lib/api';
import { prepareOrderChannel, scheduleLocalNotification } from '@/lib/notifications';
import { forThisPerson, newCustomerOrders, newOrderText, orderIds, waitingCustomerOrders, type StaffOrder } from '@/lib/orderAlerts';
import { usePolling } from './usePolling';

/**
 * For staff: when a CUSTOMER places a new order, buzz the phone, post a notification and keep a banner on screen
 * until the order is started or the banner is dismissed. (With the app closed, the phone alert comes from the server.)
 */
export function useNewOrderAlerts(enabled: boolean, role: string | undefined, locationId: number | null | undefined) {
  const { data } = usePolling(() => (enabled ? api.orders({ active: 1, limit: 50 }) : Promise.resolve([])), 10_000, [enabled], ['orders'], locationId ? `location_id=eq.${locationId}` : undefined);
  const prev = useRef<Set<number> | null>(null);
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());

  useEffect(() => { if (enabled) void prepareOrderChannel(); }, [enabled]);

  const mine: StaffOrder[] = forThisPerson(
    (data ?? []).map((o) => ({ id: o.id, number: o.number, status: o.status, order_type: o.order_type, customer_id: o.customer_id, customer_name: o.customer_name, total: o.total, location_id: o.location_id })),
    role ?? '', locationId);

  useEffect(() => {
    if (!enabled || !data) return;
    for (const o of newCustomerOrders(prev.current, mine)) {
      const t = newOrderText(o);
      void scheduleLocalNotification(t.title, t.body, { orderId: o.id, kind: 'new_order' }, 'new-orders');
      Vibration.vibrate([0, 400, 200, 400]);
    }
    prev.current = orderIds(mine);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const dismiss = useCallback((o: StaffOrder) => setDismissed((s) => new Set(s).add(o.id)), []);
  return { banners: waitingCustomerOrders(mine, dismissed), dismiss };
}
