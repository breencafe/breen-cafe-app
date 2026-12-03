import React from 'react';
import { ScrollView } from 'react-native';
import { useAuth } from '@/context/Auth';
import { canManage } from '@/lib/permissions';
import { CountTab } from '@/components/meals/CountTab';
import { Screen, Title, useIsWide } from '@/components/ui';

export default function MealsCountScreen() {
  const { user, location } = useAuth();
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);
  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <Title sub={`${location ? `${location.name} · ` : ''}Manual class plate count reconciled with card servings`}>
          Daily Meal Count
        </Title>
        <CountTab manager={manager} />
      </ScrollView>
    </Screen>
  );
}
