import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C, R } from '@/lib/theme';
import { Logo } from './Logo';

const Code = ({ children }: { children: string }) => (
  <Text selectable style={{ fontFamily: 'Courier', backgroundColor: C.mute, color: C.ink, padding: 10, borderRadius: 8, marginVertical: 6 }}>{children}</Text>
);

/** Shown instead of the app when the Supabase address and key have not been added yet. */
export function SetupNeeded() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.sidebar }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }}>
        <View style={{ alignItems: 'center', marginBottom: 18 }}><Logo size={96} /></View>
        <View style={{ backgroundColor: C.card, borderRadius: R.xl, padding: 22, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
          <Text style={{ fontSize: 22, fontWeight: '800', color: C.brandDark }}>One setup step left</Text>
          <Text style={{ color: C.soft, marginTop: 6, marginBottom: 10 }}>The app needs the address and key of your Supabase project.</Text>
          <Text style={{ color: C.ink, fontWeight: '700', marginTop: 6 }}>1. Create a file named .env.local next to package.json:</Text>
          <Code>{'EXPO_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co\nEXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key'}</Code>
          <Text style={{ color: C.soft }}>Both values are in Supabase under Project Settings, then API. Use the anon (publishable) key, never the service_role key. No quotes around the values.</Text>
          <Text style={{ color: C.ink, fontWeight: '700', marginTop: 12 }}>2. Restart with a clean cache:</Text>
          <Code>npx expo start -c</Code>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
