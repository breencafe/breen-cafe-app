import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Redirect, Slot, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useCart } from '@/context/Cart';
import { HOME_FOR } from '@/lib/permissions';
import { NavItem, Shell } from '@/components/Shell';
import { ReadyBanners } from '@/components/ReadyBanners';
import { useOrderReadyAlerts } from '@/hooks/useOrderReadyAlerts';
import { usePush } from '@/hooks/usePush';
import { useCustomerAlertPref } from '@/hooks/useCustomerAlertPref';
import { onNotificationTap } from '@/lib/notifications';

export default function ClientLayout() {
  const { user, loading } = useAuth();
  const { count } = useCart();
  const router = useRouter();
  const isClient = !loading && user?.role === 'client';
  const { enabled: alertsPref } = useCustomerAlertPref();
  const alertsOn = isClient && alertsPref;
  const { banners, dismiss } = useOrderReadyAlerts(alertsOn);
  usePush(alertsOn);     // quietly keeps this phone's alert token up to date once allowed
  useEffect(() => { if (!isClient) return; return onNotificationTap(() => router.navigate('/myorders' as never)); }, [isClient]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return null;
  if (!user) return <Redirect href="/login" />;
  if (user.role !== 'client') return <Redirect href={`/${HOME_FOR[user.role]}`} />;

  const items: NavItem[] = [
    { key: 'shop', title: 'Menu', icon: 'cafe', badge: count > 0 ? count : undefined },
    { key: 'myorders', title: 'My orders', icon: 'receipt' },
    { key: 'account', title: 'Account', icon: 'person' },
  ];
  return (
    <View style={{ flex: 1 }}>
      <Shell items={items}><Slot key={user.location_id ?? 0} /></Shell>
      <ReadyBanners orders={banners} onDismiss={dismiss} />
    </View>
  );
}
