import * as Linking from 'expo-linking';
import { cacheGet, cacheSet } from './cache';
import { soldAt } from './branch';
import { supabase } from './supabase';
import type {
  AppError, AuditEntry, ComprehensiveMealReport, FinanceAccessRow, ImportBatch, MealDepartment, MealMemberFull, MealProgramme, MealServingPeriod, MealStream, MemberReportData, MemberSearchResult, ServeV2Result, FinanceGrant, FinanceMe, CardCount, CashReport, Discount, InventoryItem, Location, LocationSales, MealCard, MealClass, HolderType, MealKind, MealLog, MealRates, MealReport, MenuItem, Order, OrderStatus,
  OrderType, PaymentInput, Purchase, RecentServe, ServeResult, ServeRow, Settings, Staff, Summary, Supplier, User,
} from './types';

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };

/** The Network context registers here so any failed request can flag "offline" straight away. */
let onNetworkError: (() => void) | null = null;
export const setNetworkErrorHandler = (fn: (() => void) | null) => { onNetworkError = fn; };

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Unwraps a Supabase response, turning errors into friendly ApiErrors. */
export async function ok<T>(req: PromiseLike<{ data: unknown; error: { message?: string; code?: string; status?: number } | null }>): Promise<T> {
  const { data, error } = await req;
  if (error) {
    const msg = String(error.message || 'Request failed');
    if (error.code === 'PGRST301' || /jwt (expired|invalid)/i.test(msg)) onUnauthorized?.();
    if (/network request failed|failed to fetch|fetch failed/i.test(msg)) {
      onNetworkError?.();
      throw new ApiError(0, "Can't reach the cloud database. Check the internet connection.");
    }
    throw new ApiError(Number(error.status) || 400, msg);
  }
  return data as T;
}

/* ------------------------------ session ------------------------------ */
export async function loadSession(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return !!data.session;
}
/** Kept for the Auth context: signing in is handled by supabase-js, so only sign-out needs work here. */
export async function saveToken(t: string | null) { if (!t) await supabase.auth.signOut(); }

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new ApiError(401, 'Please sign in again');
  return data.session.user.id;
}
async function fetchMe(): Promise<{ user: User }> {
  const id = await currentUserId();
  const row = await ok<User | null>(supabase.from('profiles').select('id,name,email,role,active,location_id').eq('id', id).maybeSingle());
  if (!row || !row.active) throw new ApiError(403, 'This account is not active. Ask the owner to enable it.');
  return { user: row };
}
async function login(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    throw new ApiError(401, error?.message === 'Invalid login credentials' ? 'Wrong email or password' : error?.message || 'Could not sign in');
  }
  try { return { token: data.session.access_token, user: (await fetchMe()).user }; }
  catch (e) { await supabase.auth.signOut(); throw e; }
}
async function signUp(email: string, password: string, name: string) {
  const { data, error } = await supabase.auth.signUp({
    email, password, options: { data: { name } },
  });
  if (error || !data.user) throw new ApiError(400, error?.message ?? 'Could not create account');
  if (!data.session) {
    throw new ApiError(400, 'Check your email to confirm your account, then sign in.');
  }
  try { return { token: data.session.access_token, user: (await fetchMe()).user }; }
  catch (e) { await supabase.auth.signOut(); throw e; }
}
async function changePassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw new ApiError(400, error.message);
  return { ok: true };
}

/* ------------------------------ settings & staff ------------------------------ */
async function getSettings(): Promise<Settings> {
  const rows = await ok<{ key: string; value: string }[]>(supabase.from('settings').select('key,value'));
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as unknown as Settings;
}
async function saveSettings(s: Partial<Settings>): Promise<Settings> {
  const rows = Object.entries(s).map(([key, value]) => ({ key, value }));
  await ok(supabase.from('settings').upsert(rows));
  return getSettings();
}
const staff = (locationId?: number | null) => {
  let qb = supabase.from('profiles').select('id,name,role,location_id').eq('active', true).in('role', ['waiter', 'cashier', 'manager', 'owner']);
  if (locationId) qb = qb.eq('location_id', locationId);
  return ok<Staff[]>(qb.order('name'));
};
const users = (limit = 500) => ok<User[]>(supabase.from('profiles').select('id,name,email,role,active,location_id').order('created_at').limit(limit));
async function addUser(u: { name: string; email: string; password: string; role: string }): Promise<User> {
  const { data, error } = await supabase.functions.invoke('create-staff', { body: u });
  if (error) {
    let msg = error.message;
    try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* keep default */ }
    throw new ApiError(400, msg);
  }
  return data as User;
}
const patchUser = (id: string, u: Partial<{ role: string; active: boolean; location_id: number }>) =>
  ok<User>(supabase.from('profiles').update(u).eq('id', id).select('id,name,email,role,active,location_id').single());

