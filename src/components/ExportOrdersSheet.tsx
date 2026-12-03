import React, { useState } from 'react';
import { Text } from 'react-native';
import { api } from '@/lib/api';
import { eat, saveCsv, toCsv } from '@/lib/csv';
import { METHOD_LABEL } from '@/lib/money';
import { TYPE_LABEL } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import type { Order } from '@/lib/types';
import { C } from '@/lib/theme';
import { Btn, Chip, ErrorBanner, Row, Sheet, SuccessBanner } from './ui';

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'lastmonth';
const LABELS: Record<Preset, string> = { today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', '30d': 'Last 30 days', month: 'This month', lastmonth: 'Last month' };

function rangeOf(p: Preset): [string, string] {
  const t = new Date();
  switch (p) {
    case 'today': return [ymd(t), ymd(t)];
    case 'yesterday': { const y = ymd(addDays(t, -1)); return [y, y]; }
    case '7d': return [ymd(addDays(t, -6)), ymd(t)];
    case '30d': return [ymd(addDays(t, -29)), ymd(t)];
    case 'month': return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(t)];
    default: return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
  }
}

export const ORDER_HEADERS = ['Order', 'Date and time (EAT)', 'Type', 'Table', 'Customer', 'Phone', 'Status', 'Payment status', 'Items', 'Subtotal',
  'Discount', 'Discount reason', 'Delivery fee', 'Total', 'Paid', 'Refunded', 'Balance due', 'Payments', 'Cashier', 'Waiter', 'Prep seconds', 'Note'];

export const orderRow = (o: Order) => [
  o.number, eat(o.created_at), TYPE_LABEL[o.order_type], o.table_number, o.customer_name, o.customer_phone, o.status, o.payment_status,
  o.items.map((i) => `${i.quantity}x ${i.name}`).join('; '), o.subtotal, o.discount_amount, o.discount_reason, o.delivery_fee, o.total,
  o.paid, o.refunded, o.balance, o.payments.map((p) => `${METHOD_LABEL[p.method]} ${p.amount}`).join('; '),
  o.created_by_name, o.waiter_name ?? '', o.prep_seconds, o.note,
];

/** Pick a period and download every order in it as a spreadsheet-ready CSV. */
export function ExportOrdersSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [preset, setPreset] = useState<Preset>('today');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const run = async () => {
    setBusy(true); setErr(null); setDone(null);
    try {
      const [from, to] = rangeOf(preset);
      const orders = await api.orders({ from, to, limit: 1000, sort: 'asc' });
      if (orders.length === 0) { setErr('There are no orders in that period.'); return; }
      await saveCsv(`breen-orders-${from}_to_${to}.csv`, toCsv([ORDER_HEADERS, ...orders.map(orderRow)]));
      setDone(`${orders.length} order${orders.length === 1 ? '' : 's'} exported${orders.length >= 1000 ? ' (limit reached, choose a shorter period for the rest)' : ''}.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Export orders"
      footer={<Btn icon="download-outline" label="Download CSV" loading={busy} onPress={run} />}>
      <Text style={{ color: C.soft, marginBottom: 12 }}>One row per order with items, discounts, payments and who served it. Opens in Excel or Google Sheets.</Text>
      {err && <ErrorBanner text={err} />}
      {done && <SuccessBanner text={done} />}
      <Row style={{ flexWrap: 'wrap' }}>
        {(Object.keys(LABELS) as Preset[]).map((p) => <Chip key={p} label={LABELS[p]} active={preset === p} onPress={() => setPreset(p)} />)}
      </Row>
    </Sheet>
  );
}
