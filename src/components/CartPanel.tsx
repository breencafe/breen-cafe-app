import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ugx } from '@/lib/money';
import { C, R, SHADOW, TYPE_ICON, TYPE_LABEL } from '@/lib/theme';
import type { OrderType } from '@/lib/types';
import { useCart } from '@/context/Cart';
import { Btn, Chip, Empty, KV, Row, Stepper } from './ui';

const TYPES: OrderType[] = ['dine_in', 'takeaway', 'delivery'];

/** Always-visible order ticket shown beside the menu on tablets and desktops. */
export function CartPanel({ onCheckout }: { onCheckout: () => void }) {
  const cart = useCart();
  const { totals } = cart;
  return (
    <View style={{ width: 340, backgroundColor: C.card, borderLeftWidth: 1, borderLeftColor: C.line, padding: 16 }}>
      <Row style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <Text style={{ fontSize: 18, fontWeight: '800', color: C.brandDark }}>Current order</Text>
        {cart.count > 0 && <Chip label="Clear" icon="close" onPress={cart.clear} />}
      </Row>
      <Row style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        {TYPES.map((t) => <Chip key={t} label={TYPE_LABEL[t]} icon={TYPE_ICON[t]} active={cart.orderType === t} onPress={() => cart.setOrderType(t)} />)}
      </Row>
      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
        {cart.lines.length === 0 ? <Empty icon="cart-outline" text="Tap a menu item to start an order" /> : cart.lines.map((l) => (
          <View key={l.item.id} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <Text style={{ flex: 1, color: C.ink, fontWeight: '700' }}>{l.item.emoji} {l.item.name}</Text>
              <Text style={{ color: C.ink, fontWeight: '700' }}>{ugx(l.item.price * l.qty)}</Text>
            </Row>
            <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
              <Text style={{ color: C.soft, fontSize: 12 }}>{ugx(l.item.price)} each</Text>
              <Stepper small value={l.qty} onInc={() => cart.add(l.item)} onDec={() => cart.dec(l.item.id)} />
            </Row>
          </View>
        ))}
      </ScrollView>
      <View style={{ marginTop: 12, padding: 12, borderRadius: R.md, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line, ...SHADOW }}>
        <KV k="Subtotal" v={ugx(totals.subtotal)} />
        {totals.discount > 0 && <KV k="Discount" v={`− ${ugx(totals.discount)}`} color={C.good} />}
        {totals.fee > 0 && <KV k="Delivery" v={ugx(totals.fee)} />}
        <KV k="Total" v={ugx(totals.total)} bold />
      </View>
      <Btn style={{ marginTop: 12 }} kind="accent" icon="arrow-forward-circle" label={cart.count ? 'Review & pay' : 'Add items to continue'}
        disabled={cart.count === 0} onPress={onCheckout} />
    </View>
  );
}
