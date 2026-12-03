import React from 'react';
import { Linking, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import { usePush } from '@/hooks/usePush';
import { C } from '@/lib/theme';
import { Btn, Card } from './ui';

export const STAFF_ALERT_ROLES = ['owner', 'manager', 'cashier', 'kitchen'];

/** Settings card: switch on phone alerts for new customer orders. Hidden for roles that do not receive them. */
export function StaffNotifyCard() {
  const { user, location } = useAuth();
  const eligible = !!user && STAFF_ALERT_ROLES.includes(user.role);
  const { status, note, enable } = usePush(eligible);
  if (!eligible || status === 'unavailable') return null;
  const on = status === 'granted';
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: on ? C.goodSoft : C.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={on ? 'notifications' : 'notifications-outline'} size={22} color={on ? C.good : C.brand} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '800', color: C.ink }}>New customer order alerts{on ? ': on' : ''}</Text>
        <Text style={{ color: C.soft, fontSize: 12 }}>
          {on
            ? `This phone is alerted when a customer places an order${user?.role === 'owner' ? ' at any branch' : location ? ` at ${location.name}` : ''}.${note ? ` ${note}` : ''}`
            : status === 'denied' ? 'Notifications are off for Breen Cafe. Turn them on in your phone settings.' : 'Get a phone alert the moment a customer places an order.'}
        </Text>
      </View>
      {!on && (status === 'denied'
        ? <Btn small kind="ghost" label="Settings" onPress={() => { void Linking.openSettings(); }} />
        : <Btn small kind="accent" label="Turn on" onPress={() => { void enable(); }} />)}
    </Card>
  );
}
