import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { CASHIER_DISCOUNT_LIMIT_PCT, canDiscount, canTakePayment } from '@/lib/permissions';
import { C, TYPE_ICON, TYPE_LABEL } from '@/lib/theme';
import type { OrderType, Staff } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useCart } from '@/context/Cart';
import { PaymentEditor, newRow, paymentsReady } from './PaymentEditor';
import { Btn, Chip, ErrorBanner, Field, KV, Row, Segmented, Sheet, asInt, digits } from './ui';
import type { PayRow } from '@/lib/money';
import { useNetwork } from '@/context/Network';
import { useOutbox } from '@/context/Outbox';
import { describeLines, isRetryable, newRef } from '@/lib/outbox';
import { getBluetoothPrinterConfig, printReceiptBluetooth } from '@/lib/bluetoothPrinter';

export function CheckoutSheet({ visible, onClose, onPlaced, onQueued }: { visible: boolean; onClose: () => void; onPlaced: (orderId: number, btNotice?: string) => void; onQueued: (summary: string) => void }) {
  const { user } = useAuth();
  const cart = useCart();
  const { online } = useNetwork();
  const outbox = useOutbox();
  const [payNow, setPayNow] = useState(false);
  const [rows, setRows] = useState<PayRow[]>([newRow('cash')]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [showDiscount, setShowDiscount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const mayPay = !!user && canTakePayment(user.role);
  const mayDiscount = !!user && canDiscount(user.role);
  const { totals } = cart;
  const { settings } = useAuth();
  useEffect(() => { if (cart.orderType === 'delivery' && cart.deliveryFee === '') cart.setDeliveryFee((settings.delivery_fee ?? '').replace(/[^0-9]/g, '')); }, [cart.orderType]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (visible && user && user.role !== 'waiter') api.staff(user.location_id).then(setStaff).catch(() => { /* offline: keep the last list */ }).catch(() => {}); }, [visible, user]);
  // sensible default: pay straight away for takeaway/delivery, run a tab for dine-in
  useEffect(() => { setPayNow(mayPay && cart.orderType !== 'dine_in'); }, [cart.orderType, mayPay]);
  useEffect(() => { if (payNow) setRows([newRow('cash', String(totals.total))]); }, [payNow, totals.total]);

  const pay = paymentsReady(rows, totals.total);
  const setD = (patch: Partial<NonNullable<typeof cart.discount>>) =>
    cart.setDiscount({ type: 'percent', value: 0, reason: '', ...(cart.discount ?? {}), ...patch });
  const overLimit = user?.role === 'cashier' && totals.discount > (totals.subtotal * CASHIER_DISCOUNT_LIMIT_PCT) / 100;

  const missing =
    cart.orderType === 'delivery' && (!cart.phone.trim() || !cart.address.trim()) ? 'Delivery needs a phone number and an address' :
    overLimit ? `Cashiers can give up to ${CASHIER_DISCOUNT_LIMIT_PCT}% off` :
    payNow && !pay.ok ? 'Complete the payment to continue' : null;

  const submit = async () => {
    setBusy(true); setErr(null);
    const payload = {
      order_type: cart.orderType,
      table_number: cart.table, customer_name: cart.customerName, customer_phone: cart.phone,
      delivery_address: cart.address, delivery_fee: asInt(cart.deliveryFee), note: cart.note,
      waiter_id: cart.waiterId ?? undefined,
      items: cart.lines.map((l) => ({ menu_item_id: l.item.id, quantity: l.qty, note: l.note })),
      discount: cart.discount && cart.discount.value ? cart.discount : null,
      payments: payNow ? pay.payments : undefined,
    };
    const ref = newRef();                      // the same reference is used if we have to save the order and send it later
    const summary = describeLines(cart.lines.map((l) => ({ name: l.item.name, qty: l.qty })));
    const saveOffline = () => { outbox.enqueue(payload, totals.total, summary, ref); cart.clear(); onQueued(summary); };
    try {
      if (!online) { saveOffline(); return; }
      const order = await api.createOrder(payload, ref);
      cart.clear();
      let btNotice: string | undefined;
      try {
        const btCfg = await getBluetoothPrinterConfig();
        if (btCfg.enabled && btCfg.autoPrintOnOrder) {
          const res = await printReceiptBluetooth(order, settings);
          btNotice = res.message;
        }
      } catch (btErr) {
        btNotice = `Bluetooth print skipped: ${(btErr as Error).message}`;
      }
      onPlaced(order.id, btNotice);
    } catch (e) {
      if (isRetryable(e)) saveOffline();      // no signal or server busy: keep the order safe on this phone
      else setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Order · ${cart.count} item${cart.count === 1 ? '' : 's'}`} tall
      footer={<>
        {!online && <Text style={{ color: C.warn, textAlign: 'center', fontWeight: '600' }}>You are offline. This order will be saved on this phone and sent to the kitchen automatically when the internet returns.</Text>}
        {missing && <Text style={{ color: C.warn, textAlign: 'center', fontWeight: '600' }}>{missing}</Text>}
        <Btn kind={payNow ? 'good' : 'primary'} icon={payNow ? 'checkmark-circle' : 'flame'} loading={busy} disabled={!!missing || cart.lines.length === 0}
          label={!online ? `Save order offline · ${ugx(totals.total)}` : payNow ? `Charge ${ugx(totals.total)} & send to kitchen` : `Send to kitchen · ${ugx(totals.total)}`} onPress={submit} />
      </>}>
      {err && <ErrorBanner text={err} />}

      <Segmented<OrderType> value={cart.orderType} onChange={cart.setOrderType}
        options={(['dine_in', 'takeaway', 'delivery'] as OrderType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))} />

      {cart.orderType === 'dine_in' && (
        <>
          <Field label="Table" value={cart.table} onChangeText={cart.setTable} placeholder="e.g. 4 or Garden 2" />
          {user?.role !== 'waiter' && staff.length > 0 && (
            <View style={{ marginBottom: 10 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>WAITER TO NOTIFY</Text>
              <Row style={{ flexWrap: 'wrap' }}>
                {staff.filter((s) => s.role === 'waiter' || s.id === user?.id).map((s) => (
                  <Chip key={s.id} label={s.id === user?.id ? 'Me' : s.name} active={(cart.waiterId ?? user?.id) === s.id} onPress={() => cart.setWaiterId(s.id)} />
                ))}
              </Row>
            </View>
          )}
        </>
      )}
      {cart.orderType !== 'dine_in' && (
        <Row>
          <Field style={{ flex: 1 }} label="Customer" value={cart.customerName} onChangeText={cart.setCustomerName} placeholder="Name (optional)" />
          <Field style={{ flex: 1 }} label={cart.orderType === 'delivery' ? 'Phone *' : 'Phone'} value={cart.phone} onChangeText={cart.setPhone} keyboardType="phone-pad" placeholder="07…" />
        </Row>
      )}
      {cart.orderType === 'delivery' && (
        <>
          <Field label="Delivery address *" value={cart.address} onChangeText={cart.setAddress} placeholder="Area, street, landmark" />
          <Field label="Delivery fee (UGX)" value={cart.deliveryFee} onChangeText={(t) => cart.setDeliveryFee(digits(t))} keyboardType="number-pad" placeholder="0" />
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
              <Pressable onPress={() => cart.dec(l.item.id)} style={qb()}><Ionicons name={l.qty === 1 ? 'trash-outline' : 'remove'} size={18} color={C.brand} /></Pressable>
              <Text style={{ minWidth: 26, textAlign: 'center', fontWeight: '800', fontSize: 16 }}>{l.qty}</Text>
              <Pressable onPress={() => cart.add(l.item)} style={qb()}><Ionicons name="add" size={18} color={C.brand} /></Pressable>
              <Field style={{ flex: 1, marginBottom: 0 }} value={l.note} onChangeText={(t) => cart.setLineNote(l.item.id, t)} placeholder="Note: no sugar, extra shot…" />
            </Row>
          </View>
        ))}
      </View>
      <Field style={{ marginTop: 10 }} label="Order note for kitchen" value={cart.note} onChangeText={cart.setNote} />

      {mayDiscount && (
        <View style={{ marginBottom: 10 }}>
          <Chip icon="pricetag-outline" label={showDiscount || cart.discount?.value ? 'Discount' : 'Add discount'} active={showDiscount} onPress={() => setShowDiscount(!showDiscount)} />
          {showDiscount && (
            <View style={{ marginTop: 10 }}>
              <Segmented value={cart.discount?.type ?? 'percent'} onChange={(t) => setD({ type: t })} options={[{ value: 'percent', label: '%' }, { value: 'amount', label: 'UGX' }]} />
              <Row>
                <Field style={{ flex: 1 }} label="Value" keyboardType="number-pad" value={cart.discount?.value ? String(cart.discount.value) : ''} onChangeText={(t) => setD({ value: asInt(t) })} placeholder="0" />
                <Field style={{ flex: 2 }} label="Reason" value={cart.discount?.reason ?? ''} onChangeText={(t) => setD({ reason: t })} placeholder="Staff, loyalty…" />
              </Row>
            </View>
          )}
        </View>
      )}

      <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginBottom: 14 }}>
        <KV k="Subtotal" v={ugx(totals.subtotal)} />
        {totals.discount > 0 && <KV k="Discount" v={`-${ugx(totals.discount)}`} color={C.good} />}
        {totals.fee > 0 && <KV k="Delivery" v={ugx(totals.fee)} />}
        <KV k="Total" v={ugx(totals.total)} bold />
      </View>

      {mayPay ? (
        <>
          <Segmented value={payNow ? 'now' : 'later'} onChange={(v) => setPayNow(v === 'now')}
            options={[{ value: 'later', label: 'Pay later (open tab)' }, { value: 'now', label: 'Pay now' }]} />
          {payNow && <PaymentEditor due={totals.total} rows={rows} onChange={setRows} />}
        </>
      ) : (
        <Text style={{ color: C.soft }}>The cashier will take payment after the order is placed.</Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 }}>
        <Ionicons name={TYPE_ICON[cart.orderType]} size={14} color={C.soft} />
        <Text style={{ color: C.soft, fontSize: 12 }}>Goes straight to the kitchen display.</Text>
      </View>
    </Sheet>
  );
}
const qb = () => ({ width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card } as const);