/* ------------------------------ menu ------------------------------ */
/** Which items are NOT sold at which branch (an item is sold everywhere unless it appears here). */
export interface BranchHidden { menu_item_id: number; location_id: number }
const menuHidden = () => ok<BranchHidden[]>(supabase.from('menu_branch_hidden').select('menu_item_id,location_id'));
async function setBranchSold(itemId: number, locationId: number, sold: boolean): Promise<void> {
  if (sold) await ok(supabase.from('menu_branch_hidden').delete().eq('menu_item_id', itemId).eq('location_id', locationId));
  else await ok(supabase.from('menu_branch_hidden').insert({ menu_item_id: itemId, location_id: locationId }));
}

/**
 * The menu. Pass `locationId` to get only what that branch sells (tills and customers); leave it out to get every item (the menu manager).
 * Kept on the phone, so the till still has it when the internet drops.
 */
async function menu(opts: { locationId?: number | null } = {}): Promise<MenuItem[]> {
  let all: MenuItem[]; let hidden: BranchHidden[];
  try {
    all = await ok<MenuItem[]>(supabase.rpc('get_menu'));
    hidden = await menuHidden().catch((e) => { if (e instanceof ApiError && e.status === 0) throw e; return [] as BranchHidden[]; });
    void cacheSet('menu', { all, hidden });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 0)) throw e;
    const saved = await cacheGet<{ all: MenuItem[]; hidden: BranchHidden[] } | MenuItem[]>('menu');
    if (!saved) throw e;
    all = Array.isArray(saved) ? saved : saved.all; hidden = Array.isArray(saved) ? [] : saved.hidden;
  }
  return soldAt(all, hidden, opts.locationId);
}
async function saveMenuItem(id: number | null, m: Partial<MenuItem>): Promise<MenuItem> {
  return id
    ? ok<MenuItem>(supabase.from('menu_items').update(m).eq('id', id).select().single())
    : ok<MenuItem>(supabase.from('menu_items').insert(m).select().single());
}
const deleteMenuItem = (id: number) => ok<{ ok: boolean; archived?: boolean }>(supabase.rpc('delete_menu_item', { p_id: id }));

/* ------------------------------ orders ------------------------------ */
const ORDER_SELECT = '*, order_items(*), payments(*, creator:profiles!payments_created_by_fkey(name)), ' +
  'refunds(*, creator:profiles!refunds_created_by_fkey(name)), creator:profiles!orders_created_by_fkey(name), ' +
  'waiter:profiles!orders_waiter_id_fkey(name)';
const ACTIVE: OrderStatus[] = ['pending', 'preparing', 'ready', 'out_for_delivery'];

const secs = (a: string | null, b: string | null) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000)) : null);
const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;

interface RawPaymentRow { id: number; amount: number; method: Order['payments'][number]['method']; reference: string; created_at: string; creator?: { name: string } | null }
interface RawRefundRow { id: number; amount: number; method: Order['refunds'][number]['method']; reason: string; created_at: string; creator?: { name: string } | null }
interface RawOrderRow extends Omit<Order, 'items' | 'payments' | 'refunds' | 'paid' | 'refunded' | 'balance' | 'payment_status' | 'created_by_name' | 'waiter_name' | 'wait_seconds' | 'prep_seconds'> {
  started_at: string | null;
  order_items?: Order['items'];
  payments?: RawPaymentRow[];
  refunds?: RawRefundRow[];
  creator?: { name: string } | null;
  waiter?: { name: string } | null;
}

function hydrate(raw: unknown): Order {
  const r = raw as RawOrderRow;
  const { order_items, payments: rawPay, refunds: rawRef, creator, waiter, ...o } = r;
  const items = [...(order_items ?? [])].sort(byId);
  const payments = [...(rawPay ?? [])].sort(byId).map((p) => ({ ...p, created_by_name: p.creator?.name ?? '' }));
  const refunds = [...(rawRef ?? [])].sort(byId).map((x) => ({ ...x, created_by_name: x.creator?.name ?? '' }));
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const refunded = refunds.reduce((s, x) => s + x.amount, 0);
  let payment_status: Order['payment_status'] = 'unpaid';
  if (paid > 0 && paid < o.total) payment_status = 'partial';
  else if (paid >= o.total && o.total > 0) payment_status = refunded === 0 ? 'paid' : refunded >= paid ? 'refunded' : 'partially_refunded';
  return {
    ...o, items, payments, refunds, paid, refunded, balance: Math.max(0, o.total - paid), payment_status,
    created_by_name: creator?.name ?? '', waiter_name: waiter?.name ?? null,
    wait_seconds: secs(o.created_at, o.started_at), prep_seconds: secs(o.started_at, o.ready_at),
  };
}

