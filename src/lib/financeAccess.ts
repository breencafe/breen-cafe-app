import type { FinanceMe, Role } from './types';
import { HOME_FOR, TABS_FOR, TabKey, hasFinanceRole } from './permissions';

/**
 * Finance access rules for the app. These only decide what to SHOW. The database is the real gatekeeper:
 * every finance table has row level security and every finance function re-checks the caller, so a person who
 * bypasses the app still gets an authorisation error.
 */
export type FinanceStatus = 'idle' | 'loading' | 'ready' | 'error';
/** 'limited' = may use the requisition screens only (requester / operations reviewer). */
export type FinanceDecision = 'allowed' | 'limited' | 'denied' | 'checking' | 'unavailable';

/** Fails closed: nothing is "allowed" until the server (finance_me) has said so. */
export function financeDecision(role: Role | undefined, status: FinanceStatus, me: FinanceMe | null): FinanceDecision {
  if (!role || role === 'client') return 'denied';
  if (status === 'ready') return me?.allowed ? 'allowed' : me?.limited ? 'limited' : 'denied';
  if (status === 'error') return 'unavailable';
  return 'checking';
}

/** Sidebar entries. Owner and Accountant see Finance straight away; others only once the server confirms a grant. */
export function tabsFor(role: Role, me: FinanceMe | null): TabKey[] {
  const base = TABS_FOR[role];
  const has = base.includes('finance');
  const show = !!me && (me.allowed || !!me.limited);
  if (me && !show) return base.filter((t) => t !== 'finance');
  if (show && !has && role !== 'client') {
    const i = base.indexOf('settings');
    return i < 0 ? [...base, 'finance'] : [...base.slice(0, i), 'finance', ...base.slice(i)];
  }
  return base;
}

const KNOWN: TabKey[] = Array.from(new Set(Object.values(TABS_FOR).flat()));

/** Route guard for the staff area: a screen outside the person's tab list is refused even when typed into the address bar. */
export function sectionAllowed(role: Role, section: string | undefined): boolean {
  if (!section || section === 'finance') return true;      // the finance layout runs its own (server-backed) guard
  if (!(KNOWN as string[]).includes(section)) return true;
  return (TABS_FOR[role] as string[]).includes(section);
}

export type FinanceArea = 'access' | 'approvals';
/** Areas only the Owner/CEO may open (the database enforces the same rule). */
export function financeAreaAllowed(me: FinanceMe | null, area: FinanceArea): boolean {
  if (!me) return false;
  if (area === 'access') return !!me.allowed && me.is_ceo;
  return (!!me.allowed && me.is_ceo) || ((!!me.allowed || !!me.limited) && (me.role === 'manager' || me.grants.includes('manager_approver')));
}

export const financeHomeFor = (role: Role): TabKey => (hasFinanceRole(role) ? 'finance' : HOME_FOR[role]);

/** A 'limited' person (requester, operations reviewer, procurement officer, payment operator) opens only their own screens. */
export const LIMITED_PREFIXES = ['/finance/approvals', '/finance/requisitions', '/finance/procurement', '/finance/payments'];
const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + '/');
export const limitedPathOk = (pathname: string, me?: FinanceMe | null): boolean => {
  if (!LIMITED_PREFIXES.some((p) => under(pathname, p))) return false;
  if (!me) return true;
  if (under(pathname, '/finance/approvals')) return me.role === 'manager' || me.grants.includes('manager_approver');
  if (under(pathname, '/finance/requisitions')) return me.grants.includes('requester') || me.grants.includes('operations_reviewer') || me.role === 'manager' || me.grants.includes('manager_approver');
  if (under(pathname, '/finance/procurement')) return me.grants.includes('procurement_officer');
  return me.grants.includes('payment_operator');
};
/** The first screen a limited person should land on. */
export const limitedHome = (me: FinanceMe): string =>
  me.role === 'manager' || me.grants.includes('manager_approver') ? '/finance/approvals'
    : me.grants.includes('requester') || me.grants.includes('operations_reviewer') ? '/finance/requisitions'
    : me.grants.includes('procurement_officer') ? '/finance/procurement' : '/finance/payments';
