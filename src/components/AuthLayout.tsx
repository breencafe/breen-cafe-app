import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C, R, SHADOW_LG } from '@/lib/theme';
import { Logo } from '@/components/Logo';
import { SocialLinks } from '@/components/SocialLinks';
import { PrivacyLink } from '@/components/PrivacyLink';
import { AUTH_HEADLINE, AUTH_PERKS } from '@/lib/branding';


/** Split-screen sign-in / sign-up frame: brand panel on wide screens, compact header on phones. */
export function AuthLayout({ title, subtitle, children, footer }: {
  title: string; subtitle: string; children: React.ReactNode; footer: React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const split = width >= 880;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: split ? C.bg : C.sidebar }}>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {split && (
          <View style={{ flex: 1, backgroundColor: C.sidebar, padding: 56, justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Logo size={72} />
              <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800' }}>Breen Cafe</Text>
            </View>
            <View style={{ gap: 28 }}>
              <Text style={{ color: '#fff', fontSize: 38, fontWeight: '800', letterSpacing: -0.8, lineHeight: 46, maxWidth: 460 }}>
                {AUTH_HEADLINE}
              </Text>
              <View style={{ gap: 16 }}>
                {AUTH_PERKS.map((p) => (
                  <View key={p.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                    <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name={p.icon} size={19} color={C.accent} />
                    </View>
                    <Text style={{ color: C.sidebarText, fontSize: 15, flex: 1, maxWidth: 420 }}>{p.text}</Text>
                  </View>
                ))}
              </View>
            </View>
            <View style={{ gap: 10 }}>
              <Text style={{ color: C.sidebarText, fontSize: 13, fontWeight: '600' }}>Follow us</Text>
              <SocialLinks />
            </View>
          </View>
        )}
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: split ? 1 : undefined, width: split ? undefined : '100%' }}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: split ? 40 : 20 }} keyboardShouldPersistTaps="handled">
            {!split && (
              <View style={{ alignItems: 'center', marginBottom: 22 }}>
                <Logo size={110} />
              </View>
            )}
            <View style={[{ backgroundColor: C.card, borderRadius: R.xl, padding: 24, width: '100%', maxWidth: 440, alignSelf: 'center' }, SHADOW_LG]}>
              <Text style={{ fontSize: 24, fontWeight: '800', color: C.brandDark, letterSpacing: -0.3 }}>{title}</Text>
              <Text style={{ color: C.soft, marginTop: 4, marginBottom: 20 }}>{subtitle}</Text>
              {children}
              <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: 18, gap: 4, flexWrap: 'wrap' }}>{footer}</View>
            </View>
            {!split && <View style={{ alignItems: 'center', marginTop: 18 }}><SocialLinks showHandles={false} /></View>}
            <View style={{ marginTop: 14 }}><PrivacyLink tone={split ? 'onLight' : 'onDark'} /></View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </SafeAreaView>
  );
}
