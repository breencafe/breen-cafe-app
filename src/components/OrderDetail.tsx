import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { METHODS, METHOD_LABEL, resolvePayments, ugx } from '@/lib/money';
import {
  CASHIER_DISCOUNT_LIMIT_PCT, canDiscount, canRefund, canTakePayment,
} from '@/lib/permissions';
import { printReceipt, sendReceiptSmsToClient, sendReceiptWhatsAppToClient, shareReceiptPdf, shareReceiptText } from '@/lib/receipt';
import { printReceiptBluetooth } from '@/lib/bluetoothPrinter';
import { C, PAY_COLOR, STATUS_COLOR, TYPE_LABEL } from '@/lib/theme';
import type { Discount, Order, PayMethod } from '@/lib/types';
import { dateTimeOf, humanDuration } from '@/lib/time';
import { useAuth } from '@/context/Auth';
import { PaymentEditor, newRow, paymentsReady } from './PaymentEditor';
import { Badge, Btn, Chip, ErrorBanner, Field, KV, Row, Sheet, Segmented, asInt, digits } from './ui';
import type { PayRow } from '@/lib/money';

type Mode = null | 'pay' | 'refund' | 'discount';

export function OrderDetailSheet({ orderId, onClose, onChanged }: { orderId: number | null; onClose: () => void; onChanged?: () => void }) {
  const { user, settings } = useAuth();
  const [order, setOrder] = useState<Order | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Mode>(null);
  const [receiptMenuOpen, setReceiptMenuOpen] = useState(false);
  const [msgOpen, setMsgOpen] = useState(false);
  const [clientPhone, setClientPhone] = useState('');
  const [clientMsg, setClientMsg] = useState('');

  const load = useCallback(async (id: number) => {
    try { setOrder(await api.order(id)); setErr(null); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { setMode(null); setReceiptMenuOpen(false); setMsgOpen(false); setClientMsg(''); setOrder(null); if (orderId) void load(orderId); }, [orderId, load]);
  useEffect(() => { if (order?.customer_phone) setClientPhone(order.customer_phone); else setClientPhone(''); }, [order?.id, order?.customer_phone]);

  const run = async (fn: () => Promise<Order>) => {
    setBusy(true); setErr(null);
    try { setOrder(await fn()); setMode(null); onChanged?.(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const guard = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { Alert.alert('Could not share receipt', (e as Error).message); } };

  if (!orderId || !user) return null;
  const o = order;
  const open = o && ['pending', 'preparing', 'ready', 'out_for_delivery'].includes(o.status);
  const st = o ? STATUS_COLOR[o.status] : null;
  const ps = o ? PAY_COLOR[o.payment_status] : null;
  const refundable = o ? o.paid - o.refunded : 0;

  return (
    <>
      <Sheet visible onClose={onClose} title={o ? `Order ${o.number}` : 'Order'} tall>
        {err && <ErrorBanner text={err} />}
        {!o ? <Text style={{ color: C.soft }}>Loading…</Text> : (
          <>
            <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>
              {st && <Badge label={st.label} fg={st.fg} bg={st.bg} />}
              {ps && <Badge label={ps.label} fg={ps.fg} bg={ps.bg} />}
              <Badge label={TYPE_LABEL[o.order_type]} fg={C.brand} bg={C.accentSoft} />
            </Row>
            <Text style={{ color: C.soft, marginBottom: 2 }}>{dateTimeOf(o.created_at)} · by {o.created_by_name}{o.waiter_name && o.waiter_id !== o.created_by ? ` · waiter ${o.waiter_name}` : ''}</Text>
            {o.order_type === 'dine_in' && !!o.table_number && <Text style={{ color: C.ink, fontWeight: '700' }}>Table {o.table_number}</Text>}
            {!!o.customer_name && <Text style={{ color: C.ink }}>{o.customer_name}{o.customer_phone ? ` · ${o.customer_phone}` : ''}</Text>}
            {!!o.delivery_address && <Text style={{ color: C.ink }}>📍 {o.delivery_address}</Text>}
            {!!o.note && <Text style={{ color: C.warn, marginTop: 4 }}>Note: {o.note}</Text>}
            {o.prep_seconds != null && <Text style={{ color: C.soft, marginTop: 4 }}>Prep time {humanDuration(o.prep_seconds)}{o.wait_seconds != null ? ` · waited ${humanDuration(o.wait_seconds)} to start` : ''}</Text>}

            <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 14 }}>
              {o.items.map((i) => (
                <View key={i.id} style={{ paddingVertical: 5 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{i.quantity} × {i.name}</Text>
                    <Text style={{ color: C.ink }}>{ugx(i.unit_price * i.quantity)}</Text>
                  </Row>
                  {!!i.note && <Text style={{ color: C.soft, fontSize: 12 }}>{i.note}</Text>}
                  {i.refunded_qty > 0 && <Text style={{ color: C.bad, fontSize: 12 }}>{i.refunded_qty} refunded</Text>}
                </View>
              ))}
              <View style={{ height: 1, backgroundColor: C.line, marginVertical: 8 }} />
              <KV k="Subtotal" v={ugx(o.subtotal)} />
              {o.discount_amount > 0 && <KV k={`Discount${o.discount_type === 'percent' ? ` (${o.discount_value}%)` : ''}${o.discount_reason ? ` · ${o.discount_reason}` : ''}`} v={`-${ugx(o.discount_amount)}`} color={C.good} />}
              {o.delivery_fee > 0 && <KV k="Delivery fee" v={ugx(o.delivery_fee)} />}
              <KV k="Total" v={ugx(o.total)} bold />
              {o.payments.map((p) => <KV key={p.id} k={`Paid · ${METHOD_LABEL[p.method]}${p.reference ? ` (${p.reference})` : ''}`} v={ugx(p.amount)} />)}
              {o.refunds.map((r) => <KV key={r.id} k={`Refund · ${METHOD_LABEL[r.method]} · ${r.reason}`} v={`-${ugx(r.amount)}`} color={C.bad} />)}
              {o.balance > 0 && o.status !== 'cancelled' && <KV k="Balance due" v={ugx(o.balance)} bold color={C.bad} />}
            </View>

            <Text style={{ fontWeight: '800', color: C.ink, marginTop: 16, marginBottom: 8 }}>Receipt</Text>
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              <Btn small kind="accent" icon="print-outline" label="Print" onPress={() => guard(() => printReceipt(o, settings))} />
              <Btn small kind={receiptMenuOpen ? 'soft' : 'ghost'} icon={receiptMenuOpen ? 'chevron-up-outline' : 'chevron-down-outline'} label="More options" onPress={() => setReceiptMenuOpen(!receiptMenuOpen)} />
            </Row>
            {receiptMenuOpen && (
              <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 10, marginTop: 8, gap: 6 }}>
                <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                  <Btn small kind="ghost" icon="receipt-outline" label="POS Print (BT / USB)" onPress={() => { setReceiptMenuOpen(false); void guard(() => printReceiptBluetooth(o, settings, { throwOnUnpaired: true })); }} />
                  <Btn small kind="ghost" icon="document-outline" label="Save PDF" onPress={() => { setReceiptMenuOpen(false); void guard(() => shareReceiptPdf(o, settings)); }} />
                  <Btn small kind="ghost" icon="chatbubble-outline" label={o.customer_phone ? `SMS ${o.customer_phone}` : 'SMS Client'} onPress={() => { setReceiptMenuOpen(false); if (o.customer_phone) void guard(() => sendReceiptSmsToClient(o, settings)); else setMsgOpen(true); }} />
                  <Btn small kind="ghost" icon="logo-whatsapp" label="WhatsApp" onPress={() => { setReceiptMenuOpen(false); void guard(() => sendReceiptWhatsAppToClient(o, settings, { phone: clientPhone || o.customer_phone })); }} />
                  <Btn small kind="ghost" icon="share-outline" label="Share text" onPress={() => { setReceiptMenuOpen(false); void guard(() => shareReceiptText(o, settings)); }} />
                  <Btn small kind={msgOpen ? 'soft' : 'ghost'} icon="mail-outline" label={msgOpen ? 'Hide message' : 'Message client'} onPress={() => { setReceiptMenuOpen(false); setMsgOpen(!msgOpen); }} />
                </Row>
              </View>
            )}

            {msgOpen && (
              <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 10, gap: 8 }}>
                <Text style={{ fontWeight: '700', color: C.ink, fontSize: 13 }}>Send receipt &amp; notice to client</Text>
                <Field label="Client phone number" keyboardType="phone-pad" value={clientPhone} onChangeText={setClientPhone} placeholder="e.g. 0775244818" />
                <Field label="Important communication (optional)" value={clientMsg} onChangeText={setClientMsg} placeholder="e.g. Your order is ready for pickup / rider is on the way" />
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Btn small kind="accent" icon="chatbubble-outline" label="Send SMS" onPress={() => guard(() => sendReceiptSmsToClient(o, settings, { phone: clientPhone, message: clientMsg }))} />
                  <Btn small kind="good" icon="logo-whatsapp" label="Send WhatsApp" onPress={() => guard(() => sendReceiptWhatsAppToClient(o, settings, { phone: clientPhone, message: clientMsg }))} />
                </Row>
              </View>
            )}

            <Text style={{ fontWeight: '800', color: C.ink, marginTop: 16, marginBottom: 8 }}>Actions</Text>
            <View style={{ gap: 8 }}>
              {o.balance > 0 && o.status !== 'cancelled' && canTakePayment(user.role) && (
                <Btn kind="good" icon="cash-outline" label={`Take payment · ${ugx(o.balance)}`} onPress={() => setMode('pay')} />
              )}
              {o.status === 'ready' && o.order_type === 'delivery' && (
                <Btn icon="bicycle" label="Send out for delivery" loading={busy} onPress={() => run(() => api.setStatus(o.id, 'out_for_delivery'))} />
              )}
              {(o.status === 'ready' || o.status === 'out_for_delivery') && (
                <Btn icon="checkmark-done" loading={busy}
                  label={o.order_type === 'dine_in' ? 'Mark served' : o.order_type === 'delivery' ? 'Mark delivered' : 'Mark collected'}
                  onPress={() => run(() => api.setStatus(o.id, 'completed'))} />
              )}
              {open && o.paid === 0 && canDiscount(user.role) && (
                <Btn kind="ghost" icon="pricetag-outline" label={o.discount_amount ? 'Change discount' : 'Apply discount'} onPress={() => setMode('discount')} />
              )}
              {open && o.paid === 0 && (
                <Btn kind="danger" icon="close-circle-outline" label="Cancel order" loading={busy}
                  onPress={() => Alert.alert('Cancel this order?', 'The kitchen will stop working on it.', [
                    { text: 'Keep it', style: 'cancel' }, { text: 'Cancel order', style: 'destructive', onPress: () => void run(() => api.setStatus(o.id, 'cancelled')) },
                  ])} />
              )}
              {refundable > 0 && canRefund(user.role) && (
                <Btn kind="ghost" icon="return-down-back" label="Refund…" onPress={() => setMode('refund')} />
              )}
              {o.paid > 0 && !canRefund(user.role) && <Text style={{ color: C.soft, fontSize: 12 }}>Refunds need a manager or owner.</Text>}
            </View>
          </>
        )}
      </Sheet>

      {o && mode === 'pay' && <PaySheet order={o} busy={busy} onClose={() => setMode(null)}
        onSubmit={(payments) => run(() => api.pay(o.id, payments))} />}
      {o && mode === 'discount' && <DiscountSheet order={o} role={user.role} busy={busy} onClose={() => setMode(null)}
        onSubmit={(d) => run(() => api.discount(o.id, d))} />}
      {o && mode === 'refund' && <RefundSheet order={o} busy={busy} onClose={() => setMode(null)}
        onSubmit={(body) => run(() => api.refund(o.id, body))} />}
    </>
  );
}

