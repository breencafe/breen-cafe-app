import React, { useEffect } from 'react';
import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '@/context/Auth';
import { FinanceAccessProvider } from '@/context/FinanceAccess';
import { ThemeKey, ThemeProvider } from '@/context/Theme';
import { CartProvider } from '@/context/Cart';
import { AlertsProvider } from '@/context/Alerts';
import { NetworkProvider } from '@/context/Network';
import { OutboxProvider } from '@/context/Outbox';
import { configMissing } from '@/lib/supabase';
import { SetupNeeded } from '@/components/SetupNeeded';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { installGlobalHandlers } from '@/lib/monitoring';

export default function RootLayout() {
  useEffect(() => { if (!configMissing) installGlobalHandlers(); }, []);
  if (configMissing) return <ThemeProvider><SafeAreaProvider><SetupNeeded /></SafeAreaProvider></ThemeProvider>;
  return (
    <ThemeProvider>
    <SafeAreaProvider>
      <NetworkProvider>
      <AuthProvider>
      <FinanceAccessProvider>
      <OutboxProvider>
        <CartProvider>
          <AlertsProvider>
            <StatusBar style="light" />
            <ThemeKey><ErrorBoundary><Slot /></ErrorBoundary></ThemeKey>
          </AlertsProvider>
        </CartProvider>
      </OutboxProvider>
      </FinanceAccessProvider>
      </AuthProvider>
      </NetworkProvider>
    </SafeAreaProvider>
    </ThemeProvider>
  );
}