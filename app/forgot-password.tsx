import React, { useState } from 'react';
import { Text } from 'react-native';
import { Link } from 'expo-router';
import { api } from '@/lib/api';
import { C } from '@/lib/theme';
import { Btn, ErrorBanner, Field, SuccessBanner } from '@/components/ui';
import { AuthLayout } from '@/components/AuthLayout';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    if (!email.trim() || busy) return;
    setBusy(true); setErr(null);
    try { await api.requestPasswordReset(email); setSent(true); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <AuthLayout title="Reset your password" subtitle="Enter your email and we will send you a link to choose a new one."
      footer={<Link href="/login" style={{ color: C.brand, fontWeight: '700' }}>Back to sign in</Link>}>
      {err && <ErrorBanner text={err} />}
      {sent ? (
        <>
          <SuccessBanner text="If that email has an account, a reset link is on its way." />
          <Text style={{ color: C.soft, marginBottom: 14 }}>Open the email on this device and tap the link. It can take a minute to arrive, so check your spam folder too.</Text>
          <Btn kind="ghost" label="Send it again" onPress={() => setSent(false)} />
        </>
      ) : (
        <>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address"
            autoCorrect={false} autoComplete="email" onSubmitEditing={submit} />
          <Btn label="Send reset link" icon="mail-outline" onPress={submit} loading={busy} disabled={!email.trim()} />
        </>
      )}
    </AuthLayout>
  );
}
