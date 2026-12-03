import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { alertText, type TrackedOrder } from '@/lib/orderAlerts';
import { C, SHADOW_LG } from '@/lib/theme';
import { useIsWide } from './ui';

/** "Your order is ready" cards that slide over the screen. Tap to see the order, or dismiss. */
export function ReadyBanners({ orders, onDismiss }: { orders: TrackedOrder[]; onDismiss: (o: TrackedOrder) => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  if (orders.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: wide ? 14 : insets.top + 60, left: 10, right: 10, gap: 8, alignItems: wide ? 'flex-end' : 'stretch' }}>
      {orders.slice(0, 3).map((o) => {
        const t = alertText(o);
        return (
          <Pressable key={`${o.id}:${o.status}`} accessibilityRole="button" accessibilityLabel={`${t.title}. ${t.body} Tap to view.`}
            onPress={() => { onDismiss(o); router.navigate('/myorders' as never); }}
            style={[{ backgroundColor: C.solidGood, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }, wide && { width: 380 }, SHADOW_LG]}>
            <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={o.status === 'out_for_delivery' ? 'bicycle' : 'restaurant'} size={20} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{t.title}</Text>
              <Text style={{ color: '#F1FFF6' }}>{t.body}</Text>
            </View>
            <Pressable onPress={() => onDismiss(o)} hitSlop={10} accessibilityLabel="Dismiss"><Ionicons name="close" size={20} color="#fff" /></Pressable>
          </Pressable>
        );
      })}
    </View>
  );
}
