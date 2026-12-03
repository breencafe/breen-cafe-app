import React from 'react';
import { View } from 'react-native';
import { Slot } from 'expo-router';
import { FinanceGuard } from '@/components/finance/FinanceGuard';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { SubNavBar, type SubNavItem } from '@/components/SubNavBar';

function FinanceNav() {
  const { me } = useFinanceAccess();
  if (!me) return null;

  const has = (g: string) => me.grants.includes(g as never);
  const full = !!me.allowed;

  const primary: SubNavItem[] = [];
  if (full) primary.push({ href: '/finance', label: 'Dashboard', icon: 'stats-chart', match: (p) => p === '/finance' });
  if (full || has('requester') || has('operations_reviewer')) primary.push({ href: '/finance/requisitions', label: 'Requisitions', icon: 'document-text', match: (p) => p.startsWith('/finance/requisitions') });
  if (full || has('payment_operator')) primary.push({ href: '/finance/payments', label: 'Payments', icon: 'card', match: (p) => p.startsWith('/finance/payments') });

  const more: SubNavItem[] = [];
  if (full || has('procurement_officer')) more.push({ href: '/finance/procurement', label: 'Procurement', icon: 'cart', match: (p) => p.startsWith('/finance/procurement') });
  if (full) more.push({ href: '/finance/invoices', label: 'Invoices', icon: 'receipt', match: (p) => p.startsWith('/finance/invoices') });
  if (full) more.push({ href: '/finance/accounting', label: 'Accounting', icon: 'book', match: (p) => p.startsWith('/finance/accounting') });
  if (full) more.push({ href: '/finance/reports', label: 'Reports', icon: 'bar-chart', match: (p) => p.startsWith('/finance/reports') });
  if (full) more.push({ href: '/finance/budgets', label: 'Budgets', icon: 'pie-chart', match: (p) => p.startsWith('/finance/budgets') });
  if (full) more.push({ href: '/finance/recurring', label: 'Recurring', icon: 'repeat', match: (p) => p.startsWith('/finance/recurring') });
  if (full) more.push({ href: '/finance/vat', label: 'VAT', icon: 'calculator', match: (p) => p.startsWith('/finance/vat') });
  if (full) more.push({ href: '/finance/audit', label: 'Audit', icon: 'shield', match: (p) => p.startsWith('/finance/audit') });
  if (me.is_ceo || me.role === 'manager' || has('manager_approver')) more.push({ href: '/finance/approvals', label: 'Approvals', icon: 'checkmark-done', match: (p) => p.startsWith('/finance/approvals') });
  if (me.is_ceo) more.push({ href: '/finance/access', label: 'Access', icon: 'shield-checkmark', match: (p) => p.startsWith('/finance/access') });

  if (primary.length + more.length < 2) return null;
  return <SubNavBar primary={primary} more={more} />;
}

// Every screen under /finance is behind the guard and shares this navigation.
export default function FinanceLayout() {
  return (
    <FinanceGuard>
      <View style={{ flex: 1 }}>
        <FinanceNav />
        <Slot />
      </View>
    </FinanceGuard>
  );
}
