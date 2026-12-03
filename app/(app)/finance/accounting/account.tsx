import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { fin } from '@/lib/financeApi';
import type { AccountType } from '@/lib/financeTypes';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABEL } from '@/lib/financeUi';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, ErrorBanner, Field, Row, Screen, Title } from '@/components/ui';

export default function AccountForm() {
  const { id } = useLocalSearchParams<{ id?: string }>(); const router = useRouter();
  const [code, setCode] = useState(''); const [name, setName] = useState(''); const [type, setType] = useState<AccountType>('operating_expense'); const [cat, setCat] = useState('');
  const [postable, setPostable] = useState(true); const [active, setActive] = useState(true); const [parent, setParent] = useState<string | null>(null);
  const [system, setSystem] = useState(false); const [used, setUsed] = useState(false); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    fin.accounts('', true).then((r) => { const a = r.find((x) => x.id === id); if (!a) { setErr('Account not found'); return; }
      setCode(a.code); setName(a.name); setType(a.account_type); setCat(a.category); setPostable(a.is_postable); setActive(a.active); setParent(a.parent_id); setSystem(a.system); setUsed(a.has_postings); }).catch((e) => setErr(e.message));
  }, [id]);
  const save = async () => {
    if (!code.trim() || !name.trim()) { setErr('Enter a code and a name.'); return; }
    setBusy(true); setErr(null);
    try { await fin.saveAccount({ id: id ?? null, code, name, account_type: type, category: cat, parent_id: parent, is_postable: postable, active }); router.back(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save'); } finally { setBusy(false); }
  };
  return (
    <Screen scroll>
      <Title sub={system ? 'This account is used by automatic posting: its type cannot change and it cannot be switched off.' : undefined}>{id ? 'Edit account' : 'New account'}</Title>
      {err && <ErrorBanner text={err} />}
      <Card style={{ marginBottom: 12 }}>
        <Field label="Code (2 to 12 letters, digits, dots or dashes)" value={code} onChangeText={setCode} autoCapitalize="characters" />
        <Field label="Name" value={name} onChangeText={setName} />
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Type{used ? ' (fixed: it has postings)' : ''}</Text>
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>{ACCOUNT_TYPES.map((t) => <Chip key={t} label={ACCOUNT_TYPE_LABEL[t]} active={type === t} onPress={() => { if (!used && !system) setType(t); }} />)}</Row>
        <Field label="Category (optional)" value={cat} onChangeText={setCat} />
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Can journals post to it?</Text>
        <Row style={{ gap: 6, marginBottom: 12 }}><Chip label="Yes" active={postable} onPress={() => setPostable(true)} /><Chip label="No, it is a heading" active={!postable} onPress={() => setPostable(false)} /></Row>
        {!!id && !system && (<><Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>Status</Text><Row style={{ gap: 6 }}><Chip label="In use" active={active} onPress={() => setActive(true)} /><Chip label="Switched off" active={!active} onPress={() => setActive(false)} /></Row></>)}
      </Card>
      <Row style={{ gap: 8, marginBottom: 24 }}><Btn icon="save" label="Save account" loading={busy} onPress={save} /><Btn kind="ghost" label="Cancel" disabled={busy} onPress={() => router.back()} /></Row>
    </Screen>
  );
}