// "from"/"to" are local calendar days in the cafe's time zone (East Africa Time, UTC+3, no daylight saving).
const dayStart = (ymd: string) => new Date(`${ymd}T00:00:00+03:00`).toISOString();
const nextDay = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

async function listOrders(q: Record<string, string | number | undefined> = {}): Promise<Order[]> {
  let qb = supabase.from('orders').select(ORDER_SELECT);
  if (String(q.active) === '1') qb = qb.in('status', ACTIVE);
  if (q.status) qb = qb.in('status', String(q.status).split(','));
  if (q.type) qb = qb.eq('order_type', String(q.type));
  if (q.location) qb = qb.eq('location_id', Number(q.location));
  if (q.from) qb = qb.gte('created_at', dayStart(String(q.from)));
  if (q.to) qb = qb.lt('created_at', dayStart(nextDay(String(q.to))));
  if (q.q) {
    const t = String(q.q).replace(/[%,()*]/g, ' ').trim().slice(0, 40);
    if (t) qb = qb.or(`number.ilike.%${t}%,customer_name.ilike.%${t}%,customer_phone.ilike.%${t}%,table_number.ilike.%${t}%`);
  }
  qb = qb.order('created_at', { ascending: q.sort === 'asc' }).limit(Math.min(Number(q.limit) || 100, 1000));
  return (await ok<unknown[]>(qb)).map(hydrate);
}
const getOrder = async (id: number) => hydrate(await ok(supabase.from('orders').select(ORDER_SELECT).eq('id', id).single()));

export interface NewOrder {
  order_type: OrderType; table_number?: string; customer_name?: string; customer_phone?: string;
  delivery_address?: string; delivery_fee?: number; note?: string; waiter_id?: string;
  items: { menu_item_id: number; quantity: number; note?: string }[];
  discount?: Discount | null; payments?: PaymentInput[];
}
/** Sends an order. With a reference, sending it again returns the same order instead of making a second one. */
const sendOrder = (o: NewOrder, ref: string) => ok<number>(supabase.rpc('create_order_idem', { p: o, p_client_ref: ref }));
async function createOrder(o: NewOrder, ref?: string) {
  const id = ref ? await sendOrder(o, ref) : await ok<number>(supabase.rpc('create_order', { p: o }));
  return getOrder(id);
}
async function pay(id: number, payments: PaymentInput[]) {
  await ok(supabase.rpc('add_payments', { p_order: id, p_payments: payments }));
  return getOrder(id);
}
async function discount(id: number, d: Discount) {
  await ok(supabase.rpc('apply_discount', { p_order: id, p_type: d.value ? d.type : '', p_value: d.value, p_reason: d.reason }));
  return getOrder(id);
}
async function refund(id: number, r: {
  full?: boolean; amount?: number; method?: string; reason: string; restock?: boolean;
  items?: { order_item_id: number; quantity: number; restock?: boolean }[];
}) {
  await ok(supabase.rpc('refund_order', { p_order: id, p: r }));
  return getOrder(id);
}
async function setStatus(id: number, status: string) {
  await ok(supabase.rpc('set_order_status', { p_order: id, p_status: status }));
  return getOrder(id);
}
async function alerts(): Promise<Order[]> {
  const uid = await currentUserId();
  const rows = await ok<unknown[]>(supabase.from('orders').select(ORDER_SELECT)
    .eq('status', 'ready').eq('ready_ack', 0).eq('waiter_id', uid).order('ready_at'));
  return rows.map(hydrate);
}
const ack = async (id: number) => { await ok(supabase.rpc('ack_order', { p_order: id })); return { ok: true }; };

/* ------------------------------ reports ------------------------------ */
const summary = (from: string, to: string, location: number | null = null) => ok<Summary>(supabase.rpc('report_summary', { p_from: from, p_to: to, p_location: location }));

/* ------------------------------ suppliers, inventory, purchases ------------------------------ */
async function suppliers(): Promise<Supplier[]> {
  const rows = await ok<(Supplier & { purchases: { total: number; paid: number }[] })[]>(
    supabase.from('suppliers').select('*, purchases(total,paid)').order('name'));
  return rows.map(({ purchases, ...s }) => ({ ...s, owed: (purchases ?? []).reduce((a, p) => a + (p.total - p.paid), 0) }));
}
const saveSupplier = (id: number | null, s: Partial<Supplier>) => {
  const body = { name: s.name, phone: s.phone, notes: s.notes };
  return id
    ? ok<Supplier>(supabase.from('suppliers').update(body).eq('id', id).select().single())
    : ok<Supplier>(supabase.from('suppliers').insert(body).select().single());
};

