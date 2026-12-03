import React from 'react';
import { Text, View } from 'react-native';
import { IS_TEST_SYSTEM } from '@/lib/monitoring';
import { C } from '@/lib/theme';

/** Amber strip shown ONLY in staging/test builds; completely removed in production builds. */
export function EnvBanner() {
  const isProd = process.env.EXPO_PUBLIC_APP_ENV === 'production' || !__DEV__;
  if (isProd || !IS_TEST_SYSTEM) return null;
  return (
    <View style={{ backgroundColor: '#F2B53A', paddingVertical: 4, alignItems: 'center' }}>
      <Text style={{ color: '#3A2600', fontWeight: '800', fontSize: 12, letterSpacing: 0.4 }}>TEST SYSTEM · nothing here is real</Text>
    </View>
  );
}
