/** Decides when a customer should be told about their order. Pure logic, no React, so it can be unit tested. */

export interface TrackedOrder { id: number; number: string; status: string; order_type: string }
export type AlertKind = 'ready' | 'on_the_way';

export const alertKindFor = (status: string): AlertKind | null =>
  status === 'ready' ? 'ready' : status === 'out_for_delivery' ? 'on_the_way' : null;

/** Same wording as the push the database sends, so a customer never sees two different messages. */
export function alertText(o: TrackedOrder): { title: string; body: string } {
  if (o.status === 'out_for_delivery') return { title: 'Your order is on its way 🛵', body: `Order ${o.number} is out for delivery.` };
  return {
    title: 'Your order is ready 🎉',
    body: o.order_type === 'delivery' ? `Order ${o.number} is ready and will be on its way shortly.` : `Order ${o.number} is ready. Please come and collect it.`,
  };
}

/**
 * Orders that just MOVED into ready / out-for-delivery since the last look.
 * The first look (prev === null) only records what exists: it never fires, so opening the app does not replay old news.
 */
export function newlyAlertable(prev: Map<number, string> | null, now: TrackedOrder[]): TrackedOrder[] {
  if (!prev) return [];
  return now.filter((o) => alertKindFor(o.status) && prev.get(o.id) !== o.status);
}

export const snapshot = (orders: TrackedOrder[]): Map<number, string> => new Map(orders.map((o) => [o.id, o.status]));

export const dismissKey = (o: TrackedOrder) => `${o.id}:${o.status}`;

/** Orders to show a banner for: ready or on the way, and not already dismissed. */
export const bannerOrders = (orders: TrackedOrder[], dismissed: Set<string>): TrackedOrder[] =>
  orders.filter((o) => alertKindFor(o.status) && !dismissed.has(dismissKey(o)));


/* ---------------- staff: a customer placed a new order ---------------- */
export interface StaffOrder {
  id: number; number: string; status: string; order_type: string;
  customer_id?: string | null; customer_name: string; total: number; location_id: number;
}

export const isCustomerOrder = (o: StaffOrder): boolean => !!o.customer_id;

/** Same wording as the push the database sends, so staff never see two different messages. */
export function newOrderText(o: StaffOrder): { title: string; body: string } {
  const kind = o.order_type === 'delivery' ? 'Delivery' : o.order_type === 'dine_in' ? 'Dine-in' : 'Pickup';
  const who = o.customer_name?.trim() ? o.customer_name.trim() : 'A customer';
  return { title: `New order ${o.number}`, body: `${who} · ${kind} · UGX ${Math.round(o.total).toLocaleString('en-US')}` };
}

/** Owners see every branch; everyone else only the branch they are working at. */
export const forThisPerson = (orders: StaffOrder[], role: string, locationId: number | null | undefined): StaffOrder[] =>
  orders.filter((o) => role === 'owner' || o.location_id === locationId);

/** Customer orders that ARRIVED since the last look. The first look (prev === null) only records, so opening the app never replays old orders. */
export function newCustomerOrders(prev: Set<number> | null, now: StaffOrder[]): StaffOrder[] {
  if (!prev) return [];
  return now.filter((o) => isCustomerOrder(o) && o.status === 'pending' && !prev.has(o.id));
}
export const orderIds = (orders: StaffOrder[]): Set<number> => new Set(orders.map((o) => o.id));

/** Customer orders still waiting for someone to start them (and not dismissed): these keep a banner on screen as a reminder. */
export const waitingCustomerOrders = (orders: StaffOrder[], dismissed: Set<number>): StaffOrder[] =>
  orders.filter((o) => isCustomerOrder(o) && o.status === 'pending' && !dismissed.has(o.id));
