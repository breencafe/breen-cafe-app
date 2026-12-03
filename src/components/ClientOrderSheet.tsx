import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { METHOD_LABEL, ugx } from '@/lib/money';
import { C, PAY_COLOR, STATUS_COLOR, TYPE_LABEL } from '@/lib/theme';
import type { Order } from '@/lib/types';
import { dateTimeOf } from '@/lib/time';
import { useAuth } from '@/context/Auth';
import { printReceipt, shareReceiptPdf, shareReceiptText } from '@/lib/receipt';
import { Badge, Btn, ErrorBanner, KV, Row, Sheet } from './ui';

export function ClientOrderSheet({ orderId, onClose }: { orderId: number | null; onClose: () => void }) {
  const [order, setOrder] = useState<Order | null>(null);
  const { settings } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const guard = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { Alert.alert('Receipt', (e as Error).message); } };

  const load = useCallback(async (id: number) => {
    try { setOrder(await api.order(id)); setErr(null); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { setOrder(null); if (orderId) void load(orderId); }, [orderId, load]);

  if (!orderId) return null;
  const o = order;

  return (
    <Sheet visible onClose={onClose} title={o ? `Order ${o.number}` : 'Order'} tall>
      {err && <ErrorBanner text={err} />}
      {!o ? <Text style={{ color: C.soft }}>Loading…</Text> : (
        <>
          <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>
            <Badge label={STATUS_COLOR[o.status].label} fg={STATUS_COLOR[o.status].fg} bg={STATUS_COLOR[o.status].bg} />
            <Badge label={PAY_COLOR[o.payment_status].label} fg={PAY_COLOR[o.payment_status].fg} bg={PAY_COLOR[o.payment_status].bg} />
            <Badge label={TYPE_LABEL[o.order_type]} fg={C.brand} bg={C.accentSoft} />
          </Row>
          <Text style={{ color: C.soft, marginBottom: 8 }}>{dateTimeOf(o.created_at)}</Text>
          {o.order_type === 'delivery' && !!o.delivery_address && <Text style={{ color: C.ink }}>📍 {o.delivery_address}</Text>}
          {!!o.note && <Text style={{ color: C.warn, marginTop: 4 }}>Note: {o.note}</Text>}

          <View style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 14 }}>
            {o.items.map((i) => (
              <View key={i.id} style={{ paddingVertical: 5 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{i.quantity} × {i.name}</Text>
                  <Text style={{ color: C.ink }}>{ugx(i.unit_price * i.quantity)}</Text>
                </Row>
                {!!i.note && <Text style={{ color: C.soft, fontSize: 12 }}>{i.note}</Text>}
              </View>
            ))}
            <View style={{ height: 1, backgroundColor: C.line, marginVertical: 8 }} />
            <KV k="Subtotal" v={ugx(o.subtotal)} />
            {o.discount_amount > 0 && <KV k="Discount" v={`-${ugx(o.discount_amount)}`} color={C.good} />}
            {o.delivery_fee > 0 && <KV k="Delivery fee" v={ugx(o.delivery_fee)} />}
            <KV k="Total" v={ugx(o.total)} bold />
            {o.payments.map((p) => (
              <KV key={p.id} k={`Paid · ${METHOD_LABEL[p.method]}`} v={ugx(p.amount)} />
            ))}
            {o.balance > 0 && o.status !== 'cancelled' && <KV k="To pay on collection/delivery" v={ugx(o.balance)} bold color={C.warn} />}
          </View>

          {o.status === 'pending' && <Text style={{ color: C.warn, marginTop: 16, fontWeight: '600' }}>Waiting for the kitchen to start.</Text>}
          {o.status === 'preparing' && <Text style={{ color: C.info, marginTop: 16, fontWeight: '600' }}>Being prepared…</Text>}
          {o.status === 'ready' && <Text style={{ color: C.good, marginTop: 16, fontWeight: '600' }}>Ready! Come pick it up or wait for delivery.</Text>}
          {o.status === 'out_for_delivery' && <Text style={{ color: C.brand, marginTop: 16, fontWeight: '600' }}>On the way to you 🛵</Text>}
          {o.status === 'completed' && <Text style={{ color: C.soft, marginTop: 16 }}>Completed. Enjoy!</Text>}
          {o.status === 'cancelled' && <Text style={{ color: C.bad, marginTop: 16, fontWeight: '600' }}>This order was cancelled.</Text>}

          <Text style={{ fontWeight: '800', color: C.ink, marginTop: 16, marginBottom: 8 }}>Your Receipt</Text>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Btn small kind="ghost" icon="print-outline" label="Print / Save" onPress={() => guard(() => printReceipt(o, settings))} />
            <Btn small kind="ghost" icon="document-outline" label="PDF" onPress={() => guard(() => shareReceiptPdf(o, settings))} />
            <Btn small kind="ghost" icon="share-outline" label="Share" onPress={() => guard(() => shareReceiptText(o, settings))} />
          </Row>

          {(!!settings.receipt_footer || !!settings.cafe_phone) && (
            <View style={{ backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.line, padding: 10, marginTop: 14 }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: C.soft, marginBottom: 2 }}>IMPORTANT NOTICE</Text>
              {!!settings.receipt_footer && <Text style={{ color: C.ink, fontSize: 12 }}>{settings.receipt_footer}</Text>}
              {!!settings.cafe_phone && <Text style={{ color: C.soft, fontSize: 12, marginTop: 2 }}>Need help? Call {settings.cafe_phone}</Text>}
            </View>
          )}
        </>
      )}
    </Sheet>
  );
}