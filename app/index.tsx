import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Redirect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { HOME_FOR } from '@/lib/permissions';
import { C } from '@/lib/theme';
import { Btn } from '@/components/ui';

export default function Index() {
  const { user, loading, connectError, retryStart } = useAuth();
  if (loading) return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: C.bg }}><ActivityIndicator size="large" color={C.brand} /></View>;
  if (connectError) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg, padding: 28, gap: 14 }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: C.badSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="cloud-offline" size={34} color={C.bad} />
        </View>
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.brandDark }}>Can't reach the cafe system</Text>
        <Text style={{ color: C.soft, textAlign: 'center', maxWidth: 340 }}>{connectError} You are still signed in, so try again once the internet is back.</Text>
        <Btn label="Try again" icon="refresh" onPress={retryStart} style={{ minWidth: 200 }} />
      </View>
    );
  }
  if (!user) return <Redirect href="/login" />;
  return <Redirect href={`/${HOME_FOR[user.role]}`} />;
}