type InvRow = Omit<InventoryItem, 'low' | 'supplier_name'> & { supplier: { name: string } | null };
const toInv = ({ supplier, ...i }: InvRow): InventoryItem => ({ ...i, supplier_name: supplier?.name ?? null, low: i.current <= i.min_quantity });
async function inventory(): Promise<InventoryItem[]> {
  const rows = await ok<InvRow[]>(supabase.from('inventory').select('*, supplier:suppliers(name)').order('name'));
  return rows.map(toInv).sort((a, b) => Number(b.low) - Number(a.low));
}
async function saveInventory(id: number | null, i: Partial<InventoryItem>): Promise<InventoryItem> {
  const body = {
    name: i.name, unit: i.unit, min_quantity: i.min_quantity, cost_per_unit: i.cost_per_unit, supplier_id: i.supplier_id,
    ...(id ? {} : { current: i.current ?? 0 }), updated_at: new Date().toISOString(),
  };
  const sel = '*, supplier:suppliers(name)';
  const row = id
    ? await ok<InvRow>(supabase.from('inventory').update(body).eq('id', id).select(sel).single())
    : await ok<InvRow>(supabase.from('inventory').insert(body).select(sel).single());
  return toInv(row);
}
async function countInventory(id: number, current: number): Promise<InventoryItem> {
  return toInv(await ok<InvRow>(supabase.from('inventory').update({ current, updated_at: new Date().toISOString() })
    .eq('id', id).select('*, supplier:suppliers(name)').single()));
}

type PurRow = Omit<Purchase, 'items' | 'owed' | 'supplier_name'> & { supplier: { name: string } | null; purchase_items: Purchase['items'] };
const toPurchase = ({ supplier, purchase_items, ...p }: PurRow): Purchase => ({
  ...p, supplier_name: supplier?.name ?? null, items: purchase_items ?? [], owed: p.total - p.paid,
});
const PUR_SELECT = '*, supplier:suppliers(name), purchase_items(*)';
async function purchases(unpaid = false): Promise<Purchase[]> {
  const rows = await ok<PurRow[]>(supabase.from('purchases').select(PUR_SELECT).order('created_at', { ascending: false }).limit(100));
  const list = rows.map(toPurchase);
  return unpaid ? list.filter((p) => p.owed > 0) : list;
}
async function addPurchase(p: {
  supplier_id: number | null; paid: number; note?: string;
  items: { inventory_id: number; quantity: number; unit_cost: number }[];
}): Promise<Purchase> {
  const id = await ok<number>(supabase.rpc('create_purchase', { p }));
  return toPurchase(await ok<PurRow>(supabase.from('purchases').select(PUR_SELECT).eq('id', id).single()));
}
async function payPurchase(id: number, amount: number): Promise<Purchase> {
  await ok(supabase.rpc('pay_purchase', { p_id: id, p_amount: amount }));
  return toPurchase(await ok<PurRow>(supabase.from('purchases').select(PUR_SELECT).eq('id', id).single()));
}


/* ------------------------------ password reset ------------------------------ */
async function requestPasswordReset(email: string) {
  const redirectTo = Linking.createURL('reset-password');
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) throw new ApiError(400, error.message);
}
/** Turns the link from the reset email into a signed-in recovery session so the new password can be saved. */
async function startPasswordRecovery(url: string): Promise<void> {
  const params = new URLSearchParams();
  const hash = url.indexOf('#');
  const query = url.indexOf('?');
  if (query >= 0) new URLSearchParams(url.slice(query + 1, hash > query ? hash : undefined)).forEach((v, k) => params.set(k, v));
  if (hash >= 0) new URLSearchParams(url.slice(hash + 1)).forEach((v, k) => params.set(k, v));

  const err = params.get('error_description') || params.get('error');
  if (err) throw new ApiError(400, err.replace(/\+/g, ' '));
  const access = params.get('access_token'), refresh = params.get('refresh_token'), code = params.get('code');
  if (access && refresh) {
    const { error } = await supabase.auth.setSession({ access_token: access, refresh_token: refresh });
    if (error) throw new ApiError(400, error.message);
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw new ApiError(400, error.message);
  } else {
    throw new ApiError(400, 'This reset link is missing or has expired. Request a new one.');
  }
}

