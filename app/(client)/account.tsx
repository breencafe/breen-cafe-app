import React from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/context/Auth';
import { C } from '@/lib/theme';
import { Avatar, Badge, Btn, Card, Chip, Row, Screen, Title } from '@/components/ui';
import { useCustomerAlertPref } from '@/hooks/useCustomerAlertPref';
import { ChangePasswordCard } from '@/components/ChangePassword';
import { AppearanceCard } from '@/components/AppearanceCard';
import { SocialLinks } from '@/components/SocialLinks';
import { PrivacyLink } from '@/components/PrivacyLink';

export default function Account() {
  const { user, signOut } = useAuth();
  const { enabled: alertsOn, setAlertsEnabled } = useCustomerAlertPref();
  if (!user) return null;
  return (
    <Screen scroll>
      <Title sub="Your profile and security">Account</Title>
      <View style={{ maxWidth: 560, width: '100%' }}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={user.name} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{user.name}</Text>
            <Text style={{ color: C.soft }}>{user.email}</Text>
            <View style={{ marginTop: 4 }}><Badge label="Customer" fg={C.brand} bg={C.brandSoft} /></View>
          </View>
        </Card>
        <Card>
          <Text style={{ fontWeight: '700', color: C.ink, marginBottom: 10 }}>Follow Breen Cafe</Text>
          <SocialLinks tone="onLight" />
        </Card>
        <Card>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>Order Ready Alerts</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>Get notified when your order is ready or out for delivery</Text>
            </View>
            <Row style={{ gap: 6 }}>
              <Chip label="On" active={alertsOn} onPress={() => { void setAlertsEnabled(true); }} />
              <Chip label="Off" active={!alertsOn} onPress={() => { void setAlertsEnabled(false); }} />
            </Row>
          </Row>
        </Card>
        <AppearanceCard />
        <ChangePasswordCard />
        <View style={{ marginTop: 6, marginBottom: 14 }}><PrivacyLink /></View>
        <Btn kind="ghost" icon="log-out-outline" label="Sign out" onPress={() => signOut()} />
      </View>
    </Screen>
  );
}
