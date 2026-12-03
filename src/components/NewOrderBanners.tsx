import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { newOrderText, type StaffOrder } from '@/lib/orderAlerts';
import { C, SHADOW_LG } from '@/lib/theme';

/** "New customer order" cards that stay up until the order is started or dismissed. Tap to open Orders. */
export function NewOrderBanners({ orders, onDismiss, top, left, wide }: { orders: StaffOrder[]; onDismiss: (o: StaffOrder) => void; top: number; left: number; wide: boolean }) {
  const router = useRouter();
  if (orders.length === 0) return null;
  const shown = orders.slice(0, 3);
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top, left, right: 10, gap: 8, alignItems: wide ? 'flex-end' : 'stretch' }}>
      {shown.map((o) => {
        const t = newOrderText(o);
        return (
          <Pressable key={o.id} accessibilityRole="button" accessibilityLabel={`${t.title}. ${t.body}. Tap to open orders.`}
            onPress={() => { onDismiss(o); router.navigate('/orders' as never); }}
            style={[{ backgroundColor: C.sidebar, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 2, borderColor: C.accent }, wide && { width: 380 }, SHADOW_LG]}>
            <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="receipt" size={20} color="#1E1400" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{t.title}</Text>
              <Text style={{ color: C.sidebarText }}>{t.body}</Text>
            </View>
            <Pressable onPress={() => onDismiss(o)} hitSlop={10} accessibilityLabel="Dismiss"><Ionicons name="close" size={20} color="#fff" /></Pressable>
          </Pressable>
        );
      })}
      {orders.length > shown.length && <Text style={{ color: C.soft, textAlign: 'right', fontWeight: '700' }}>+{orders.length - shown.length} more waiting</Text>}
    </View>
  );
}
