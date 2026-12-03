import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Vibration } from 'react-native';
import * as Haptics from 'expo-haptics';
import { api } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { canSell } from '@/lib/permissions';
import { requestNotificationPermissions, scheduleLocalNotification } from '@/lib/notifications';
import type { Order } from '@/lib/types';
import { useAuth } from './Auth';

interface AlertsCtx { alerts: Order[]; dismiss: (id: number) => Promise<void> }
const Ctx = createContext<AlertsCtx>({ alerts: [], dismiss: async () => {} });
export const useAlerts = () => useContext(Ctx);

/**
 * Polls for orders the kitchen has marked ready for THIS waiter/cashier.
 * Each new one buzzes the phone, posts a local notification (where supported) and
 * shows a banner until acknowledged.
 */
export function AlertsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<Order[]>([]);
  const seen = useRef(new Set<number>());

  useEffect(() => {
    if (!user || !canSell(user.role)) { setAlerts([]); return; }
    void requestNotificationPermissions();
    let stop = false;
    const tick = async () => {
      if (AppState.currentState !== 'active') return;
      try {
        const list = await api.alerts();
        if (stop) return;
        setAlerts(list);
        for (const o of list) {
          if (seen.current.has(o.id)) continue;
          seen.current.add(o.id);
          Vibration.vibrate([0, 300, 150, 300]);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          const where = o.order_type === 'dine_in'
            ? (o.table_number ? `Table ${o.table_number}` : 'Dine-in')
            : o.customer_name || o.order_type;
          void scheduleLocalNotification(`Order ${o.number} is ready`, `${where} · pick up from the kitchen`);
        }
      } catch { /* offline: try again next tick */ }
    };
    void tick();
    const id = setInterval(tick, 20000);   // safety net; realtime below is the fast path
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase.channel(`alerts-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, () => {
        clearTimeout(timer); timer = setTimeout(() => void tick(), 200);
      })
      .subscribe();
    return () => { stop = true; clearInterval(id); clearTimeout(timer); void supabase.removeChannel(channel); };
  }, [user]);

  const dismiss = useCallback(async (id: number) => {
    setAlerts((a) => a.filter((o) => o.id !== id));
    try { await api.ack(id); } catch { /* it will reappear on the next poll if the call failed */ }
  }, []);

  return <Ctx.Provider value={{ alerts, dismiss }}>{children}</Ctx.Provider>;
}