function PaySheet({ order, busy, onClose, onSubmit }: { order: Order; busy: boolean; onClose: () => void; onSubmit: (p: ReturnType<typeof paymentsReady>['payments']) => void }) {
  const [rows, setRows] = useState<PayRow[]>([newRow('cash', String(order.balance))]);
  const chk = paymentsReady(rows, order.balance);
  return (
    <Sheet visible onClose={onClose} title="Take payment" tall
      footer={<Btn kind="good" icon="checkmark" label={`Record ${ugx(chk.tendered - chk.change)}`} disabled={!chk.ok} loading={busy} onPress={() => onSubmit(chk.payments)} />}>
      <PaymentEditor due={order.balance} rows={rows} onChange={setRows} />
    </Sheet>
  );
}

function DiscountSheet({ order, role, busy, onClose, onSubmit }: { order: Order; role: string; busy: boolean; onClose: () => void; onSubmit: (d: Discount) => void }) {
  const [type, setType] = useState<'percent' | 'amount'>(order.discount_type ?? 'percent');
  const [value, setValue] = useState(order.discount_value ? String(order.discount_value) : '');
  const [reason, setReason] = useState(order.discount_reason);
  const cashier = role === 'cashier';
  const preview = type === 'percent' ? Math.round((order.subtotal * Math.min(asInt(value), 100)) / 100) : Math.min(asInt(value), order.subtotal);
  const over = cashier && preview > (order.subtotal * CASHIER_DISCOUNT_LIMIT_PCT) / 100;
  return (
    <Sheet visible onClose={onClose} title="Discount"
      footer={<>
        <Btn kind="accent" icon="pricetag" label={asInt(value) ? `Apply −${ugx(preview)}` : 'Remove discount'} loading={busy} disabled={over}
          onPress={() => onSubmit({ type, value: asInt(value), reason })} />
      </>}>
      <Segmented value={type} onChange={setType} options={[{ value: 'percent', label: 'Percent %' }, { value: 'amount', label: 'Amount UGX' }]} />
      <Field label={type === 'percent' ? 'Percent off' : 'Amount off (UGX)'} keyboardType="number-pad" value={value} onChangeText={(t) => setValue(digits(t))} placeholder="0" />
      <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>
        {(type === 'percent' ? ['5', '10', '15', '20'] : ['1000', '2000', '5000']).map((v) => <Chip key={v} label={type === 'percent' ? `${v}%` : ugx(Number(v))} onPress={() => setValue(v)} />)}
      </Row>
      <Field label="Reason" value={reason} onChangeText={setReason} placeholder="Staff, loyalty, church event…" />
      <KV k="Order subtotal" v={ugx(order.subtotal)} />
      <KV k="New total" v={ugx(order.subtotal - preview + order.delivery_fee)} bold />
      {over && <Text style={{ color: C.bad, marginTop: 6 }}>Cashiers can give up to {CASHIER_DISCOUNT_LIMIT_PCT}%. Ask a manager for more.</Text>}
    </Sheet>
  );
}

