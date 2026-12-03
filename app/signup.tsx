import React, { useState } from 'react';
import { Text } from 'react-native';
import { Link, Redirect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { HOME_FOR } from '@/lib/permissions';
import { C } from '@/lib/theme';
import { Btn, ErrorBanner, Field } from '@/components/ui';
import { AuthLayout } from '@/components/AuthLayout';
import { SIGNUP } from '@/lib/branding';

export default function Signup() {
  const { user, signUp } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (user) return <Redirect href={`/${HOME_FOR[user.role]}`} />;

  const submit = async () => {
    if (busy) return;
    setBusy(true); setErr(null);
    try { await signUp(email, password, name); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <AuthLayout title={SIGNUP.title} subtitle={SIGNUP.subtitle}
      footer={<>
        <Text style={{ color: C.soft }}>Already have an account?</Text>
        <Link href="/login" style={{ color: C.brand, fontWeight: '700' }}>Sign in</Link>
      </>}>
      {err && <ErrorBanner text={err} />}
      <Field label="Your name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" />
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoCorrect={false} autoComplete="email" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" onSubmitEditing={submit}
        error={password.length > 0 && password.length < 8 ? 'Use at least 8 characters' : undefined} />
      <Btn label="Create account" onPress={submit} loading={busy} disabled={!name || !email || password.length < 8} />
    </AuthLayout>
  );
}
