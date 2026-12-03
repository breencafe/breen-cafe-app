import React from 'react';
import { Linking, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import { usePush } from '@/hooks/usePush';
import { C } from '@/lib/theme';
import { Btn, Card } from './ui';

/** Invitation to switch on "your order is ready" alerts. Hidden once they are on (or not possible on this device). */
export function NotifyCard() {
  const { user } = useAuth();
  const { status, note, enable } = usePush(user?.role === 'client');
  if (!user || user.role !== 'client' || status === 'unavailable') return null;
  if (status === 'granted') {
    return note ? <Text style={{ color: C.faint, fontSize: 12, marginBottom: 8 }}>{note}</Text> : null;
  }
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.accentSoft, borderColor: C.accent }}>
      <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="notifications" size={22} color={C.onAccent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '800', color: C.ink }}>Know when your order is ready</Text>
        <Text style={{ color: C.soft, fontSize: 12 }}>{status === 'denied' ? 'Notifications are off for Breen Cafe. Turn them on in your phone settings.' : 'We will alert you the moment it is ready to collect.'}</Text>
      </View>
      {status === 'denied'
        ? <Btn small kind="ghost" label="Settings" onPress={() => { void Linking.openSettings(); }} />
        : <Btn small kind="accent" label="Turn on" onPress={() => { void enable(); }} />}
    </Card>
  );
}
