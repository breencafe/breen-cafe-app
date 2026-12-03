import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import type { AccountRow } from '@/lib/financeTypes';
import { C } from '@/lib/theme';
import { Btn, Card, Field, Row } from '@/components/ui';

/** Pick a ledger account by typing part of its code or name. */
export function AccountPicker({ accounts, value, onChange, label = 'Account' }: { accounts: AccountRow[]; value: string | null; onChange: (id: string | null) => void; label?: string }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState('');
  const selected = accounts.find((a) => a.id === value) ?? null;
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    return accounts.filter((a) => a.active && a.is_postable && (!t || `${a.code} ${a.name}`.toLowerCase().includes(t))).slice(0, 8);
  }, [accounts, q]);
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', marginBottom: 4 }}>{label}</Text>
      <Row style={{ gap: 8, alignItems: 'center' }}>
        <Text style={{ flex: 1, color: selected ? C.ink : C.faint, fontWeight: selected ? '700' : '400' }} numberOfLines={1}>{selected ? `${selected.code}  ${selected.name}` : 'Not chosen'}</Text>
        <Btn small kind="soft" label={open ? 'Close' : selected ? 'Change' : 'Choose'} onPress={() => setOpen((o) => !o)} />
      </Row>
      {open && (
        <Card style={{ marginTop: 6 }}>
          <Field label="Search by code or name" value={q} onChangeText={setQ} autoCapitalize="none" />
          {hits.length === 0 && <Text style={{ color: C.soft }}>No matching account.</Text>}
          {hits.map((a) => (
            <Text key={a.id} onPress={() => { onChange(a.id); setOpen(false); setQ(''); }} style={{ paddingVertical: 8, color: C.brand, fontWeight: '700', borderTopWidth: 1, borderTopColor: C.line }}>{a.code}  {a.name}</Text>
          ))}
        </Card>
      )}
    </View>
  );
}
