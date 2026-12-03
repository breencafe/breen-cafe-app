import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isConflictError,
  isDueForSync,
  makeItem,
  nextBackoffMs,
  parseStored,
  payloadHash,
  retryItem,
  syncAll,
  type OutboxItem,
} from '../outbox';
import {
  canDiscount,
  canManage,
  canRefund,
  canTakePayment,
  canViewReports,
  HOME_FOR,
  isVersionOutdated,
} from '../permissions';
import { exportAuditorPackXlsx, exportFinanceReportXlsx } from '../xlsxEngine';
import { buildEscPosReceipt, escPosToBase64 } from '../bluetoothPrinter';
import { normalizePhoneForWhatsApp } from '../receipt';
import { ugx } from '../money';
import type { Order, Settings } from '../types';

const SETTINGS: Settings = {
  cafe_name: 'Breen Cafe',
  cafe_tagline: 'Fresh coffee & meals',
  cafe_address: 'Kampala, Uganda',
  cafe_phone: '0775244818',
  receipt_footer: 'Thank you for visiting Breen Cafe!',
  delivery_fee: '2000',
};

const SAMPLE_ORDER: Order = {
  id: 101,
  number: 'BC-261202-001',
  order_type: 'delivery',
  status: 'completed',
  payment_status: 'paid',
  table_number: '',
  customer_name: 'Fred',
  customer_phone: '0775244818',
  delivery_address: 'Naalya',
  delivery_fee: 2000,
  note: 'Ring bell',
  subtotal: 15000,
  discount_type: 'amount',
  discount_value: 1000,
  discount_amount: 1000,
  discount_reason: 'Loyalty',
  total: 16000,
  paid: 16000,
  refunded: 0,
  balance: 0,
  created_by: 'u-1',
  created_by_name: 'Cashier',
  waiter_id: null,
  waiter_name: null,
  created_at: '2026-12-02T16:12:00.000Z',
  ready_at: null,
  completed_at: null,
  prep_seconds: null,
  ready_ack: 0,
  location_id: 1,
  started_at: null,
  wait_seconds: null,
  items: [
    { id: 1, order_id: 1, unit_cost: 0, menu_item_id: 10, name: 'Glazed Doughnuts', quantity: 2, unit_price: 4000, note: '', refunded_qty: 0 },
    { id: 2, order_id: 1, unit_cost: 0, menu_item_id: 11, name: 'Muffins', quantity: 1, unit_price: 7000, note: '', refunded_qty: 0 },
  ],
  payments: [{ id: 1, method: 'cash', amount: 16000, reference: '', created_at: '2026-12-02T16:12:00.000Z', created_by_name: 'POS Staff' }],
  refunds: [],
};

test('outbox exponential backoff scales and caps at 5 minutes', () => {
  assert.equal(nextBackoffMs(1), 5_000);
  assert.equal(nextBackoffMs(2), 10_000);
  assert.equal(nextBackoffMs(3), 20_000);
  assert.equal(nextBackoffMs(4), 40_000);
  assert.equal(nextBackoffMs(10), 300_000);
});

test('outbox detects conflict errors and enforces backoff until due or forced', async () => {
  assert.equal(isConflictError(Object.assign(new Error('Conflict'), { status: 409 })), true);
  assert.equal(isConflictError(new Error('duplicate key value violates unique constraint 23505')), true);
  assert.equal(isConflictError(new Error('Insufficient stock for Muffins')), true);
  assert.equal(isConflictError(new Error('Invalid discount')), false);

  const item: OutboxItem = makeItem('u-1', { order_type: 'takeaway', items: [{ menu_item_id: 1, quantity: 1 }] }, 5000, '1x Coffee', 1000, 'ref-a');
  const first = await syncAll([item], async () => {
    throw Object.assign(new Error('Network request failed'), { status: 0 });
  }, 10_000);

  assert.equal(first.offline, true);
  assert.equal(first.items[0].attempts, 1);
  assert.equal(first.items[0].nextRetryAt, 15_000);
  assert.equal(isDueForSync(first.items[0], 12_000, false), false);
  assert.equal(isDueForSync(first.items[0], 15_000, false), true);
  assert.equal(isDueForSync(first.items[0], 12_000, true), true);

  const reset = retryItem(first.items, 'ref-a');
  assert.equal(reset[0].nextRetryAt, undefined);
  assert.equal(reset[0].status, 'pending');
});

