import type { Role } from './types';

export const canSell = (r: Role) => ['owner', 'manager', 'cashier', 'waiter'].includes(r);
export const canTakePayment = (r: Role) => ['owner', 'manager', 'cashier'].includes(r);
export const canRefund = (r: Role) => ['owner', 'manager'].includes(r);
export const canManage = (r: Role) => ['owner', 'manager'].includes(r);
export const canCook = (r: Role) => ['owner', 'manager', 'kitchen'].includes(r);
export const canDiscount = (r: Role) => ['owner', 'manager', 'cashier'].includes(r);
export const canCash = (r: Role) => ['owner', 'manager', 'cashier'].includes(r);
export const canRecordMeals = (r: Role) => ['owner', 'manager', 'cashier', 'kitchen'].includes(r);
export const canViewReports = (r: Role) => ['owner', 'manager', 'accountant'].includes(r);
export const isClient = (r: Role) => r === 'client';
export const CASHIER_DISCOUNT_LIMIT_PCT = 10;

/** The Owner is the CEO: the only person with final approval authority. */
export const isCEO = (r: Role) => r === 'owner';
/** Roles that have Finance by their job. Anyone else needs a separate, owner-granted permission that only the server can confirm. */
export const hasFinanceRole = (r: Role) => r === 'owner' || r === 'accountant';

export type TabKey =
  | 'pos' | 'orders' | 'kitchen' | 'dashboard' | 'stock' | 'menu' | 'settings'   // staff
  | 'cash' | 'meals' | 'activity' | 'finance'                                    // staff (finance: owner + accountant only)
  | 'shop' | 'myorders' | 'account';                                             // customer

export const TABS_FOR: Record<Role, TabKey[]> = {
  owner:      ['dashboard', 'pos', 'orders', 'kitchen', 'cash', 'finance', 'meals', 'stock', 'menu', 'activity', 'settings'],
  manager:    ['dashboard', 'pos', 'orders', 'kitchen', 'cash', 'meals', 'stock', 'menu', 'activity', 'settings'],
  cashier:    ['pos', 'orders', 'cash', 'meals', 'settings'],
  waiter:     ['pos', 'orders', 'settings'],
  kitchen:    ['kitchen', 'meals', 'settings'],
  accountant: ['finance', 'settings'],
  client:     ['shop', 'myorders', 'account'],
};

export const HOME_FOR: Record<Role, TabKey> = {
  owner: 'dashboard', manager: 'dashboard', cashier: 'pos', waiter: 'pos',
  kitchen: 'kitchen', accountant: 'finance', client: 'shop',
};

/** Returns true if current semver (e.g. '3.0.0') is strictly below minRequired (e.g. '4.0.0'). */
export function isVersionOutdated(current: string, minRequired?: string | null): boolean {
  if (!minRequired || !minRequired.trim()) return false;
  const parse = (v: string) => v.split('.').map((n) => parseInt(n.replace(/[^0-9]/g, ''), 10) || 0);
  const a = parse(current);
  const b = parse(minRequired);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av < bv) return true;
    if (av > bv) return false;
  }
  return false;
}
