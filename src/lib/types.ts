export type Role = 'owner' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'client' | 'accountant';
/** Extra finance permissions the owner can grant (revocable). Owner and Accountant do not need them. */
export type FinanceGrant = 'finance_access' | 'requester' | 'operations_reviewer' | 'manager_approver' | 'procurement_officer' | 'payment_operator';
/** The server's own answer to "may this person use Finance?" (public.finance_me). */
export interface FinanceMe { allowed: boolean; limited?: boolean; role: Role | null; is_ceo: boolean; grants: FinanceGrant[]; branches: number[] }
export interface FinanceAccessRow { id: string; name: string; email: string; role: Role; home_location_id?: number | null; home_location_name?: string | null; grants: FinanceGrant[]; branches: number[] }
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'out_for_delivery' | 'completed' | 'cancelled';
export type PayMethod = 'cash' | 'mtn_momo' | 'airtel_money' | 'card' | 'bank' | 'other';
export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'partially_refunded' | 'refunded';

export interface User { id: string; name: string; email: string; role: Role; active: boolean; location_id: number | null }
export interface Location { id: number; code: string; name: string; sort: number; active: boolean }
export interface Staff { id: string; name: string; role: Role; location_id?: number | null }

export interface MenuItem {
  id: number; name: string; category: string; price: number; cost?: number; emoji: string;
  description: string; available: boolean; track_stock: boolean; stock: number;
}
export interface OrderItem {
  id: number; order_id: number; menu_item_id: number | null; name: string; quantity: number;
  unit_price: number; unit_cost: number; note: string; refunded_qty: number;
}
export interface Payment {
  id: number; method: PayMethod; amount: number; reference: string; created_at: string; created_by_name: string;
}
export interface Refund {
  id: number; amount: number; method: PayMethod; reason: string; created_at: string; created_by_name: string;
}
export interface Order {
  id: number; number: string; order_type: OrderType; table_number: string; customer_name: string;
  customer_phone: string; delivery_address: string; delivery_fee: number; status: OrderStatus; note: string;
  subtotal: number; discount_type: 'percent' | 'amount' | null; discount_value: number; discount_amount: number;
  discount_reason: string; total: number; created_by: string; created_by_name: string;
  waiter_id: string | null; waiter_name: string | null; ready_ack: number; location_id: number; customer_id?: string | null;
  created_at: string; started_at: string | null; ready_at: string | null; completed_at: string | null;
  items: OrderItem[]; payments: Payment[]; refunds: Refund[];
  paid: number; refunded: number; balance: number; payment_status: PaymentStatus;
  wait_seconds: number | null; prep_seconds: number | null;
}
export interface Discount { type: 'percent' | 'amount'; value: number; reason: string }
export interface PaymentInput { method: PayMethod; amount: number; reference?: string }

export interface Settings {
  cafe_name: string; cafe_tagline: string; cafe_address: string; cafe_phone: string; receipt_footer: string;
  school_name?: string;
  delivery_fee?: string;
}
export interface Summary {
  from: string; to: string; orders: number; gross_sales: number; discounts: number; delivery_fees: number;
  refunds: number; net_sales: number; cogs: number; gross_profit: number; margin_pct: number; avg_order: number;
  by_type: { type: OrderType; orders: number; total: number }[];
  by_method: { method: PayMethod; count: number; collected: number; refunded: number; net: number }[];
  daily: { date: string; orders: number; net: number }[];
  top_items: { name: string; qty: number; revenue: number; margin: number }[];
  avg_prep_seconds: number | null; avg_wait_seconds: number | null;
  purchases_total: number; purchases_count: number; supplier_owed: number; low_stock_count: number;
  open_tabs: { count: number; due: number };
}
export interface InventoryItem {
  id: number; name: string; unit: string; current: number; min_quantity: number; cost_per_unit: number;
  supplier_id: number | null; supplier_name: string | null; low: boolean;
}
export interface Supplier { id: number; name: string; phone: string; notes: string; owed: number }
export interface Purchase {
  id: number; supplier_id: number | null; supplier_name: string | null; total: number; paid: number; owed: number;
  note: string; created_at: string; items: { id: number; name: string; quantity: number; unit_cost: number }[];
}

