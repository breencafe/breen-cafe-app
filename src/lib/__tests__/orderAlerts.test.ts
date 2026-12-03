import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alertKindFor, alertText, bannerOrders, dismissKey, forThisPerson, newCustomerOrders, newlyAlertable, newOrderText, orderIds, snapshot,
  waitingCustomerOrders, type StaffOrder, type TrackedOrder,
} from '../orderAlerts';

const o = (id: number, status: string, type = 'takeaway'): TrackedOrder => ({ id, number: `BC-2026-10-22-${String(id).padStart(3, '0')}`, status, order_type: type });

test('only ready and out-for-delivery are worth an alert', () => {
  assert.equal(alertKindFor('ready'), 'ready');
  assert.equal(alertKindFor('out_for_delivery'), 'on_the_way');
  for (const s of ['pending', 'preparing', 'completed', 'cancelled']) assert.equal(alertKindFor(s), null);
});

test('opening the app never replays orders that were already ready', () => {
  assert.deepEqual(newlyAlertable(null, [o(1, 'ready'), o(2, 'out_for_delivery')]), []);
});

test('an order that moves into ready is announced once', () => {
  const before = snapshot([o(1, 'preparing'), o(2, 'pending')]);
  const now = [o(1, 'ready'), o(2, 'preparing')];
  assert.deepEqual(newlyAlertable(before, now).map((x) => x.id), [1]);
  assert.deepEqual(newlyAlertable(snapshot(now), now), [], 'the next look finds nothing new');
});

test('delivery: ready, then on the way, are two separate alerts', () => {
  const a = snapshot([o(5, 'preparing', 'delivery')]);
  const ready = [o(5, 'ready', 'delivery')];
  assert.equal(newlyAlertable(a, ready).length, 1);
  assert.equal(newlyAlertable(snapshot(ready), [o(5, 'out_for_delivery', 'delivery')]).length, 1);
});

test('an order that appears already ready (placed and finished between looks) is announced', () => {
  assert.deepEqual(newlyAlertable(snapshot([o(1, 'preparing')]), [o(1, 'preparing'), o(9, 'ready')]).map((x) => x.id), [9]);
});

test('wording matches pickup and delivery', () => {
  assert.equal(alertText(o(3, 'ready')).title, 'Your order is ready 🎉');
  assert.match(alertText(o(3, 'ready')).body, /collect it/);
  assert.match(alertText(o(3, 'ready', 'delivery')).body, /on its way shortly/);
  assert.match(alertText(o(3, 'out_for_delivery', 'delivery')).title, /on its way/);
  assert.ok(alertText(o(3, 'ready')).body.includes('BC-2026-10-22-003'));
});

test('banners show until dismissed, and a new status brings the banner back', () => {
  const list = [o(1, 'ready'), o(2, 'preparing'), o(3, 'out_for_delivery', 'delivery')];
  assert.deepEqual(bannerOrders(list, new Set()).map((x) => x.id), [1, 3]);
  const dismissed = new Set([dismissKey(list[0])]);
  assert.deepEqual(bannerOrders(list, dismissed).map((x) => x.id), [3]);
  assert.deepEqual(bannerOrders([o(3, 'ready', 'delivery')], new Set([dismissKey(o(3, 'preparing'))])).map((x) => x.id), [3]);
});

const so = (id: number, over: Partial<StaffOrder> = {}): StaffOrder => ({ id, number: `BC-2026-10-24-${String(id).padStart(3, '0')}`, status: 'pending', order_type: 'takeaway', customer_id: 'c1', customer_name: 'Aisha', total: 25000, location_id: 1, ...over });

test('staff: opening the app never replays orders that were already there', () => {
  assert.deepEqual(newCustomerOrders(null, [so(1), so(2)]), []);
});

test('staff: a customer order that appears is announced once', () => {
  const seen = orderIds([so(1)]);
  assert.deepEqual(newCustomerOrders(seen, [so(1), so(2)]).map((o) => o.id), [2]);
  assert.deepEqual(newCustomerOrders(orderIds([so(1), so(2)]), [so(1), so(2)]), []);
});

test('staff: counter orders (no customer account) and orders already started do not alert', () => {
  const seen = orderIds([]);
  assert.deepEqual(newCustomerOrders(seen, [so(1, { customer_id: null }), so(2, { status: 'preparing' }), so(3, { customer_id: undefined })]), []);
});

test('staff: owners see every branch, others only their own', () => {
  const list = [so(1, { location_id: 1 }), so(2, { location_id: 2 }), so(3, { location_id: 3 })];
  assert.deepEqual(forThisPerson(list, 'owner', 2).map((o) => o.id), [1, 2, 3]);
  assert.deepEqual(forThisPerson(list, 'manager', 2).map((o) => o.id), [2]);
  assert.deepEqual(forThisPerson(list, 'kitchen', 3).map((o) => o.id), [3]);
  assert.deepEqual(forThisPerson(list, 'cashier', null), []);
});

test('staff: wording matches the database push', () => {
  assert.deepEqual(newOrderText(so(7, { customer_name: 'Aisha', total: 25000, order_type: 'delivery' })), { title: 'New order BC-2026-10-24-007', body: 'Aisha · Delivery · UGX 25,000' });
  assert.equal(newOrderText(so(1, { customer_name: '  ', order_type: 'takeaway', total: 1500000 })).body, 'A customer · Pickup · UGX 1,500,000');
  assert.match(newOrderText(so(1, { order_type: 'dine_in' })).body, /Dine-in/);
});

test('staff: the reminder banner stays until the order is started or dismissed', () => {
  const list = [so(1), so(2, { status: 'preparing' }), so(3), so(4, { customer_id: null })];
  assert.deepEqual(waitingCustomerOrders(list, new Set()).map((o) => o.id), [1, 3]);
  assert.deepEqual(waitingCustomerOrders(list, new Set([1])).map((o) => o.id), [3]);
});
