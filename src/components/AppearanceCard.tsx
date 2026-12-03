import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ThemeMode, useTheme } from '@/context/Theme';
import { C, DARK, LIGHT, Palette, R } from '@/lib/theme';
import { Card, SectionTitle } from './ui';

const OPTIONS: { mode: ThemeMode; label: string; hint: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { mode: 'light', label: 'Light', hint: 'Cream and coffee brown', icon: 'sunny' },
  { mode: 'dark', label: 'Dark', hint: 'Charcoal and tan', icon: 'moon' },
  { mode: 'system', label: 'Automatic', hint: 'Match this phone', icon: 'phone-portrait-outline' },
];

/** A tiny picture of the screen in a given theme: sidebar, a card and an amber button. */
function Preview({ p }: { p: Palette }) {
  return (
    <View style={{ height: 64, borderRadius: 10, backgroundColor: p.bg, borderWidth: 1, borderColor: p.line, flexDirection: 'row', overflow: 'hidden' }}>
      <View style={{ width: 16, backgroundColor: p.sidebar }} />
      <View style={{ flex: 1, padding: 6, gap: 5 }}>
        <View style={{ height: 8, width: '60%', borderRadius: 3, backgroundColor: p.brandDark, opacity: 0.85 }} />
        <View style={{ flex: 1, borderRadius: 6, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, padding: 4, justifyContent: 'flex-end' }}>
          <View style={{ height: 8, width: 26, borderRadius: 3, backgroundColor: p.brand }} />
        </View>
      </View>
    </View>
  );
}

/** Choose Light, Dark or Automatic. Saved on this phone. */
export function AppearanceCard() {
  const { mode, setMode, resolved } = useTheme();
  return (
    <Card>
      <SectionTitle>Appearance</SectionTitle>
      <Text style={{ color: C.soft, marginBottom: 12 }}>Pick the look that is easiest on your eyes. Automatic follows your phone{mode === 'system' ? ` (now ${resolved})` : ''}.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {OPTIONS.map((o) => {
          const on = mode === o.mode;
          return (
            <Pressable key={o.mode} onPress={() => setMode(o.mode)} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${o.label} theme`}
              style={{ flexBasis: 150, flexGrow: 1, borderRadius: R.lg, borderWidth: on ? 2 : 1, borderColor: on ? C.brand : C.line, padding: 10, backgroundColor: on ? C.brandSoft : C.card }}>
              <Preview p={o.mode === 'dark' ? DARK : o.mode === 'light' ? LIGHT : (resolved === 'dark' ? DARK : LIGHT)} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
                <Ionicons name={o.icon} size={18} color={on ? C.brand : C.soft} />
                <Text style={{ flex: 1, fontWeight: '800', color: C.ink }}>{o.label}</Text>
                {on && <Ionicons name="checkmark-circle" size={20} color={C.brand} />}
              </View>
              <Text style={{ color: C.soft, fontSize: 12, marginTop: 2 }}>{o.hint}</Text>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}
