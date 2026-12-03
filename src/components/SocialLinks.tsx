import React from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SOCIAL } from '@/lib/social';
import { C } from '@/lib/theme';

/** Tappable Instagram and X buttons. `onDark` for the brown panel, `onLight` for white cards. */
export function SocialLinks({ tone = 'onDark', showHandles = true }: { tone?: 'onDark' | 'onLight'; showHandles?: boolean }) {
  const fg = tone === 'onDark' ? '#FFFFFF' : C.brand;
  const bg = tone === 'onDark' ? 'rgba(255,255,255,0.14)' : C.brandSoft;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {SOCIAL.map((s) => (
        <Pressable key={s.key} onPress={() => { void Linking.openURL(s.url); }} accessibilityRole="link" accessibilityLabel={`${s.label}, ${s.handle}`}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 14, borderRadius: 999, backgroundColor: bg, opacity: pressed ? 0.8 : 1 })}>
          {s.key === 'instagram'
            ? <Ionicons name="logo-instagram" size={18} color={fg} />
            : <Text style={{ color: fg, fontWeight: '900', fontSize: 16, lineHeight: 18 }}>X</Text>}
          {showHandles && <Text style={{ color: fg, fontWeight: '700' }}>{s.handle}</Text>}
        </Pressable>
      ))}
    </View>
  );
}