/* ---------------- cash drawer ---------------- */
export interface CashMovement { id: number; kind: 'pay_in' | 'pay_out'; amount: number; reason: string; at: string; by: string }
export interface CashReport {
  location_id?: number; location?: string | null;
  id: number; status: 'open' | 'closed'; opened_at: string; closed_at: string | null;
  opened_by: string | null; closed_by: string | null;
  opening_float: number; cash_sales: number; cash_refunds: number; pay_ins: number; pay_outs: number;
  expected_cash: number; counted_cash: number | null; variance: number | null; note: string;
  by_method: { method: PayMethod; count: number; collected: number }[];
  refunds_by_method: { method: PayMethod; count: number; amount: number }[];
  orders: number; gross_sales: number; discounts: number; movements: CashMovement[];
}

/* ---------------- activity (audit) log ---------------- */
export interface AuditEntry {
  id: number; at: string; user_id: string | null; user_name: string; action: string; entity: string;
  entity_id: string; summary: string; detail: Record<string, unknown>;
}

/* ---------------- school meals ---------------- */
export type MealKind = 'breakfast' | 'lunch';
export interface MealClass { id: number; name: string; sort: number; active: boolean }
export interface MealLog { serve_date: string; meal: MealKind; class_name: string; quantity: number }
export interface MealReport {
  from: string; to: string; breakfast: number; lunch: number; plates: number; serving_days: number;
  daily: { date: string; breakfast: number; lunch: number }[];
  by_class: { class: string; breakfast: number; lunch: number; plates: number }[];
  by_holder?: { holder: 'manual' | 'student' | 'staff'; breakfast: number; lunch: number; plates: number }[];
  by_location?: { location_id: number; name: string; breakfast: number; lunch: number; plates: number }[];
}

/** Food cost and charge per plate. Stored in a manager-only table, so other staff never receive these. */
export interface MealRates { cost_breakfast: number; cost_lunch: number; price_breakfast: number; price_lunch: number }

export interface AppError { id: number; at: string; user_id: string | null; message: string; stack: string; screen: string; platform: string; app_version: string }

/* ---------------- meal cards ---------------- */
export type HolderType = 'student' | 'staff';
export interface MealCard {
  id: number; card_no: string; location_id: number; holder_type: HolderType; full_name: string; class_name: string;
  has_breakfast: boolean; has_lunch: boolean; active: boolean; created_at: string;
}
export interface ServeCardInfo { member_id: number; card_no: string; full_name: string; holder_type: HolderType; class_name: string }
export interface ServeResult { status: 'served' | 'duplicate'; id: number; served_at: string; meal: MealKind; card: ServeCardInfo }
export interface RecentServe { id: number; meal: MealKind; served_at: string; member: { card_no: string; full_name: string; holder_type: HolderType; class_name: string } | null }
export interface CardCount { meal: MealKind; class: string; holder: HolderType; n: number }
export interface ServeRow { date: string; served_at: string; meal: MealKind; location: string; card_no: string; name: string; type: HolderType; class: string; served_by: string }
export interface LocationSales { location_id: number; name: string; orders: number; gross: number; refunds: number; net: number }

/* ---------------- extended school meals management ---------------- */
export type MemberStatus = 'active' | 'inactive' | 'suspended' | 'archived';
export type Gender = 'male' | 'female' | 'other' | '';
export type MealTypeCode = 'breakfast' | 'lunch' | 'supper' | 'snack' | string;

export interface SchoolInfo {
  id: number; code: string; name: string; timezone: string; academic_year_start_month: number; active: boolean;
}
export interface MealStream { id: number; class_id: number; name: string; active: boolean }
export interface MealDepartment { id: number; name: string; sort: number; active: boolean }
export interface MealProgramme {
  id: number; code: string; name: string; includes_breakfast: boolean; includes_lunch: boolean; active: boolean;
}
export interface MealServingPeriod {
  id: number; code: string; name: string; meal_type_code: string; start_time: string; end_time: string; active: boolean;
}

