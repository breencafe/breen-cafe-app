import React from 'react';
import { View } from 'react-native';
import { Slot } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { canManage } from '@/lib/permissions';
import { SubNavBar, type SubNavItem } from '@/components/SubNavBar';

function MealsNav() {
  const { user } = useAuth();
  if (!user) return null;
  const manager = canManage(user.role);

  const primary: SubNavItem[] = [
    { href: '/meals', label: 'Dashboard', icon: 'grid', match: (p) => p === '/meals' },
    { href: '/meals/serve', label: 'Serving Desk', icon: 'restaurant', match: (p) => p === '/meals/serve' },
    { href: '/meals/count', label: 'Daily Count', icon: 'calculator', match: (p) => p === '/meals/count' },
  ];

  const more: SubNavItem[] = [
    { href: '/meals/directory', label: 'Directory', icon: 'people', match: (p) => p === '/meals/directory' || p.startsWith('/meals/member') },
    { href: '/meals/history', label: 'History', icon: 'time', match: (p) => p === '/meals/history' },
  ];

  if (manager) {
    more.push(
      { href: '/meals/register-student', label: 'Add Student', icon: 'school', match: (p) => p === '/meals/register-student' },
      { href: '/meals/register-staff', label: 'Add Staff', icon: 'briefcase', match: (p) => p === '/meals/register-staff' },
      { href: '/meals/import', label: 'Bulk Import', icon: 'cloud-upload', match: (p) => p === '/meals/import' },
      { href: '/meals/cards', label: 'Cards', icon: 'card', match: (p) => p === '/meals/cards' },
      { href: '/meals/reports', label: 'Reports', icon: 'bar-chart', match: (p) => p === '/meals/reports' },
      { href: '/meals/exports', label: 'Export Centre', icon: 'download', match: (p) => p === '/meals/exports' },
      { href: '/meals/setup', label: 'Setup & Eligibility', icon: 'settings', match: (p) => p === '/meals/setup' },
    );
  }

  return <SubNavBar primary={primary} more={more} />;
}

export default function MealsLayout() {
  return (
    <View style={{ flex: 1 }}>
      <MealsNav />
      <Slot />
    </View>
  );
}