function RefundSheet({ order, busy, onClose, onSubmit }: { order: Order; busy: boolean; onClose: () => void; onSubmit: (b: Parameters<typeof api.refund>[1]) => void }) {
  const refundable = order.paid - order.refunded;
  const [qty, setQty] = useState<Record<number, number>>({});
  const [restock, setRestock] = useState(false);
  const [method, setMethod] = useState<PayMethod>(order.payments[0]?.method ?? 'cash');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'items' | 'full' | 'amount'>('items');
  const [amount, setAmount] = useState('');

  const value = order.items.reduce((s, i) => s + i.unit_price * (qty[i.id] || 0), 0);
  const itemsAmount = order.subtotal > 0 ? Math.round((value * (order.subtotal - order.discount_amount)) / order.subtotal) : value;
  const preview = mode === 'full' ? refundable : mode === 'amount' ? asInt(amount) : itemsAmount;
  const ok = reason.trim().length > 2 && preview > 0 && preview <= refundable;

  const submit = () => {
    if (mode === 'full') return onSubmit({ full: true, method, reason, restock });
    if (mode === 'amount') return onSubmit({ amount: asInt(amount), method, reason });
    onSubmit({ method, reason, items: order.items.filter((i) => qty[i.id] > 0).map((i) => ({ order_item_id: i.id, quantity: qty[i.id], restock })) });
  };
  return (
    <Sheet visible onClose={onClose} title="Refund" tall
      footer={<Btn kind="danger" icon="return-down-back" label={`Refund ${ugx(preview)}`} disabled={!ok} loading={busy} onPress={submit} />}>
      <Text style={{ color: C.soft, marginBottom: 10 }}>Up to {ugx(refundable)} can still be refunded on this order.</Text>
      <Segmented value={mode} onChange={setMode} options={[{ value: 'items', label: 'By item' }, { value: 'full', label: 'Everything' }, { value: 'amount', label: 'Amount' }]} />
      {mode === 'items' && order.items.map((i) => {
        const left = i.quantity - i.refunded_qty;
        return (
          <Row key={i.id} style={{ justifyContent: 'space-between', paddingVertical: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600', color: C.ink }}>{i.name}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{left} refundable · {ugx(i.unit_price)} each</Text>
            </View>
            <Row>
              <Btn small kind="ghost" label="−" disabled={!qty[i.id]} onPress={() => setQty({ ...qty, [i.id]: Math.max(0, (qty[i.id] || 0) - 1) })} />
              <Text style={{ width: 24, textAlign: 'center', fontWeight: '800' }}>{qty[i.id] || 0}</Text>
              <Btn small kind="ghost" label="+" disabled={(qty[i.id] || 0) >= left} onPress={() => setQty({ ...qty, [i.id]: (qty[i.id] || 0) + 1 })} />
            </Row>
          </Row>
        );
      })}
      {mode === 'amount' && <Field label="Refund amount (UGX)" keyboardType="number-pad" value={amount} onChangeText={(t) => setAmount(digits(t))} placeholder="0" />}
      {mode !== 'amount' && (
        <Row style={{ marginVertical: 8 }}>
          <Chip label={restock ? 'Return to stock ✓' : 'Return to stock'} active={restock} onPress={() => setRestock(!restock)} />
        </Row>
      )}
      <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginTop: 6, marginBottom: 6 }}>PAID BACK VIA</Text>
      <Row style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {METHODS.map((m) => <Chip key={m} label={METHOD_LABEL[m]} active={method === m} onPress={() => setMethod(m)} />)}
      </Row>
      <Field label="Reason (required)" value={reason} onChangeText={setReason} placeholder="Wrong order, cold coffee, customer left…" />
    </Sheet>
  );
}