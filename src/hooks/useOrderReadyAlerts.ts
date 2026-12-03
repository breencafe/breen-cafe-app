import { useCallback, useEffect, useRef, useState } from 'react';
import { Vibration } from 'react-native';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { alertText, bannerOrders, dismissKey, newlyAlertable, snapshot, type TrackedOrder } from '@/lib/orderAlerts';
import { prepareOrderChannel, scheduleLocalNotification } from '@/lib/notifications';
import { usePolling } from './usePolling';

/**
 * For customers: watches their open orders (live, with a 10 second fallback) and, the moment one becomes ready or goes out
 * for delivery, buzzes the phone, posts a notification and shows a banner. Phone alerts while the app is closed come from the server.
 */
export function useOrderReadyAlerts(enabled: boolean) {
  const { data } = usePolling(() => (enabled ? api.orders({ active: 1, limit: 30 }) : Promise.resolve([])), 10_000, [enabled], ['orders']);
  const prev = useRef<Map<number, string> | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  useEffect(() => { if (enabled) void prepareOrderChannel(); }, [enabled]);

  const tracked: TrackedOrder[] = (data ?? []).map((o) => ({ id: o.id, number: o.number, status: o.status, order_type: o.order_type }));

  useEffect(() => {
    if (!enabled || !data) return;
    for (const o of newlyAlertable(prev.current, tracked)) {
      const t = alertText(o);
      const full = data.find((x) => x.id === o.id);
      const receiptLine = full ? ` Receipt ${full.number} · ${ugx(full.total)}.` : '';
      void scheduleLocalNotification(t.title, `${t.body}${receiptLine}`, { orderId: o.id, status: o.status });
      Vibration.vibrate([0, 300, 150, 300]);
    }
    if (prev.current !== null) {
      for (const full of data) {
        const prevStatus = prev.current.get(full.id);
        if (prevStatus === undefined && full.status === 'pending') {
          void scheduleLocalNotification(
            `Receipt ${full.number} confirmed`,
            `Total: ${ugx(full.total)} (${full.payment_status}). Tap My orders to view your receipt.`,
            { orderId: full.id, status: full.status },
          );
        } else if (prevStatus && prevStatus !== full.status && (full.status === 'completed' || full.status === 'cancelled')) {
          void scheduleLocalNotification(
            `Order ${full.number} ${full.status}`,
            `Receipt ${full.number} · ${ugx(full.total)}${full.note ? ` · Note: ${full.note}` : ''}`,
            { orderId: full.id, status: full.status },
          );
        }
      }
    }
    prev.current = snapshot(tracked);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const dismiss = useCallback((o: TrackedOrder) => setDismissed((s) => new Set(s).add(dismissKey(o))), []);
  return { banners: bannerOrders(tracked, dismissed), dismiss };
}
