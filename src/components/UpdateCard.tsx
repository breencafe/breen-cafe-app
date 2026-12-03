import React, { useState } from 'react';
import { Text } from 'react-native';
import Constants from 'expo-constants';
import { C } from '@/lib/theme';
import { checkAndApplyOtaUpdate } from '@/lib/updates';
import { Btn, Card, SectionTitle } from './ui';

/** Settings card: shows the app version and lets staff pull the latest over-the-air fix without reinstalling. */
export function UpdateCard() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const version = Constants.expoConfig?.version ?? '';

  const check = async () => {
    setBusy(true); setMsg(null);
    try { setMsg((await checkAndApplyOtaUpdate()).message); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <SectionTitle>App updates</SectionTitle>
      <Text style={{ color: C.soft, marginBottom: 10 }}>
        Version {version || 'unknown'}. Fixes are delivered over the air: the app also checks by itself each time it opens.
      </Text>
      <Btn small kind="soft" icon="cloud-download-outline" label={busy ? 'Checking…' : 'Check for updates'} loading={busy} disabled={busy} onPress={check} />
      {msg && <Text style={{ color: C.soft, marginTop: 10 }}>{msg}</Text>}
    </Card>
  );
}
