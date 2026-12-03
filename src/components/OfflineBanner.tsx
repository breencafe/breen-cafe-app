import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { C } from '@/lib/theme';

/** Slim strip under the top bar: red while the database is unreachable, green for a moment once it is back. */
export function OfflineBanner() {
  const { online, justRecovered, recheck } = useNetwork();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  if (online && !justRecovered) return null;

  if (online) {
    return (
      <View accessibilityLiveRegion="polite" style={{ backgroundColor: C.solidGood, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="checkmark-circle" size={18} color="#fff" />
        <Text style={{ color: '#fff', fontWeight: '700', flex: 1 }}>Back online</Text>
      </View>
    );
  }
  return (
    <View accessibilityLiveRegion="assertive" style={{ backgroundColor: C.solidBad, paddingVertical: 9, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Ionicons name="cloud-offline" size={18} color="#fff" />
      <Text style={{ color: '#fff', flex: 1, fontWeight: '600' }}>
        {user && ['owner', 'manager', 'cashier', 'waiter'].includes(user.role)
          ? 'You are offline. Keep taking orders: they are saved on this phone and sent when the internet returns. Payments on old orders and the kitchen screen wait.'
          : 'You are offline. This screen is paused until the internet returns.'}
      </Text>
      <Pressable onPress={async () => { setBusy(true); await recheck(); setBusy(false); }} accessibilityRole="button"
        style={{ backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 }}>
        <Text style={{ color: '#fff', fontWeight: '800' }}>{busy ? 'Checking…' : 'Retry'}</Text>
      </Pressable>
    </View>
  );
}