export interface MealMemberFull extends MealCard {
  member_no: string;
  first_name: string;
  middle_name: string;
  last_name: string;
  normalised_name: string;
  gender: Gender;
  stream: string;
  department: string;
  designation: string;
  academic_year: string;
  contact: string;
  programme_id: number | null;
  photo_url: string;
  status: MemberStatus;
  updated_at: string;
  location_name?: string;
  served_breakfast_today?: boolean;
  served_lunch_today?: boolean;
}

export interface MemberSearchResult {
  total: number;
  rows: MealMemberFull[];
}

export type DuplicateResolution = 'create' | 'update' | 'skip';

export interface ImportRowNormalized {
  row_number: number;
  member_no: string;
  first_name: string;
  middle_name: string;
  last_name: string;
  full_name: string;
  gender: Gender;
  class_name: string;
  stream: string;
  department: string;
  designation: string;
  academic_year: string;
  contact: string;
  has_breakfast: boolean;
  has_lunch: boolean;
  status: MemberStatus;
  resolution: DuplicateResolution;
  errors: string[];
  duplicate?: {
    existing_id: number;
    existing_card_no: string;
    existing_member_no: string;
    existing_name: string;
    existing_class: string;
  } | null;
}

export interface ImportBatch {
  id: number;
  location_id: number;
  holder_type: HolderType;
  file_name: string;
  file_type: 'xlsx' | 'csv' | 'paste';
  total_rows: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  error_count: number;
  status: string;
  created_at: string;
  completed_at: string | null;
}

export interface ServeV2Result {
  status: 'served' | 'duplicate';
  id: number;
  tx_ref: string;
  served_at: string;
  meal: string;
  card: ServeCardInfo & { member_no?: string; stream?: string; department?: string };
}

export interface ComprehensiveMealSummary {
  total_transactions: number;
  unique_members_served: number;
  breakfast_count: number;
  lunch_count: number;
  other_count: number;
  student_transactions: number;
  staff_transactions: number;
  student_unique: number;
  staff_unique: number;
  reversed_count: number;
  cancelled_count: number;
  serving_days: number;
  total_registered_students: number;
  total_registered_staff: number;
  total_active_members: number;
  members_not_served_count: number;
}

export interface ComprehensiveMealReport {
  from: string;
  to: string;
  summary: ComprehensiveMealSummary;
  daily: { date: string; breakfast: number; lunch: number; other: number; total: number; students: number; staff: number; unique_members: number }[];
  weekly: { week_start: string; breakfast: number; lunch: number; other: number; total: number; students: number; staff: number; unique_members: number }[];
  monthly: { month: string; breakfast: number; lunch: number; other: number; total: number; students: number; staff: number; unique_members: number }[];
  by_class: { class: string; breakfast: number; lunch: number; other: number; total: number; unique_members: number }[];
  by_department: { department: string; breakfast: number; lunch: number; other: number; total: number; unique_members: number }[];
  by_branch: { location_id: number; name: string; breakfast: number; lunch: number; other: number; total: number; students: number; staff: number; unique_members: number }[];
  unserved: { id: number; card_no: string; member_no: string; full_name: string; holder_type: HolderType; class_name: string; stream: string; department: string; has_breakfast: boolean; has_lunch: boolean; location_name: string }[];
  reversed: { id: number; tx_ref: string; member_id: number; serve_date: string; meal: string; status: string; reversed_at: string; reversal_reason: string; full_name: string; card_no: string; holder_type: HolderType; class_name: string; department: string; location_name: string }[];
  transactions: { id: number; tx_ref: string; member_id: number; location_id: number; location_name: string; serve_date: string; meal: string; serving_period: string; status: string; served_at: string; served_by_name: string; card_no: string; member_no: string; full_name: string; holder_type: HolderType; class_name: string; stream: string; department: string }[];
}

export interface MemberReportData {
  member: MealMemberFull;
  from: string;
  to: string;
  summary: {
    total_meals: number;
    breakfast_count: number;
    lunch_count: number;
    reversed_count: number;
    last_served_date: string | null;
  };
  history: {
    id: number;
    tx_ref: string;
    serve_date: string;
    meal: string;
    serving_period: string;
    status: string;
    served_at: string;
    reversal_reason: string;
  }[];
}
