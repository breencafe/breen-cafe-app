import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { canManage } from '@/lib/permissions';
import { C } from '@/lib/theme';
import type { Role, Settings, User } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { Avatar, Badge, Btn, Card, Chip, ErrorBanner, Field, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';
import { ChangePasswordCard } from '@/components/ChangePassword';
import { AppearanceCard } from '@/components/AppearanceCard';
import { UpdateCard } from '@/components/UpdateCard';
import { StaffNotifyCard } from '@/components/StaffNotifyCard';
import { BluetoothPrinterCard } from '@/components/BluetoothPrinterCard';
import { AppErrorsCard } from '@/components/AppErrorsCard';

const ROLES: Role[] = ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'accountant'];

export default function More() {
  const { user, settings, refreshSettings, signOut } = useAuth();
  const [form, setForm] = useState<Settings>(settings);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setForm(settings), [settings]);
  if (!user) return null;

  const flash = (m: string) => { setMsg(m); setErr(null); setTimeout(() => setMsg(null), 2500); };
  const fail = (e: unknown) => { setErr((e as Error).message); setMsg(null); };

  return (
    <Screen scroll>
      <Title sub="Your account, the cafe and your team">Settings</Title>
      <View style={{ maxWidth: 720, width: '100%' }}>
        {msg && <SuccessBanner text={msg} />}
        {err && <ErrorBanner text={err} />}

        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={user.name} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{user.name}</Text>
            <Text style={{ color: C.soft }}>{user.email}</Text>
            <View style={{ marginTop: 4 }}><Badge label={user.role[0].toUpperCase() + user.role.slice(1)} fg={C.brand} bg={C.brandSoft} /></View>
          </View>
          <Btn small kind="ghost" icon="log-out-outline" label="Sign out" onPress={() => signOut()} />
        </Card>

        <AppearanceCard />
        <UpdateCard />
        <StaffNotifyCard />
        <BluetoothPrinterCard />
        <ChangePasswordCard />

      {canManage(user.role) && (
        <Card>
          <SectionTitle>Cafe and receipt details</SectionTitle>
          <Field label="Cafe name" value={form.cafe_name} onChangeText={(t) => setForm({ ...form, cafe_name: t })} />
          <Field label="Tagline" value={form.cafe_tagline} onChangeText={(t) => setForm({ ...form, cafe_tagline: t })} />
          <Field label="Address" value={form.cafe_address} onChangeText={(t) => setForm({ ...form, cafe_address: t })} />
          <Field label="Phone" keyboardType="phone-pad" value={form.cafe_phone} onChangeText={(t) => setForm({ ...form, cafe_phone: t })} />
          <Field label="Receipt footer" value={form.receipt_footer} onChangeText={(t) => setForm({ ...form, receipt_footer: t })} />
          <Field label="Delivery fee (UGX), charged to every customer delivery" keyboardType="number-pad" value={form.delivery_fee ?? ''} onChangeText={(t) => setForm({ ...form, delivery_fee: t.replace(/[^0-9]/g, '') })} />
          <Btn label="Save details" onPress={async () => { try { await api.saveSettings(form); await refreshSettings(); flash('Saved'); } catch (e) { fail(e); } }} />
        </Card>
      )}

      {(user.role === 'owner' || user.role === 'manager') && <Staff onError={fail} onDone={flash} meId={user.id} isOwner={user.role === 'owner'} />}
      {user.role === 'owner' && <AppErrorsCard />}
      </View>
    </Screen>
  );
}

function Staff({ onError, onDone, meId, isOwner }: { onError: (e: unknown) => void; onDone: (m: string) => void; meId: string; isOwner: boolean }) {
  const { locations } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'cashier' as Role });
  const load = () => api.users().then(setUsers).catch(onError);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Card>
      <SectionTitle>Staff accounts</SectionTitle>
      {users.map((u) => (
        <View key={u.id} style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.line, opacity: u.active ? 1 : 0.5 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Avatar name={u.name} size={36} bg={C.brandSoft} fg={C.brandDark} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{u.name}{u.id === meId ? ' (you)' : ''}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{u.email}</Text>
            </View>
            {u.id !== meId && (isOwner || u.role !== 'owner' && u.role !== 'manager' && u.role !== 'accountant') && (
              <Btn small kind="ghost" label={u.active ? 'Deactivate' : 'Activate'}
                onPress={() => api.patchUser(u.id, { active: !u.active }).then(load).catch(onError)} />
            )}
          </Row>
          {u.id !== meId && u.role !== 'client' && (isOwner || u.role !== 'owner' && u.role !== 'manager' && u.role !== 'accountant') && (
            <Row style={{ flexWrap: 'wrap', marginTop: 10 }}>
              {(isOwner ? ROLES : ROLES.filter((x) => x !== 'owner' && x !== 'manager' && x !== 'accountant')).map((r) => (
                <Chip key={r} label={r[0].toUpperCase() + r.slice(1)} active={u.role === r}
                  onPress={() => { if (u.role !== r) api.patchUser(u.id, { role: r }).then(() => { onDone(`${u.name} is now ${r}`); return load(); }).catch(onError); }} />
              ))}
            </Row>
          )}
          {u.role !== 'client' && locations.length > 0 && (
            <Row style={{ flexWrap: 'wrap', marginTop: 8 }}>
              <Text style={{ color: C.soft, fontSize: 12 }}>Works at</Text>
              {locations.map((l) => (
                <Chip key={l.id} label={l.name} active={u.location_id === l.id}
                  onPress={() => { if (u.location_id !== l.id) api.patchUser(u.id, { location_id: l.id }).then(() => { onDone(`${u.name} now works at ${l.name}`); return load(); }).catch(onError); }} />
              ))}
            </Row>
          )}
          {(u.id === meId || u.role === 'client') && <View style={{ marginTop: 6 }}><Badge label={u.role[0].toUpperCase() + u.role.slice(1)} fg={C.brand} bg={C.brandSoft} /></View>}
        </View>
      ))}
      <Text style={{ fontWeight: '700', color: C.ink, marginTop: 18, marginBottom: 10, fontSize: 15 }}>Add a staff member</Text>
      <Field label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
      <Field label="Email" autoCapitalize="none" keyboardType="email-address" value={f.email} onChangeText={(t) => setF({ ...f, email: t })} />
      <Field label="Password (8+ characters)" secureTextEntry value={f.password} onChangeText={(t) => setF({ ...f, password: t })} />
      <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>{(isOwner ? ROLES : ROLES.filter((x) => x !== 'owner' && x !== 'manager' && x !== 'accountant')).map((r) => <Chip key={r} label={r} active={f.role === r} onPress={() => setF({ ...f, role: r })} />)}</Row>
      <Btn label="Create account" disabled={!f.name || !f.email || f.password.length < 8}
        onPress={() => api.addUser(f).then(() => { setF({ name: '', email: '', password: '', role: 'cashier' }); onDone('Account created'); return load(); }).catch(onError)} />
      <Text style={{ color: C.soft, fontSize: 12, marginTop: 8 }} onPress={() => Alert.alert('Roles', 'Owner (CEO): everything, approves payment & disbursement, manages Finance access.\nManager: below CEO & above Accountant — oversees all branches, onboards staff, final requisition approval.\nCashier: sell, take payments, small discounts.\nWaiter: take orders, get ready alerts.\nKitchen: kitchen display only.\nAccountant: Finance & Accounting across the entire cafe (all branches).')}>What can each role do?</Text>
    </Card>
  );
}