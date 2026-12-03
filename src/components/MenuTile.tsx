import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ugx } from '@/lib/money';
import { C, R, SHADOW } from '@/lib/theme';
import type { MenuItem } from '@/lib/types';

/** One menu item on the sell / order screens: tap to add, quick − / + once it is in the order. */
export function MenuTile({ item: m, qty, width, onAdd, onDec, showStock }: {
  item: MenuItem; qty: number; width: number; onAdd: () => void; onDec: () => void; showStock?: boolean;
}) {
  const out = !m.available || (m.track_stock && m.stock < 1);
  const low = m.track_stock && m.stock > 0 && m.stock <= 3;
  return (
    <Pressable disabled={out} onPress={onAdd} accessibilityRole="button"
      accessibilityLabel={`${m.name}, ${ugx(m.price)}${out ? ', sold out' : ''}`}
      style={({ pressed }) => [{
        width, backgroundColor: C.card, borderRadius: R.lg, borderWidth: qty ? 2 : 1, borderColor: qty ? C.accent : C.line,
        padding: 12, opacity: out ? 0.45 : pressed ? 0.9 : 1, ...SHADOW,
      }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 28 }}>{m.emoji}</Text>
        </View>
        {qty > 0 && (
          <View style={{ backgroundColor: C.accent, borderRadius: 999, minWidth: 26, height: 26, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 }}>
            <Text style={{ color: C.onAccent, fontWeight: '800' }}>{qty}</Text>
          </View>
        )}
      </View>
      <Text numberOfLines={2} style={{ fontWeight: '700', color: C.ink, marginTop: 10, minHeight: 38, fontSize: 15, lineHeight: 19 }}>{m.name}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
        <Text style={{ color: C.brand, fontWeight: '800', fontSize: 15 }}>{ugx(m.price)}</Text>
        {qty > 0 ? (
          <Pressable onPress={onDec} hitSlop={8} accessibilityLabel={`Remove one ${m.name}`}
            style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: C.mute, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="remove" size={18} color={C.ink} />
          </Pressable>
        ) : !out ? (
          <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="add" size={18} color={C.onBrand} />
          </View>
        ) : null}
      </View>
      {out
        ? <Text style={{ color: C.bad, fontSize: 12, fontWeight: '700', marginTop: 4 }}>Sold out</Text>
        : showStock && m.track_stock
          ? <Text style={{ color: low ? C.bad : C.soft, fontSize: 12, marginTop: 4 }}>{m.stock} left</Text>
          : null}
    </Pressable>
  );
}
