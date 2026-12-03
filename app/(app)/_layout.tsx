import React, { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Redirect, Slot, useRouter, useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/context/Auth';
import { useAlerts } from '@/context/Alerts';
import { useCart } from '@/context/Cart';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { sectionAllowed, tabsFor } from '@/lib/financeAccess';
import { HOME_FOR, TabKey } from '@/lib/permissions';
import { C, LAYOUT, SHADOW_LG } from '@/lib/theme';
import { Shell, NavItem } from '@/components/Shell';
import { useIsWide } from '@/components/ui';
import { NewOrderBanners } from '@/components/NewOrderBanners';
import { STAFF_ALERT_ROLES } from '@/components/StaffNotifyCard';
import { useNewOrderAlerts } from '@/hooks/useNewOrderAlerts';
import { usePush } from '@/hooks/usePush';
import { onNotificationTap } from '@/lib/notifications';

const NAV_META: Record<string, Omit<NavItem, 'badge'>> = {
  dashboard: { key: 'dashboard', title: 'Dashboard', icon: 'grid' },
  pos: { key: 'pos', title: 'Sell', icon: 'cart' },
  orders: { key: 'orders', title: 'Orders', icon: 'receipt' },
  kitchen: { key: 'kitchen', title: 'Kitchen', icon: 'flame' },
  cash: { key: 'cash', title: 'Cash drawer', icon: 'wallet' },
  meals: { key: 'meals', title: 'School meals', icon: 'school' },
  activity: { key: 'activity', title: 'Activity', icon: 'time' },
  stock: { key: 'stock', title: 'Stock', icon: 'cube' },
  menu: { key: 'menu', title: 'Menu', icon: 'restaurant' },
  finance: { key: 'finance', title: 'Finance & Accounting', icon: 'calculator' },
  settings: { key: 'settings', title: 'Settings', icon: 'settings' },
};

export default function AppLayout() {
  const { user, loading } = useAuth();
  const { alerts, dismiss } = useAlerts();
  const { count } = useCart();
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  const router = useRouter();
  const segments = useSegments();
  const fa = useFinanceAccess();
  const alertsOn = !loading && !!user && STAFF_ALERT_ROLES.includes(user.role);
  const { banners: newOrders, dismiss: dismissNew } = useNewOrderAlerts(alertsOn, user?.role, user?.location_id);
  usePush(alertsOn);     // quietly keeps this phone's alert token up to date once allowed
  useEffect(() => { if (!alertsOn) return; return onNotificationTap(() => router.navigate('/orders' as never)); }, [alertsOn]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return null;
  if (!user) return <Redirect href="/login" />;
  if (user.role === 'client') return <Redirect href={`/${HOME_FOR[user.role]}`} />;

  // Route guard: a staff screen outside the person's own list is refused even when typed into the address bar.
  // (/finance has its own server-backed guard in app/(app)/finance/_layout.tsx.)
  if (!sectionAllowed(user.role, segments[1] as string | undefined)) return <Redirect href={`/${HOME_FOR[user.role]}` as never} />;

  const items: NavItem[] = (tabsFor(user.role, fa.me) as TabKey[]).map((k) => ({
    ...NAV_META[k], badge: k === 'pos' && count > 0 ? count : k === 'orders' && alerts.length > 0 ? alerts.length : undefined,
  }));

  // keep the "order ready" banner clear of the phone top bar / the wide sidebar
  const top = wide ? 14 : insets.top + 60;
  const left = wide ? LAYOUT.sidebarW + 14 : 10;

  return (
    <View style={{ flex: 1 }}>
      <Shell items={items}><Slot key={user.location_id ?? 0} /></Shell>
      <NewOrderBanners orders={newOrders} onDismiss={dismissNew} wide={wide} left={left} top={top + Math.min(alerts.length, 3) * 86} />
      {alerts.length > 0 && (
        <View pointerEvents="box-none" style={{ position: 'absolute', top, left, right: 10, gap: 8, alignItems: wide ? 'flex-end' : 'stretch' }}>
          {alerts.slice(0, 3).map((o) => (
            <Pressable key={o.id} onPress={() => dismiss(o.id)} accessibilityRole="button" accessibilityLabel={`Order ${o.number} is ready. Tap to dismiss`}
              style={[{ backgroundColor: C.solidGood, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }, wide && { width: 360 }, SHADOW_LG]}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="notifications" size={20} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>{o.number} is ready</Text>
                <Text style={{ color: '#E4FAEE' }}>
                  {o.order_type === 'dine_in' ? `Table ${o.table_number || '–'}` : o.customer_name || (o.order_type === 'delivery' ? 'Delivery' : 'Takeaway')} · tap to dismiss
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
