import React from 'react';
import { ScrollView } from 'react-native';
import { useAuth } from '@/context/Auth';
import { CardsTab } from '@/components/meals/CardsTab';
import { Screen, Title, useIsWide } from '@/components/ui';

export default function MealCardsScreen() {
  const { location } = useAuth();
  const wide = useIsWide();
  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <Title sub={`${location ? `${location.name} · ` : ''}Issue, print, reprint, reissue, and deactivate student & staff meal cards`}>
          Meal Card Management
        </Title>
        <CardsTab />
      </ScrollView>
    </Screen>
  );
}
