import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import type { OrderType } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useCart } from '@/context/Cart';
import { Btn, ErrorBanner, Field, KV, Row, Segmented, Sheet, digits } from './ui';
import { useNetwork } from '@/context/Network';

export function ClientCheckoutSheet({ visible, onClose, onPlaced }: { visible: boolean; onClose: () => void; onPlaced: (id: number) => void }) {
  const { user } = useAuth();
  const cart = useCart();
  const { online } = useNetwork();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const { settings } = useAuth();
  const fixedFee = digits(settings.delivery_fee ?? '') || '0';
  useEffect(() => {
    if (visible && user && !cart.customerName) cart.setCustomerName(user.name);
  }, [visible, user]); // eslint-disable-line react-hooks/exhaustive-deps
  // delivery is a flat fee set by the cafe (the server enforces it too)
  useEffect(() => { cart.setDeliveryFee(cart.orderType === 'delivery' ? fixedFee : ''); }, [cart.orderType, fixedFee]); // eslint-disable-line react-hooks/exhaustive-deps

  const { totals } = cart;
  const missing =
    !online ? 'You are offline. Reconnect to place the order.' :
    cart.lines.length === 0 ? 'Add something from the menu' :
    !cart.phone.trim() ? 'Enter your phone number' :
    cart.orderType === 'delivery' && !cart.address.trim() ? 'Enter your delivery address' :
    null;

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const order = await api.createOrder({
        order_type: cart.orderType,
        customer_name: cart.customerName,
        customer_phone: cart.phone,
        delivery_address: cart.address,
        delivery_fee: cart.orderType === 'delivery' ? Number(fixedFee) || 0 : 0,
        note: cart.note,
        items: cart.lines.map((l) => ({ menu_item_id: l.item.id, quantity: l.qty, note: l.note })),
      });
      cart.clear();
      onPlaced(order.id);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Your order · ${cart.count} item${cart.count === 1 ? '' : 's'}`} tall
      footer={<>
        {missing && <Text style={{ color: C.warn, textAlign: 'center', fontWeight: '600' }}>{missing}</Text>}
        <Btn kind="good" icon="checkmark-circle" loading={busy} disabled={!!missing}
          label={`Place order · ${ugx(totals.total)}`} onPress={submit} />
        <Text style={{ color: C.soft, fontSize: 12, textAlign: 'center' }}>Pay when you pick up or when we deliver.</Text>
      </>}>
      {err && <ErrorBanner text={err} />}

      <Segmented<OrderType> value={cart.orderType} onChange={cart.setOrderType}
        options={[{ value: 'takeaway', label: 'Pickup' }, { value: 'delivery', label: 'Delivery' }]} />

      <Field label="Your name" value={cart.customerName} onChangeText={cart.setCustomerName} placeholder="Name" />
      <Field label="Phone" value={cart.phone} onChangeText={cart.setPhone} keyboardType="phone-pad" placeholder="07…" />

      {cart.orderType === 'delivery' && (
        <>
          <Field label="Delivery address *" value={cart.address} onChangeText={cart.setAddress} placeholder="Area, street, landmark" />
          <KV k="Delivery fee" v={ugx(Number(fixedFee) || 0)} />
        </>
      )}

      <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginVertical: 6 }}>ITEMS</Text>
      <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12 }}>
        {cart.lines.map((l, i) => (
          <View key={l.item.id} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ flex: 1, fontWeight: '700', color: C.ink }}>{l.item.emoji} {l.item.name}</Text>
              <Text style={{ fontWeight: '700', color: C.ink }}>{ugx(l.item.price * l.qty)}</Text>
            </Row>
            <Row style={{ marginTop: 6 }}>
              <Pressable onPress={() => cart.dec(l.item.id)} style={qb()}>
                <Ionicons name={l.qty === 1 ? 'trash-outline' : 'remove'} size={18} color={C.brand} />
              </Pressable>
              <Text style={{ minWidth: 26, textAlign: 'center', fontWeight: '800', fontSize: 16 }}>{l.qty}</Text>
              <Pressable onPress={() => cart.add(l.item)} style={qb()}><Ionicons name="add" size={18} color={C.brand} /></Pressable>
              <Field style={{ flex: 1, marginBottom: 0 }} value={l.note} onChangeText={(t) => cart.setLineNote(l.item.id, t)} placeholder="Note: no sugar, extra shot…" />
            </Row>
          </View>
        ))}
      </View>
      <Field style={{ marginTop: 10 }} label="Note for the kitchen" value={cart.note} onChangeText={cart.setNote} />

      <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginVertical: 14 }}>
        <KV k="Subtotal" v={ugx(totals.subtotal)} />
        {totals.fee > 0 && <KV k="Delivery" v={ugx(totals.fee)} />}
        <KV k="Total" v={ugx(totals.total)} bold />
      </View>
    </Sheet>
  );
}

const qb = () => ({ width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card } as const);