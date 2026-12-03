import React, { useMemo, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { dateTimeOf } from '@/lib/time';
import type { InventoryItem, Purchase, Supplier } from '@/lib/types';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Field, KV, Row, Screen, SearchField, Segmented, Sheet, Stat, Title, asInt, digits } from '@/components/ui';
import { ScrollView } from 'react-native';
import { LowStockCard } from '@/components/LowStockCard';

type Tab = 'inventory' | 'suppliers' | 'purchases';
const num = (v: string) => { const n = Number(v.replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : 0; };

export default function Stock() {
  const [tab, setTab] = useState<Tab>('inventory');
  const [q, setQ] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const inv = usePolling(() => api.inventory(), 20000);
  const sup = usePolling(() => api.suppliers(), 20000);
  const pur = usePolling(() => api.purchases(), 20000);
  const refreshAll = () => { void inv.refresh(true); void sup.refresh(true); void pur.refresh(true); };

  const [editInv, setEditInv] = useState<Partial<InventoryItem> | null>(null);
  const [count, setCount] = useState<InventoryItem | null>(null);
  const [editSup, setEditSup] = useState<Partial<Supplier> | null>(null);
  const [newPurchase, setNewPurchase] = useState(false);
  const [payFor, setPayFor] = useState<Purchase | null>(null);

  const lowCount = (inv.data ?? []).filter((i) => i.low).length;
  const stockValue = (inv.data ?? []).reduce((a, i) => a + i.current * i.cost_per_unit, 0);
  const owedTotal = (sup.data ?? []).reduce((a, x) => a + x.owed, 0);
  const matches = (name: string) => !q || name.toLowerCase().includes(q.toLowerCase());
  const invShown = useMemo(() => (inv.data ?? []).filter((i) => matches(i.name) && (!lowOnly || i.low)), [inv.data, q, lowOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const err = inv.error || sup.error || pur.error;

  return (
    <Screen>
      <Title right={<Btn small icon="add" label={tab === 'inventory' ? 'Item' : tab === 'suppliers' ? 'Supplier' : 'Purchase'}
        onPress={() => tab === 'inventory' ? setEditInv({}) : tab === 'suppliers' ? setEditSup({}) : setNewPurchase(true)} />}>Stock</Title>
      <Segmented<Tab> value={tab} onChange={setTab}
        options={[{ value: 'inventory', label: 'Inventory', badge: lowCount }, { value: 'suppliers', label: 'Suppliers' }, { value: 'purchases', label: 'Purchases' }]} />
      {err && <ErrorBanner text={err} onRetry={refreshAll} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <Stat icon="cube" label="Stock value" value={ugx(stockValue)} sub={`${(inv.data ?? []).length} items`} />
        <Stat icon="warning" label="Running low" value={String(lowCount)} color={lowCount > 0 ? C.bad : C.ink} sub={lowCount > 0 ? 'at or below minimum' : 'all stocked'} />
        <Stat icon="wallet" label="Owed to suppliers" value={ugx(owedTotal)} color={owedTotal > 0 ? C.bad : C.ink} />
      </View>
      <LowStockCard />
      {tab === 'inventory' && (
        <Row style={{ alignItems: 'flex-start' }}>
          <SearchField style={{ flex: 1, maxWidth: 480 }} value={q} onChangeText={setQ} placeholder="Search inventory" />
          <Chip label="Low stock only" icon="warning" tone={lowOnly ? undefined : 'warn'} active={lowOnly} onPress={() => setLowOnly((v) => !v)} />
        </Row>
      )}
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {tab === 'inventory' && ((inv.data ?? []).length === 0 ? <Empty text="No inventory items yet" /> : invShown.length === 0 ? <Empty icon="search" text="Nothing matches that search" /> : invShown.map((i) => (
          <Card key={i.id} onPress={() => setEditInv(i)} style={i.low ? { borderColor: C.bad } : undefined}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16, flex: 1 }}>{i.name}</Text>
              <Text style={{ fontWeight: '800', fontSize: 16, color: i.low ? C.bad : C.ink }}>{i.current} {i.unit}</Text>
            </Row>
            <Text style={{ color: C.soft, marginTop: 2 }}>Min {i.min_quantity} {i.unit} · {ugx(i.cost_per_unit)}/{i.unit}{i.supplier_name ? ` · ${i.supplier_name}` : ''}</Text>
            <Row style={{ marginTop: 8 }}>
              {i.low && <Badge label="Low stock" fg={C.bad} bg={C.badSoft} />}
              <Chip label="Stock count" onPress={() => setCount(i)} />
            </Row>
          </Card>
        )))}

        {tab === 'suppliers' && ((sup.data ?? []).length === 0 ? <Empty text="No suppliers yet" /> : (sup.data ?? []).map((s) => (
          <Card key={s.id} onPress={() => setEditSup(s)}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{s.name}</Text>
              {s.owed > 0 && <Badge label={`Owed ${ugx(s.owed)}`} fg={C.bad} bg={C.badSoft} />}
            </Row>
            {!!s.phone && <Text style={{ color: C.soft, marginTop: 2 }}>{s.phone}</Text>}
            {!!s.notes && <Text style={{ color: C.soft }}>{s.notes}</Text>}
          </Card>
        )))}

        {tab === 'purchases' && ((pur.data ?? []).length === 0 ? <Empty text="No supplier purchases recorded" /> : (pur.data ?? []).map((p) => (
          <Card key={p.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', color: C.ink, flex: 1 }}>{p.supplier_name ?? 'No supplier'}</Text>
              <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(p.total)}</Text>
            </Row>
            <Text style={{ color: C.soft }}>{dateTimeOf(p.created_at)}</Text>
            <Text style={{ color: C.ink, marginVertical: 4 }}>{p.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</Text>
            {p.owed > 0
              ? <Row style={{ justifyContent: 'space-between' }}><Badge label={`Owed ${ugx(p.owed)}`} fg={C.bad} bg={C.badSoft} /><Btn small kind="soft" label="Record payment" onPress={() => setPayFor(p)} /></Row>
              : <Badge label="Paid in full" fg={C.good} bg={C.goodSoft} />}
          </Card>
        )))}
      </ScrollView>

      <InventoryForm item={editInv} suppliers={sup.data ?? []} onClose={() => setEditInv(null)} onSaved={() => { setEditInv(null); refreshAll(); }} />
      <CountSheet item={count} onClose={() => setCount(null)} onSaved={() => { setCount(null); refreshAll(); }} />
      <SupplierForm sup={editSup} onClose={() => setEditSup(null)} onSaved={() => { setEditSup(null); refreshAll(); }} />
      <PurchaseForm visible={newPurchase} inventory={inv.data ?? []} suppliers={sup.data ?? []} onClose={() => setNewPurchase(false)} onSaved={() => { setNewPurchase(false); refreshAll(); }} />
      <PayPurchase purchase={payFor} onClose={() => setPayFor(null)} onSaved={() => { setPayFor(null); refreshAll(); }} />
    </Screen>
  );
}

function useSave(onSaved: () => void) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); onSaved(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, err, run, setErr };
}

function InventoryForm({ item, suppliers, onClose, onSaved }: { item: Partial<InventoryItem> | null; suppliers: Supplier[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', unit: 'pcs', current: '', min: '', cost: '', supplier: null as number | null });
  const [key, setKey] = useState<unknown>(null);
  if (item && key !== item) { setKey(item); setF({ name: item.name ?? '', unit: item.unit ?? 'pcs', current: item.current != null ? String(item.current) : '', min: item.min_quantity != null ? String(item.min_quantity) : '', cost: item.cost_per_unit != null ? String(item.cost_per_unit) : '', supplier: item.supplier_id ?? null }); }
  const { busy, err, run } = useSave(onSaved);
  if (!item) return null;
  const isNew = !item.id;
  return (
    <Sheet visible onClose={onClose} title={isNew ? 'New inventory item' : 'Edit item'}
      footer={<Btn label="Save" loading={busy} disabled={!f.name.trim()} onPress={() => run(() => api.saveInventory(item.id ?? null, {
        name: f.name, unit: f.unit, min_quantity: num(f.min), cost_per_unit: asInt(f.cost), supplier_id: f.supplier,
        ...(isNew ? { current: num(f.current) } : {}) }))} />}>
      {err && <ErrorBanner text={err} />}
      <Field label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
      <Row>
        <Field style={{ flex: 1 }} label="Unit" value={f.unit} onChangeText={(t) => setF({ ...f, unit: t })} placeholder="kg, L, pcs" />
        {isNew && <Field style={{ flex: 1 }} label="In stock" keyboardType="decimal-pad" value={f.current} onChangeText={(t) => setF({ ...f, current: t })} />}
        <Field style={{ flex: 1 }} label="Minimum" keyboardType="decimal-pad" value={f.min} onChangeText={(t) => setF({ ...f, min: t })} />
      </Row>
      <Field label="Cost per unit (UGX)" keyboardType="number-pad" value={f.cost} onChangeText={(t) => setF({ ...f, cost: digits(t) })} />
      <Text style={{ fontSize: 13, fontWeight: '600', color: C.soft, marginBottom: 6 }}>Usual supplier</Text>
      <Row style={{ flexWrap: 'wrap' }}>
        <Chip label="None" active={f.supplier == null} onPress={() => setF({ ...f, supplier: null })} />
        {suppliers.map((s) => <Chip key={s.id} label={s.name} active={f.supplier === s.id} onPress={() => setF({ ...f, supplier: s.id })} />)}
      </Row>
      {!isNew && <Text style={{ color: C.soft, marginTop: 12, fontSize: 12 }}>To change the quantity, use “Stock count” or record a purchase.</Text>}
    </Sheet>
  );
}

function CountSheet({ item, onClose, onSaved }: { item: InventoryItem | null; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(''); const [key, setKey] = useState<unknown>(null);
  if (item && key !== item) { setKey(item); setV(String(item.current)); }
  const { busy, err, run } = useSave(onSaved);
  if (!item) return null;
  return (
    <Sheet visible onClose={onClose} title={`Stock count · ${item.name}`}
      footer={<Btn label="Update quantity" loading={busy} onPress={() => run(() => api.countInventory(item.id, num(v)))} />}>
      {err && <ErrorBanner text={err} />}
      <Text style={{ color: C.soft, marginBottom: 8 }}>System says {item.current} {item.unit}. Enter what you actually counted (use this for wastage or spillage too).</Text>
      <Field label={`Counted (${item.unit})`} keyboardType="decimal-pad" value={v} onChangeText={setV} />
    </Sheet>
  );
}

function SupplierForm({ sup, onClose, onSaved }: { sup: Partial<Supplier> | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', phone: '', notes: '' }); const [key, setKey] = useState<unknown>(null);
  if (sup && key !== sup) { setKey(sup); setF({ name: sup.name ?? '', phone: sup.phone ?? '', notes: sup.notes ?? '' }); }
  const { busy, err, run } = useSave(onSaved);
  if (!sup) return null;
  return (
    <Sheet visible onClose={onClose} title={sup.id ? 'Edit supplier' : 'New supplier'}
      footer={<Btn label="Save" loading={busy} disabled={!f.name.trim()} onPress={() => run(() => api.saveSupplier(sup.id ?? null, f))} />}>
      {err && <ErrorBanner text={err} />}
      <Field label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
      <Field label="Phone" keyboardType="phone-pad" value={f.phone} onChangeText={(t) => setF({ ...f, phone: t })} />
      <Field label="Notes" value={f.notes} onChangeText={(t) => setF({ ...f, notes: t })} multiline />
    </Sheet>
  );
}

interface PLine { inventory_id: number; name: string; unit: string; qty: string; cost: string }
function PurchaseForm({ visible, inventory, suppliers, onClose, onSaved }: { visible: boolean; inventory: InventoryItem[]; suppliers: Supplier[]; onClose: () => void; onSaved: () => void }) {
  const [supplier, setSupplier] = useState<number | null>(null);
  const [lines, setLines] = useState<PLine[]>([]);
  const [paid, setPaid] = useState('');
  const [note, setNote] = useState('');
  const { busy, err, run } = useSave(() => { setLines([]); setPaid(''); setNote(''); setSupplier(null); onSaved(); });
  const total = lines.reduce((s, l) => s + Math.round(num(l.qty) * asInt(l.cost)), 0);
  const upd = (id: number, patch: Partial<PLine>) => setLines(lines.map((l) => (l.inventory_id === id ? { ...l, ...patch } : l)));
  const valid = lines.length > 0 && lines.every((l) => num(l.qty) > 0) && asInt(paid) <= total;
  if (!visible) return null;
  return (
    <Sheet visible onClose={onClose} title="Record purchase" tall
      footer={<Btn kind="good" label={`Save purchase · ${ugx(total)}`} loading={busy} disabled={!valid} onPress={() => run(() => api.addPurchase({
        supplier_id: supplier, paid: asInt(paid), note, items: lines.map((l) => ({ inventory_id: l.inventory_id, quantity: num(l.qty), unit_cost: asInt(l.cost) })) }))} />}>
      {err && <ErrorBanner text={err} />}
      <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>SUPPLIER</Text>
      <Row style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        <Chip label="None" active={supplier == null} onPress={() => setSupplier(null)} />
        {suppliers.map((s) => <Chip key={s.id} label={s.name} active={supplier === s.id} onPress={() => setSupplier(s.id)} />)}
      </Row>
      <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>WHAT DID YOU BUY? (tap to add)</Text>
      <Row style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {inventory.filter((i) => !lines.some((l) => l.inventory_id === i.id)).map((i) => (
          <Chip key={i.id} icon="add" label={i.name} onPress={() => setLines([...lines, { inventory_id: i.id, name: i.name, unit: i.unit, qty: '', cost: String(i.cost_per_unit) }])} />
        ))}
      </Row>
      {lines.map((l) => (
        <View key={l.inventory_id} style={{ backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.line, padding: 10, marginBottom: 8 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{l.name}</Text>
            <Text onPress={() => setLines(lines.filter((x) => x.inventory_id !== l.inventory_id))} style={{ color: C.bad, fontWeight: '700' }}>Remove</Text>
          </Row>
          <Row>
            <Field style={{ flex: 1, marginBottom: 0 }} label={`Qty (${l.unit})`} keyboardType="decimal-pad" value={l.qty} onChangeText={(t) => upd(l.inventory_id, { qty: t })} />
            <Field style={{ flex: 1, marginBottom: 0 }} label="Unit cost (UGX)" keyboardType="number-pad" value={l.cost} onChangeText={(t) => upd(l.inventory_id, { cost: digits(t) })} />
          </Row>
        </View>
      ))}
      <Field label="Paid now (UGX)" keyboardType="number-pad" value={paid} onChangeText={(t) => setPaid(digits(t))} placeholder="0 = on credit" />
      <KV k="Total" v={ugx(total)} bold />
      {total - asInt(paid) > 0 && <KV k="Will be owed to supplier" v={ugx(total - asInt(paid))} color={C.bad} />}
      <Field style={{ marginTop: 10 }} label="Note" value={note} onChangeText={setNote} />
    </Sheet>
  );
}

function PayPurchase({ purchase, onClose, onSaved }: { purchase: Purchase | null; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(''); const [key, setKey] = useState<unknown>(null);
  if (purchase && key !== purchase) { setKey(purchase); setV(String(purchase.owed)); }
  const { busy, err, run } = useSave(onSaved);
  if (!purchase) return null;
  return (
    <Sheet visible onClose={onClose} title="Pay supplier"
      footer={<Btn kind="good" label={`Record ${ugx(asInt(v))}`} loading={busy} disabled={!asInt(v) || asInt(v) > purchase.owed}
        onPress={() => run(() => api.payPurchase(purchase.id, asInt(v)).then(() => Alert.alert('Saved')))} />}>
      {err && <ErrorBanner text={err} />}
      <Text style={{ color: C.soft, marginBottom: 8 }}>{purchase.supplier_name ?? 'Supplier'} is still owed {ugx(purchase.owed)}.</Text>
      <Field label="Amount (UGX)" keyboardType="number-pad" value={v} onChangeText={(t) => setV(digits(t))} />
    </Sheet>
  );
}