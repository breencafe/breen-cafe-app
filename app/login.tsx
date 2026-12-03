import React, { useState } from 'react';
import { Text } from 'react-native';
import { Link, Redirect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { HOME_FOR } from '@/lib/permissions';
import { C } from '@/lib/theme';
import { Btn, ErrorBanner, Field } from '@/components/ui';
import { AuthLayout } from '@/components/AuthLayout';
import { SIGNIN } from '@/lib/branding';

export default function Login() {
  const { user, signIn, sessionExpired } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (user) return <Redirect href={`/${HOME_FOR[user.role]}`} />;

  const submit = async () => {
    if (!email || !password || busy) return;
    setBusy(true); setErr(null);
    try { await signIn(email, password); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <AuthLayout title={SIGNIN.title} subtitle={SIGNIN.subtitle}
      footer={<>
        <Text style={{ color: C.soft }}>New customer?</Text>
        <Link href="/signup" style={{ color: C.brand, fontWeight: '700' }}>Create an account</Link>
      </>}>
      {sessionExpired && !err && <ErrorBanner text="Your session expired. Please sign in again." />}
      {err && <ErrorBanner text={err} />}
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address"
        autoCorrect={false} autoComplete="email" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password"
        onSubmitEditing={submit} returnKeyType="go" />
      <Link href="/forgot-password" style={{ color: C.brand, fontWeight: '600', alignSelf: 'flex-end', marginTop: -4, marginBottom: 14 }}>Forgot password?</Link>
      <Btn label="Sign in" icon="log-in-outline" onPress={submit} loading={busy} disabled={!email || !password} />
    </AuthLayout>
  );
}
