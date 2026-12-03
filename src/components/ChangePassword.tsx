import React, { useState } from 'react';
import { Text } from 'react-native';
import { api } from '@/lib/api';
import { C } from '@/lib/theme';
import { Btn, Card, ErrorBanner, Field, SuccessBanner } from './ui';

export function ChangePasswordCard() {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const mismatch = again.length > 0 && pw !== again;

  const save = async () => {
    setBusy(true); setErr(null); setDone(false);
    try { await api.changePassword(pw); setPw(''); setAgain(''); setDone(true); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Card>
      <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>Change password</Text>
      <Text style={{ color: C.soft, marginTop: 2, marginBottom: 12 }}>Use at least 8 characters.</Text>
      {err && <ErrorBanner text={err} />}
      {done && <SuccessBanner text="Password updated" />}
      <Field label="New password" secureTextEntry value={pw} onChangeText={setPw} autoComplete="new-password" />
      <Field label="Confirm new password" secureTextEntry value={again} onChangeText={setAgain} autoComplete="new-password"
        error={mismatch ? 'Passwords do not match' : undefined} />
      <Btn label="Update password" loading={busy} disabled={pw.length < 8 || pw !== again} onPress={save} />
    </Card>
  );
}
