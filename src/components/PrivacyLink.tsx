import React from 'react';
import { Linking, Text } from 'react-native';
import { PRIVACY_URL } from '@/lib/branding';
import { C } from '@/lib/theme';

/** "Privacy policy" link. Shows nothing until PRIVACY_URL is filled in (src/lib/branding.ts). */
export function PrivacyLink({ tone = 'onLight' }: { tone?: 'onDark' | 'onLight' }) {
  if (!PRIVACY_URL) return null;
  return (
    <Text accessibilityRole="link" onPress={() => { void Linking.openURL(PRIVACY_URL); }}
      style={{ color: tone === 'onDark' ? C.sidebarText : C.soft, fontSize: 12, textDecorationLine: 'underline', textAlign: 'center' }}>
      Privacy policy
    </Text>
  );
}