/* ------------------------------ cash drawer ------------------------------ */
const cashCurrent = () => ok<CashReport | null>(supabase.rpc('cash_current'));
const cashOpen = (openingFloat: number) => ok<CashReport>(supabase.rpc('cash_open', { p_float: openingFloat }));
const cashMove = (kind: 'pay_in' | 'pay_out', amount: number, reason: string) =>
  ok<CashReport>(supabase.rpc('cash_move', { p_kind: kind, p_amount: amount, p_reason: reason }));
const cashClose = (counted: number, note: string) => ok<CashReport>(supabase.rpc('cash_close', { p_counted: counted, p_note: note }));
const cashHistory = (limit = 30, location: number | null = null) => ok<CashReport[]>(supabase.rpc('cash_history', { p_limit: limit, p_location: location }));

/* ------------------------------ activity (audit) log ------------------------------ */
export interface AuditQuery { prefixes?: string[]; q?: string; from?: string; to?: string; limit?: number; offset?: number }
async function auditLog(f: AuditQuery = {}): Promise<AuditEntry[]> {
  let qb = supabase.from('audit_log').select('id,at,user_id,user_name,action,entity,entity_id,summary,detail');
  if (f.prefixes?.length) qb = qb.or(f.prefixes.map((p) => `action.like.${p}*`).join(','));
  if (f.q) {
    const t = f.q.replace(/[%,()*]/g, ' ').trim().slice(0, 40);
    if (t) qb = qb.or(`summary.ilike.*${t}*,user_name.ilike.*${t}*`);
  }
  if (f.from) qb = qb.gte('at', dayStart(f.from));
  if (f.to) qb = qb.lt('at', dayStart(nextDay(f.to)));
  const limit = Math.min(f.limit ?? 200, 1000), offset = f.offset ?? 0;
  return ok<AuditEntry[]>(qb.order('at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + limit - 1));
}

/* ------------------------------ school meals ------------------------------ */

/* ------------------------------ locations ------------------------------ */
const locations = () => ok<Location[]>(supabase.from('locations').select('id,code,name,sort,active').eq('active', true).order('sort').order('id'));
const setMyLocation = (id: number) => ok(supabase.rpc('set_my_location', { p_location: id }));
const locationSales = (from: string, to: string) => ok<LocationSales[]>(supabase.rpc('location_sales', { p_from: from, p_to: to }));

/* ------------------------------ meal cards ------------------------------ */
export interface CardQuery { location?: number | null; type?: HolderType | 'all'; className?: string; q?: string; includeInactive?: boolean; limit?: number }
const CARD_COLS = 'id,card_no,location_id,holder_type,full_name,class_name,has_breakfast,has_lunch,active,created_at';
function mealCards(f: CardQuery = {}) {
  let qb = supabase.from('meal_members').select(CARD_COLS);
  if (f.location) qb = qb.eq('location_id', f.location);
  if (f.type && f.type !== 'all') qb = qb.eq('holder_type', f.type);
  if (f.className) qb = qb.eq('class_name', f.className);
  if (!f.includeInactive) qb = qb.eq('active', true);
  const t = (f.q ?? '').replace(/[%,()*]/g, ' ').trim().slice(0, 40);
  if (t) qb = qb.or(`full_name.ilike.*${t}*,card_no.ilike.*${t}*`);
  return ok<MealCard[]>(qb.order('holder_type').order('class_name').order('full_name').limit(Math.min(f.limit ?? 200, 500)));
}
const mealCardCreate = (c: { location: number | null; type: HolderType; name: string; class: string; breakfast: boolean; lunch: boolean }) =>
  ok<MealCard>(supabase.rpc('meal_card_create', { p_location: c.location, p_type: c.type, p_name: c.name, p_class: c.class, p_breakfast: c.breakfast, p_lunch: c.lunch }));
const mealCardsBulk = (b: { location: number | null; type: HolderType; rows: { name: string; class: string }[]; breakfast: boolean; lunch: boolean }) =>
  ok<{ created: MealCard[]; skipped: number }>(supabase.rpc('meal_cards_bulk', { p_location: b.location, p_type: b.type, p_rows: b.rows, p_breakfast: b.breakfast, p_lunch: b.lunch }));
const mealCardUpdate = (id: number, patch: Partial<Pick<MealCard, 'full_name' | 'class_name' | 'has_breakfast' | 'has_lunch' | 'active' | 'location_id'>>) =>
  ok<MealCard>(supabase.from('meal_members').update(patch).eq('id', id).select(CARD_COLS).single());
const mealCardReissue = (id: number) => ok<MealCard>(supabase.rpc('meal_card_reissue', { p_id: id }));
const mealServe = (card: string, meal: MealKind) => ok<ServeResult>(supabase.rpc('meal_serve', { p_card: card, p_meal: meal }));
const mealUnserve = (id: number) => ok(supabase.rpc('meal_unserve', { p_id: id }));
const mealCardCounts = (date: string, location?: number | null) => ok<CardCount[]>(supabase.rpc('meal_card_counts', { p_date: date, p_location: location ?? null }));
const mealServesList = (from: string, to: string, location: number | null) => ok<ServeRow[]>(supabase.rpc('meal_serves_list', { p_from: from, p_to: to, p_location: location }));
async function recentServes(date: string, location: number | null, limit = 12): Promise<RecentServe[]> {
  let qb = supabase.from('meal_serves').select('id,meal,served_at,member:meal_members(card_no,full_name,holder_type,class_name)').eq('serve_date', date);
  if (location) qb = qb.eq('location_id', location);
  const rows = await ok<unknown[]>(qb.order('served_at', { ascending: false }).limit(limit));
  return rows as RecentServe[];
}

const RATE_KEYS = ['cost_breakfast', 'cost_lunch', 'price_breakfast', 'price_lunch'] as const;
async function mealRates(): Promise<MealRates> {
  const rows = await ok<{ key: string; value: string }[]>(supabase.from('meal_rates').select('key,value'));
  const out: MealRates = { cost_breakfast: 0, cost_lunch: 0, price_breakfast: 0, price_lunch: 0 };
  for (const r of rows) if ((RATE_KEYS as readonly string[]).includes(r.key)) out[r.key as keyof MealRates] = Math.max(0, Math.floor(Number(r.value) || 0));
  return out;
}
const saveMealRates = (r: MealRates) =>
  ok(supabase.from('meal_rates').upsert(RATE_KEYS.map((k) => ({ key: k, value: String(Math.max(0, Math.floor(r[k] || 0))) })), { onConflict: 'key' }));

/* ------------------------------ push notification tokens ------------------------------ */
const registerPushToken = (token: string, platform: string) => ok(supabase.rpc('register_push_token', { p_token: token, p_platform: platform }));
const unregisterPushToken = (token: string) => ok(supabase.rpc('unregister_push_token', { p_token: token }));

/* ------------------------------ app error reports (owner) ------------------------------ */
const appErrors = (limit = 30) => ok<AppError[]>(supabase.from('app_errors').select('id,at,user_id,message,stack,screen,platform,app_version').order('id', { ascending: false }).limit(limit));

const mealClasses = () => ok<MealClass[]>(supabase.from('meal_classes').select('id,name,sort,active').order('sort').order('name'));
async function saveMealClass(id: number | null, c: { name?: string; active?: boolean; sort?: number }): Promise<void> {
  if (id == null) await ok(supabase.from('meal_classes').insert({ name: (c.name ?? '').trim(), sort: c.sort ?? 0 }));
  else await ok(supabase.from('meal_classes').update(c).eq('id', id));
}
const mealDay = (date: string, location?: number | null) => {
  let qb = supabase.from('meal_logs').select('serve_date,meal,class_name,quantity').eq('serve_date', date);
  if (location) qb = qb.eq('location_id', location);
  return ok<MealLog[]>(qb);
};
const mealSaveDay = (date: string, entries: { meal: MealKind; class: string; qty: number }[], location?: number | null) =>
  ok<{ breakfast: number; lunch: number }>(supabase.rpc('meal_save_day', { p_date: date, p_entries: entries, p_location: location ?? null }));
const mealReport = (from: string, to: string, meal: MealKind | null, location: number | null = null) =>
  ok<MealReport>(supabase.rpc('meal_report', { p_from: from, p_to: to, p_meal: meal, p_location: location }));

/* ------------------------------ finance access (the database re-checks every one of these) ------------------------------ */
const financeMe = () => ok<FinanceMe>(supabase.rpc('finance_me'));
const financeListAccess = () => ok<FinanceAccessRow[]>(supabase.rpc('finance_list_access'));
const financeGrantRole = (userId: string, role: FinanceGrant) => ok<void>(supabase.rpc('finance_grant_role', { p_user: userId, p_role: role }));
const financeRevokeRole = (userId: string, role: FinanceGrant) => ok<void>(supabase.rpc('finance_revoke_role', { p_user: userId, p_role: role }));
const financeSetBranchAccess = (userId: string, locations: number[]) => ok<void>(supabase.rpc('finance_set_branch_access', { p_user: userId, p_locations: locations }));


/* ------------------------------ extended school meals management ------------------------------ */
const mealMembersSearch = (params: {
  query?: string; location?: number | null; holderType?: HolderType | null;
  className?: string | null; stream?: string | null; department?: string | null;
  status?: string | null; limit?: number; offset?: number;
}) => ok<MemberSearchResult>(supabase.rpc('meal_members_search', {
  p_query: params.query ?? '',
  p_location: params.location ?? null,
  p_holder_type: params.holderType ?? null,
  p_class: params.className ?? null,
  p_stream: params.stream ?? null,
  p_department: params.department ?? null,
  p_status: params.status ?? null,
  p_limit: params.limit ?? 40,
  p_offset: params.offset ?? 0,
}));

const mealMemberUpsert = (p: {
  id?: number | null; location?: number | null; holder_type: HolderType;
  member_no?: string; first_name?: string; middle_name?: string; last_name?: string; full_name?: string;
  gender?: string; class_name?: string; stream?: string; department?: string; designation?: string;
  academic_year?: string; contact?: string; programme_id?: number | null;
  has_breakfast?: boolean; has_lunch?: boolean; status?: string;
}) => ok<MealMemberFull>(supabase.rpc('meal_member_upsert', {
  p_id: p.id ?? null, p_location: p.location ?? null, p_holder_type: p.holder_type,
  p_member_no: p.member_no ?? '', p_first_name: p.first_name ?? '', p_middle_name: p.middle_name ?? '',
  p_last_name: p.last_name ?? '', p_full_name: p.full_name ?? '', p_gender: p.gender ?? '',
  p_class_name: p.class_name ?? '', p_stream: p.stream ?? '', p_department: p.department ?? '',
  p_designation: p.designation ?? '', p_academic_year: p.academic_year ?? '', p_contact: p.contact ?? '',
  p_programme_id: p.programme_id ?? null, p_has_breakfast: p.has_breakfast ?? true,
  p_has_lunch: p.has_lunch ?? true, p_status: p.status ?? 'active',
}));

const mealDepartments = () => ok<MealDepartment[]>(supabase.from('meal_departments').select('*').order('sort').order('name'));
const saveMealDepartment = (name: string) => ok<MealDepartment>(supabase.from('meal_departments').insert({ name }).select().single());
const mealStreams = () => ok<MealStream[]>(supabase.from('meal_streams').select('*').order('name'));
const saveMealStream = (classId: number, name: string) => ok<MealStream>(supabase.from('meal_streams').insert({ class_id: classId, name }).select().single());
const mealProgrammes = () => ok<MealProgramme[]>(supabase.from('meal_programmes').select('*').eq('active', true).order('id'));
const mealServingPeriods = () => ok<MealServingPeriod[]>(supabase.from('meal_serving_periods').select('*').eq('active', true).order('id'));

const mealBulkCheckDuplicates = (location: number | null, holderType: HolderType, rows: unknown[]) =>
  ok<{ row_index: number; existing_id: number; existing_card_no: string; existing_member_no: string; existing_name: string; existing_class: string }[]>(
    supabase.rpc('meal_bulk_check_duplicates', { p_location: location, p_holder_type: holderType, p_rows: rows })
  );

const mealBulkImport = (params: {
  location: number | null; holderType: HolderType; fileName: string; fileType: 'xlsx' | 'csv' | 'paste';
  columnMapping: Record<string, unknown>; rows: unknown[];
}) => ok<{ batch_id: number; total: number; created: number; updated: number; skipped: number; errors: number }>(
  supabase.rpc('meal_bulk_import', {
    p_location: params.location, p_holder_type: params.holderType, p_file_name: params.fileName,
    p_file_type: params.fileType, p_column_mapping: params.columnMapping, p_rows: params.rows,
  })
);

const mealImportBatches = (limit = 30) => ok<ImportBatch[]>(supabase.from('meal_import_batches').select('*').order('created_at', { ascending: false }).limit(limit));

const mealServeV2 = (params: { memberId?: number | null; cardNo?: string | null; meal: string; period?: string; repeatAuthorised?: boolean }) =>
  ok<ServeV2Result>(supabase.rpc('meal_serve_v2', {
    p_member_id: params.memberId ?? null, p_card_no: params.cardNo ?? null,
    p_meal: params.meal, p_period: params.period ?? 'standard', p_repeat_authorised: params.repeatAuthorised ?? false,
  }));

const mealReverseServe = (serveId: number, reason: string) =>
  ok<{ status: string; id: number; tx_ref: string }>(supabase.rpc('meal_reverse_serve', { p_serve_id: serveId, p_reason: reason }));

const mealComprehensiveReport = (params: {
  from: string; to: string; location?: number | null; holderType?: string | null;
  className?: string | null; stream?: string | null; department?: string | null;
  meal?: string | null; period?: string | null; status?: string | null;
}) => ok<ComprehensiveMealReport>(supabase.rpc('meal_comprehensive_report', {
  p_from: params.from, p_to: params.to, p_location: params.location ?? null,
  p_holder_type: params.holderType ?? null, p_class: params.className ?? null,
  p_stream: params.stream ?? null, p_department: params.department ?? null,
  p_meal: params.meal ?? null, p_period: params.period ?? null, p_status: params.status ?? null,
}));

const mealMemberReport = (memberId: number, from?: string | null, to?: string | null) =>
  ok<MemberReportData>(supabase.rpc('meal_member_report', { p_member_id: memberId, p_from: from ?? null, p_to: to ?? null }));

export const api = {
  login, signUp, me: fetchMe, changePassword, requestPasswordReset, startPasswordRecovery,
  settings: getSettings, saveSettings, staff, users, addUser, patchUser,
  menu, saveMenuItem, deleteMenuItem,
  orders: listOrders, order: getOrder, createOrder, sendOrder, pay, discount, refund, setStatus, alerts, ack,
  summary,
  suppliers, saveSupplier, inventory, saveInventory, countInventory, purchases, addPurchase, payPurchase,
  cashCurrent, cashOpen, cashMove, cashClose, cashHistory,
  auditLog,
  mealClasses, saveMealClass, mealDay, mealSaveDay, mealReport, mealRates, saveMealRates,
  appErrors, registerPushToken, unregisterPushToken, menuHidden, setBranchSold,
  locations, setMyLocation, locationSales,
  financeMe, financeListAccess, financeGrantRole, financeRevokeRole, financeSetBranchAccess,
  mealCards, mealCardCreate, mealCardsBulk, mealCardUpdate, mealCardReissue, mealServe, mealUnserve, mealCardCounts, mealServesList, recentServes,
  mealMembersSearch, mealMemberUpsert, mealDepartments, saveMealDepartment, mealStreams, saveMealStream, mealProgrammes, mealServingPeriods,
  mealBulkCheckDuplicates, mealBulkImport, mealImportBatches, mealServeV2, mealReverseServe, mealComprehensiveReport, mealMemberReport,
};

export interface DashboardSummaryV4 {
  from: string;
  to: string;
  location_id: number | null;
  sales_total: number;
  orders_count: number;
  today_sales: number;
  low_stock_count: number;
  meals_served_today: number;
  active_meal_members: number;
}

export const adjustStockSafe = (
  menuItemId: number,
  delta: number,
  reason = 'Manual adjustment',
  batchRef = '',
  expiryDate?: string | null,
) => ok<{ id: number; menu_item_id: number; before_qty: number; delta: number; after_qty: number }>(
  supabase.rpc('adjust_stock_safe', {
    p_menu_item_id: menuItemId,
    p_delta: delta,
    p_reason: reason,
    p_batch_ref: batchRef,
    p_expiry_date: expiryDate || null,
  }),
);

export const dashboardSummaryV4 = (locationId?: number | null, from?: string, to?: string) =>
  ok<DashboardSummaryV4>(supabase.rpc('dashboard_summary_v4', {
    p_location: locationId ?? null,
    p_from: from ?? null,
    p_to: to ?? null,
  }));

export const transferBranchStock = (
  fromLocationId: number,
  toLocationId: number,
  menuItemId: number,
  quantity: number,
  note = '',
) => ok<{ transfer_id: number; from_stock: number; to_stock: number; total_value: number }>(
  supabase.rpc('transfer_branch_stock', {
    p_from_loc: fromLocationId,
    p_to_loc: toLocationId,
    p_menu_item_id: menuItemId,
    p_quantity: quantity,
    p_note: note,
  }),
);

export interface LowStockItem { menu_item_id: number; name: string; category: string; location_id: number | null; stock: number }
export interface BranchEodRow {
  location_id: number; branch_name: string; orders_count: number; sales_total: number;
  cash_total: number; momo_total: number; refunds_total: number; meals_served: number;
}
export const lowStockItems = (locationId?: number | null, threshold = 5) =>
  ok<LowStockItem[]>(supabase.rpc('low_stock_items', { p_location: locationId ?? null, p_threshold: threshold }));
export const branchEodComparison = (dateYmd?: string) =>
  ok<BranchEodRow[]>(supabase.rpc('branch_eod_comparison', { p_date: dateYmd ?? null }));
