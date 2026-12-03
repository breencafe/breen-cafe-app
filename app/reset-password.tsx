import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { Link, useRouter } from 'expo-router';
import { api } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { C } from '@/lib/theme';
import { Btn, ErrorBanner, Field, SuccessBanner } from '@/components/ui';
import { AuthLayout } from '@/components/AuthLayout';

type Stage = 'checking' | 'ready' | 'invalid' | 'done';

/** Landing page for the link in the reset email: opens a recovery session, then lets the person choose a new password. */
export default function ResetPassword() {
  const router = useRouter();
  const url = Linking.useURL();
  const [stage, setStage] = useState<Stage>('checking');
  const [msg, setMsg] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    if (url) {
      started.current = true;
      api.startPasswordRecovery(url).then(() => setStage('ready')).catch((e: Error) => { setMsg(e.message); setStage('invalid'); });
      return;
    }
    // no link arrived (opened the page directly, or the link was lost)
    const t = setTimeout(() => { if (!started.current) { setMsg('Open this page from the link in your reset email.'); setStage('invalid'); } }, 2500);
    return () => clearTimeout(t);
  }, [url]);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      await api.changePassword(pw);
      await supabase.auth.signOut();      // make them sign in fresh with the new password
      setStage('done');
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <AuthLayout title="Choose a new password" subtitle="Use at least 8 characters."
      footer={<Link href="/login" style={{ color: C.brand, fontWeight: '700' }}>Back to sign in</Link>}>
      {stage === 'checking' && <View style={{ alignItems: 'center', padding: 20 }}><ActivityIndicator color={C.brand} /><Text style={{ color: C.soft, marginTop: 10 }}>Checking your link…</Text></View>}
      {stage === 'invalid' && (
        <>
          <ErrorBanner text={msg ?? 'This reset link has expired.'} />
          <Btn label="Request a new link" onPress={() => router.replace('/forgot-password')} />
        </>
      )}
      {stage === 'ready' && (
        <>
          {msg && <ErrorBanner text={msg} />}
          <Field label="New password" secureTextEntry value={pw} onChangeText={setPw} autoComplete="new-password" />
          <Field label="Confirm new password" secureTextEntry value={again} onChangeText={setAgain} autoComplete="new-password"
            onSubmitEditing={() => { if (pw.length >= 8 && pw === again) void save(); }}
            error={again.length > 0 && pw !== again ? 'Passwords do not match' : undefined} />
          <Btn label="Save new password" loading={busy} disabled={pw.length < 8 || pw !== again} onPress={save} />
        </>
      )}
      {stage === 'done' && (
        <>
          <SuccessBanner text="Password updated. You can sign in now." />
          <Btn label="Go to sign in" onPress={() => router.replace('/login')} />
        </>
      )}
    </AuthLayout>
  );
}
