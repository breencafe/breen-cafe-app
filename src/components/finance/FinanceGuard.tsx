import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, usePathname, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { financeAreaAllowed, limitedHome, limitedPathOk } from '@/lib/financeAccess';
import { HOME_FOR } from '@/lib/permissions';
import { C } from '@/lib/theme';
import { Btn, ErrorBanner, Screen } from '@/components/ui';

function Denied({ text }: { text: string }) {
  const { user } = useAuth();
  const router = useRouter();
  return (
    <Screen>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: C.badSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="lock-closed" size={32} color={C.bad} />
        </View>
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.brandDark }}>Not authorised</Text>
        <Text style={{ color: C.soft, textAlign: 'center', maxWidth: 360 }}>{text}</Text>
        <Btn label="Go back" icon="arrow-back" kind="soft" onPress={() => router.replace(`/${user ? HOME_FOR[user.role] : ''}` as never)} />
      </View>
    </Screen>
  );
}

/**
 * Wraps every Finance screen. Shows nothing until the DATABASE has confirmed access (fails closed),
 * and shows an authorisation error, not a blank page, to anyone else. ceoOnly screens also need the Owner/CEO.
 */
export function FinanceGuard({ children, ceoOnly, area }: { children: React.ReactNode; ceoOnly?: boolean; area?: 'access' | 'approvals' }) {
  const { decision, me, error, retry } = useFinanceAccess();
  const pathname = usePathname();
  if (decision === 'checking') return <Screen><View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator size="large" color={C.brand} /></View></Screen>;
  if (decision === 'unavailable') return <Screen><ErrorBanner text={`Finance access could not be verified. ${error ?? ''}`.trim()} onRetry={retry} /></Screen>;
  if (decision === 'denied') return <Denied text="Finance & Accounting is restricted to the Accountant and the Owner/CEO. Ask the owner if you need access." />;
  // requester / operations-reviewer: the requisition screens only
  if (decision === 'limited') {
    if (ceoOnly || (area && !financeAreaAllowed(me, area))) return <Denied text="You are not authorised to open this page." />;
    if (!me || !limitedPathOk(pathname, me)) return me ? <Redirect href={limitedHome(me) as never} /> : null;
    return <>{children}</>;
  }
  if ((ceoOnly && !financeAreaAllowed(me, 'access')) || (area && !financeAreaAllowed(me, area))) return <Denied text="You are not authorised to open this page." />;
  return <>{children}</>;
}
