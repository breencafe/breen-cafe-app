import { test } from 'node:test';
import assert from 'node:assert/strict';
import { financeAreaAllowed, financeDecision, limitedPathOk, sectionAllowed, tabsFor } from '../financeAccess';
import { HOME_FOR, TABS_FOR, hasFinanceRole, isCEO } from '../permissions';
import type { FinanceMe, Role } from '../types';

const ROLES: Role[] = ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'accountant', 'client'];
const me = (o: Partial<FinanceMe> = {}): FinanceMe => ({ allowed: true, limited: false, role: 'accountant', is_ceo: false, grants: [], branches: [1], ...o });

test('only Owner and Accountant have Finance in their tab list', () => {
  for (const r of ROLES) assert.equal(TABS_FOR[r].includes('finance'), r === 'owner' || r === 'accountant', r);
});

test('manager, cashier, waiter, kitchen and customer never get Finance without a server grant', () => {
  for (const r of ['manager', 'cashier', 'waiter', 'kitchen', 'client'] as Role[]) {
    assert.equal(tabsFor(r, null).includes('finance'), false, r);
    assert.equal(tabsFor(r, me({ allowed: false, role: r })).includes('finance'), false, r);
    assert.equal(hasFinanceRole(r), false, r);
  }
});

test('the accountant sees Finance and Settings only, not sales, stock, cash drawer or the owner dashboard', () => {
  assert.deepEqual(TABS_FOR.accountant, ['finance', 'settings']);
  assert.equal(HOME_FOR.accountant, 'finance');
});

test('only the owner is the CEO', () => {
  for (const r of ROLES) assert.equal(isCEO(r), r === 'owner');
});

test('every role lands on a screen it is allowed to open (no redirect loops)', () => {
  for (const r of ROLES) assert.ok(TABS_FOR[r].includes(HOME_FOR[r]), r);
});

test('a manager with a server-confirmed grant gets Finance before Settings; revoking removes it', () => {
  const granted = tabsFor('manager', me({ role: 'manager', grants: ['finance_access'] }));
  assert.equal(granted.indexOf('finance'), granted.indexOf('settings') - 1);
  assert.equal(tabsFor('manager', me({ allowed: false, role: 'manager' })).includes('finance'), false);
});

test('if the server says no, even the owner/accountant tab disappears', () => {
  assert.equal(tabsFor('accountant', me({ allowed: false })).includes('finance'), false);
});

test('decision fails closed until the server answers', () => {
  assert.equal(financeDecision('manager', 'loading', null), 'checking');
  assert.equal(financeDecision('manager', 'idle', null), 'checking');
  assert.equal(financeDecision('manager', 'error', null), 'unavailable');
  assert.equal(financeDecision('manager', 'ready', me({ allowed: false })), 'denied');
  assert.equal(financeDecision('accountant', 'ready', me()), 'allowed');
  assert.equal(financeDecision('client', 'ready', me()), 'denied');
  assert.equal(financeDecision(undefined, 'ready', me()), 'denied');
});

test('screens outside a role are refused by the route guard', () => {
  assert.equal(sectionAllowed('waiter', 'dashboard'), false);
  assert.equal(sectionAllowed('cashier', 'stock'), false);
  assert.equal(sectionAllowed('accountant', 'pos'), false);
  assert.equal(sectionAllowed('manager', 'dashboard'), true);
  assert.equal(sectionAllowed('owner', 'finance'), true);
  assert.equal(sectionAllowed('waiter', 'finance'), true);   // the finance layout guard (server-backed) takes over and shows "Not authorised"
});

test('CEO-only finance areas are closed to the accountant', () => {
  assert.equal(financeAreaAllowed(me({ is_ceo: false }), 'access'), false);
  assert.equal(financeAreaAllowed(me({ is_ceo: true, role: 'owner' }), 'access'), true);
  assert.equal(financeAreaAllowed(null, 'access'), false);
  assert.equal(financeAreaAllowed(me({ allowed: false, is_ceo: true }), 'approvals'), false);
});

test('a requester-only person gets a limited Finance tab and only the requisition pages', () => {
  const lim = me({ allowed: false, limited: true, role: 'manager', grants: ['requester'] });
  assert.equal(financeDecision('manager', 'ready', lim), 'limited');
  assert.equal(tabsFor('manager', lim).includes('finance'), true);
  assert.equal(limitedPathOk('/finance/requisitions'), true);
  assert.equal(limitedPathOk('/finance/requisitions/abc'), true);
  assert.equal(limitedPathOk('/finance'), false);
  assert.equal(limitedPathOk('/finance/access'), false);
  assert.equal(limitedPathOk('/finance/requisitions-evil'), false);
});

test('accountant has cafe-wide access across all branches and branch employees get scoped rights', () => {
  const acc = me({ role: 'accountant', allowed: true, branches: [1, 2, 3] });
  assert.equal(financeDecision('accountant', 'ready', acc), 'allowed');
  assert.equal(acc.branches.length, 3);

  const payOp = me({ allowed: false, limited: true, role: 'cashier', grants: ['payment_operator'], branches: [2] });
  assert.equal(financeDecision('cashier', 'ready', payOp), 'limited');
  assert.equal(limitedPathOk('/finance/payments', payOp), true);
  assert.equal(limitedPathOk('/finance/requisitions', payOp), false);
});