test('role permissions enforce security boundaries across roles', () => {
  assert.equal(canManage('owner'), true);
  assert.equal(canManage('manager'), true);
  assert.equal(canManage('cashier'), false);
  assert.equal(canRefund('owner'), true);
  assert.equal(canRefund('manager'), true);
  assert.equal(canRefund('cashier'), false);
  assert.equal(canTakePayment('cashier'), true);
  assert.equal(canTakePayment('kitchen'), false);
  assert.equal(canDiscount('waiter'), false);
  assert.equal(canViewReports('accountant'), true);
  assert.equal(HOME_FOR.accountant, 'finance');
  assert.equal(HOME_FOR.kitchen, 'kitchen');
  assert.equal(HOME_FOR.client, 'shop');
});

test('ESC/POS receipt builder and WhatsApp phone normalization work reliably', () => {
  const bytes58 = buildEscPosReceipt(SAMPLE_ORDER, SETTINGS, 58, 4);
  const bytes80 = buildEscPosReceipt(SAMPLE_ORDER, SETTINGS, 80, 4);
  assert.ok(bytes58 instanceof Uint8Array && bytes58.length > 100);
  assert.ok(bytes80 instanceof Uint8Array && bytes80.length > bytes58.length);
  assert.equal(bytes58[0], 0x1b);
  assert.equal(bytes58[1], 0x40);

  const b64 = escPosToBase64(bytes58);
  assert.ok(b64.length > 50);
  assert.match(b64, /^[A-Za-z0-9+/=]+$/);

  assert.equal(normalizePhoneForWhatsApp('0775 244 818'), '256775244818');
  assert.equal(normalizePhoneForWhatsApp('+256775244818'), '256775244818');
  assert.equal(ugx(16000), 'UGX 16,000');
});

test('version guard and finance Excel (.xlsx) generator work reliably', () => {
  assert.equal(isVersionOutdated('3.0.0', '4.0.0'), true);
  assert.equal(isVersionOutdated('4.0.0', '4.0.0'), false);
  assert.equal(isVersionOutdated('4.1.0', '4.0.0'), false);
  assert.equal(isVersionOutdated('4.0.0', ''), false);

  const xlsx = exportFinanceReportXlsx({
    title: 'Profit & Loss',
    subtitle: 'Dec 2026',
    columns: ['Account', 'UGX'],
    rows: [{ cells: ['Sales', '100,000'], kind: 'line' }],
    notes: ['Generated by Breen Cafe V4'],
  });
  assert.ok(xlsx instanceof Uint8Array && xlsx.length > 200);
  // ZIP magic bytes PK\x03\x04
  assert.equal(xlsx[0], 0x50);
  assert.equal(xlsx[1], 0x4b);
});

test('offline payloadHash and restart persistence preserve idempotency across retries', () => {
  const o1 = { order_type: 'takeaway' as const, items: [{ menu_item_id: 1, quantity: 2 }] };
  const o2 = { order_type: 'takeaway' as const, items: [{ menu_item_id: 1, quantity: 3 }] };
  assert.equal(payloadHash(o1), payloadHash(o1));
  assert.notEqual(payloadHash(o1), payloadHash(o2));

  const saved = makeItem('u-1', o1, 8000, '2x Doughnuts', 1000, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const restored = parseStored(JSON.stringify([saved]), 'u-1');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].id, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
});

test('multi-sheet auditor pack generates valid .xlsx zip container', () => {
  const bytes = exportAuditorPackXlsx([
    { name: 'General Ledger', columns: ['Date', 'Account', 'Debit', 'Credit'], rows: [['2026-12-01', 'Cash', 50000, 0]] },
    { name: 'AP Ageing', columns: ['Supplier', 'Total'], rows: [['Roastery Ltd', 120000]] },
  ]);
  assert.ok(bytes instanceof Uint8Array && bytes.length > 300);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
});
