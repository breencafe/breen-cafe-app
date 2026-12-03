import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, Switch, Text, View } from 'react-native';
import { useAuth } from '@/context/Auth';
import { hiddenBranchNames } from '@/lib/branch';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import type { MenuItem } from '@/lib/types';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Field, KV, Row, Screen, SearchField, Sheet, Title, asInt, digits, useIsWide } from '@/components/ui';

export default function MenuManager() {
  const wide = useIsWide();
  const { data, error, refresh, setData } = usePolling(() => api.menu(), 0);
  const hiddenQ = usePolling(() => api.menuHidden(), 0);
  const { locations } = useAuth();
  const hiddenAt = (itemId: number) => (hiddenQ.data ?? []).filter((h) => h.menu_item_id === itemId).map((h) => h.location_id);
  const hiddenNames = (itemId: number) => hiddenBranchNames(itemId, hiddenQ.data ?? [], locations);
  const [edit, setEdit] = useState<Partial<MenuItem> | null>(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [flash, setFlash] = useState<string | null>(null);
  const cats = useMemo(() => Array.from(new Set((data ?? []).map((m) => m.category))), [data]);
  const shown = useMemo(() => (data ?? []).filter((m) =>
    (cat === 'All' || m.category === cat) && (!q || m.name.toLowerCase().includes(q.toLowerCase()))), [data, cat, q]);
  const shownCats = cats.filter((c) => shown.some((m) => m.category === c));
  const hidden = (data ?? []).filter((m) => !m.available).length;

  // flip availability straight from the list; roll back if the save fails
  const toggle = async (m: MenuItem) => {
    const before = data;
    setData((list) => (list ?? []).map((x) => (x.id === m.id ? { ...x, available: !m.available } : x)));
    try { await api.saveMenuItem(m.id, { available: !m.available }); setFlash(`${m.name} is now ${m.available ? 'hidden' : 'available'}`); setTimeout(() => setFlash(null), 2200); }
    catch { setData(before); setFlash('Could not update that item'); setTimeout(() => setFlash(null), 2500); }
  };

  return (
    <Screen>
      <Title sub={data ? `${data.length} items${hidden ? ` · ${hidden} hidden from the till` : ''}` : undefined}
        right={<Btn small icon="add" label="New item" onPress={() => setEdit({ available: true, emoji: '☕' })} />}>Menu</Title>
      {error && <ErrorBanner text={error} onRetry={() => refresh()} />}
      {flash && <Text style={{ color: C.brand, fontWeight: '700', marginBottom: 8 }}>{flash}</Text>}
      <SearchField value={q} onChangeText={setQ} placeholder="Search menu items" style={{ maxWidth: 520 }} />
      <View style={{ marginBottom: 6 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {['All', ...cats].map((c) => <Chip key={c} label={c} active={cat === c} onPress={() => setCat(c)} />)}
        </ScrollView>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {(data ?? []).length === 0 && <Empty text="No menu items yet" action={<Btn small icon="add" label="Add your first item" onPress={() => setEdit({ available: true, emoji: '☕' })} />} />}
        {data && data.length > 0 && shown.length === 0 && <Empty icon="search" text="No items match your search" />}
        {shownCats.map((c) => (
          <View key={c}>
            <Text style={{ fontWeight: '700', color: C.soft, marginTop: 14, marginBottom: 8, fontSize: 14 }}>{c}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {shown.filter((m) => m.category === c).map((m) => {
                const margin = m.price > 0 ? Math.round(((m.price - (m.cost ?? 0)) / m.price) * 100) : 0;
                return (
                  <View key={m.id} style={{ flexBasis: wide ? 320 : '100%', flexGrow: 1, maxWidth: wide ? 480 : undefined }}>
                    <Card onPress={() => setEdit(m)} style={[{ marginBottom: 0 }, !m.available ? { opacity: 0.6 } : null]}>
                      <Row style={{ alignItems: 'flex-start' }}>
                        <View style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                          <Text style={{ fontSize: 26 }}>{m.emoji}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text numberOfLines={1} style={{ fontWeight: '700', color: C.ink, fontSize: 16 }}>{m.name}</Text>
                          <Text style={{ fontWeight: '800', color: C.brand, marginTop: 2 }}>{ugx(m.price)}</Text>
                        </View>
                        <View style={{ alignItems: 'center' }}>
                          <Switch value={m.available} onValueChange={() => void toggle(m)} trackColor={{ true: C.brand, false: C.line }} accessibilityLabel={`${m.name} available`} />
                          <Text style={{ fontSize: 11, color: C.soft }}>{m.available ? 'On menu' : 'Hidden'}</Text>
                        </View>
                      </Row>
                      <Row style={{ marginTop: 10, flexWrap: 'wrap' }}>
                        <Badge label={`Cost ${ugx(m.cost ?? 0)} · ${margin}% margin`} fg={margin < 30 ? C.warn : C.soft} bg={margin < 30 ? C.warnSoft : C.mute} />
                        {hiddenAt(m.id).length > 0 && <Badge label={`Not at ${hiddenNames(m.id).join(', ')}`} fg={C.warn} bg={C.warnSoft} />}
                        {m.track_stock && <Badge label={m.stock < 1 ? 'Sold out' : `${m.stock} in stock`} fg={m.stock <= 3 ? C.bad : C.good} bg={m.stock <= 3 ? C.badSoft : C.goodSoft} />}
                      </Row>
                    </Card>
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
      <MenuForm item={edit} categories={cats} locations={locations} hiddenAt={edit?.id ? hiddenAt(edit.id) : []} onBranchChanged={() => { void hiddenQ.refresh(true); }} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void refresh(true); }} />
    </Screen>
  );
}

function MenuForm({ item, categories, locations, hiddenAt, onBranchChanged, onClose, onSaved }: { item: Partial<MenuItem> | null; categories: string[]; locations: { id: number; name: string }[]; hiddenAt: number[]; onBranchChanged: () => void; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', category: '', emoji: '☕', price: '', cost: '', description: '', available: true, track: false, stock: '' });
  const [key, setKey] = useState<unknown>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  if (item && key !== item) {
    setKey(item); setErr(null);
    setF({ name: item.name ?? '', category: item.category ?? '', emoji: item.emoji ?? '☕', price: item.price != null ? String(item.price) : '', cost: item.cost != null ? String(item.cost) : '',
      description: item.description ?? '', available: item.available ?? true, track: item.track_stock ?? false, stock: item.stock != null ? String(item.stock) : '' });
  }
  if (!item) return null;
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api.saveMenuItem(item.id ?? null, { name: f.name, category: f.category, emoji: f.emoji, price: asInt(f.price), cost: asInt(f.cost),
        description: f.description, available: f.available, track_stock: f.track, stock: asInt(f.stock) });
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = () => Alert.alert('Remove this item?', 'Items that were already sold are hidden instead of deleted so reports stay correct.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: async () => { try { await api.deleteMenuItem(item.id!); onSaved(); } catch (e) { setErr((e as Error).message); } } },
  ]);
  const margin = asInt(f.price) > 0 ? Math.round(((asInt(f.price) - asInt(f.cost)) / asInt(f.price)) * 100) : 0;
  return (
    <Sheet visible onClose={onClose} title={item.id ? 'Edit menu item' : 'New menu item'} tall
      footer={<>
        <Btn label="Save" loading={busy} disabled={!f.name.trim() || !f.category.trim() || !f.price} onPress={save} />
        {item.id ? <Btn kind="ghost" label="Remove item" onPress={remove} /> : null}
      </>}>
      {err && <ErrorBanner text={err} />}
      <Row>
        <Field style={{ width: 80 }} label="Emoji" value={f.emoji} onChangeText={(t) => setF({ ...f, emoji: t })} />
        <Field style={{ flex: 1 }} label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
      </Row>
      <Field label="Category" value={f.category} onChangeText={(t) => setF({ ...f, category: t })} />
      <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>{categories.map((c) => <Chip key={c} label={c} active={f.category === c} onPress={() => setF({ ...f, category: c })} />)}</Row>
      <Row>
        <Field style={{ flex: 1 }} label="Price (UGX)" keyboardType="number-pad" value={f.price} onChangeText={(t) => setF({ ...f, price: digits(t) })} />
        <Field style={{ flex: 1 }} label="Cost to make (UGX)" keyboardType="number-pad" value={f.cost} onChangeText={(t) => setF({ ...f, cost: digits(t) })} />
      </Row>
      {!!f.price && <KV k="Margin" v={`${margin}%  ·  ${ugx(asInt(f.price) - asInt(f.cost))} per sale`} />}
      <Field label="Description" value={f.description} onChangeText={(t) => setF({ ...f, description: t })} />
      <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>
        <Chip label={f.available ? 'Available ✓' : 'Hidden from POS'} active={f.available} onPress={() => setF({ ...f, available: !f.available })} />
        <Chip label={f.track ? 'Counting stock ✓' : 'Count stock'} active={f.track} onPress={() => setF({ ...f, track: !f.track })} />
      </Row>
      {item.id && locations.length > 1 && (
        <View style={{ marginBottom: 10 }}>
          <Text style={{ color: C.soft, fontWeight: '600', marginBottom: 6 }}>Sold at</Text>
          <Row style={{ flexWrap: 'wrap' }}>
            {locations.map((l) => {
              const sold = !hiddenAt.includes(l.id);
              return <Chip key={l.id} label={sold ? `${l.name} ✓` : `${l.name}: not sold`} active={sold}
                onPress={() => { api.setBranchSold(item.id as number, l.id, !sold).then(onBranchChanged).catch((e: Error) => setErr(e.message)); }} />;
            })}
          </Row>
        </View>
      )}
      {f.track && <Field label="Units in stock" keyboardType="number-pad" value={f.stock} onChangeText={(t) => setF({ ...f, stock: digits(t) })} />}
    </Sheet>
  );
}