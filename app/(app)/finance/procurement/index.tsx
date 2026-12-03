import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { PoRow, QueueRow, SupplierRow } from '@/lib/financeTypes';
import { PO_LABEL, poTone } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SearchField, Title } from '@/components/ui';
import { Pager, toneColors } from '@/components/finance/bits';

type Tab = 'queue' | 'orders' | 'suppliers';
const PO_GROUPS: { key: string; label: string; statuses: string[] | null }[] = [
  { key: 'open', label: 'Open', statuses: ['draft', 'issued', 'partially_received'] },
  { key: 'received', label: 'Received', statuses: ['received', 'closed'] },
  { key: 'cancelled', label: 'Cancelled', statuses: ['cancelled'] },
  { key: 'all', label: 'All', statuses: null },
];
const PAGE = 20;

export default function Procurement() {
  const { me } = useFinanceAccess(); const router = useRouter();
  const [tab, setTab] = useState<Tab>('queue');
  const [err, setErr] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueRow[] | null>(null);
  const [pos, setPos] = useState<PoRow[] | null>(null); const [poTotal, setPoTotal] = useState(0); const [poGroup, setPoGroup] = useState('open'); const [poOffset, setPoOffset] = useState(0);
  const [sup, setSup] = useState<SupplierRow[] | null>(null); const [q, setQ] = useState(''); const [search, setSearch] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearch(q), 300); return () => clearTimeout(t); }, [q]);

  const load = useCallback(() => {
    setErr(null);
    if (tab === 'queue') fin.queue().then((r) => setQueue(r.rows)).catch((e) => setErr(e.message));
    if (tab === 'orders') fin.poList({ statuses: PO_GROUPS.find((g) => g.key === poGroup)?.statuses ?? null, limit: PAGE, offset: poOffset }).then((r) => { setPos(r.rows); setPoTotal(r.total); }).catch((e) => setErr(e.message));
    if (tab === 'suppliers') fin.suppliers({ search, limit: 100 }).then((r) => setSup(r.rows)).catch((e) => setErr(e.message));
  }, [tab, poGroup, poOffset, search]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  const canSupplier = me.is_ceo || me.role === 'accountant' || me.grants.includes('procurement_officer');

  return (
    <Screen scroll>
      <Title sub="Approved requests, purchase orders and suppliers">Procurement</Title>
      <Row style={{ gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <Chip label="To buy" icon="cart" active={tab === 'queue'} onPress={() => setTab('queue')} />
        <Chip label="Purchase orders" icon="document-text" active={tab === 'orders'} onPress={() => setTab('orders')} />
        <Chip label="Suppliers" icon="people" active={tab === 'suppliers'} onPress={() => setTab('suppliers')} />
      </Row>
      {err && <ErrorBanner text={err} onRetry={load} />}

      {tab === 'queue' && (
        <>
          {queue && queue.length === 0 && <Card><Empty icon="cart-outline" text="No approved requisitions are waiting to be bought." /></Card>}
          {queue?.map((r) => (
            <Card key={r.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/procurement/requisition/${r.id}` as never)}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: C.brandDark }}>{r.number}</Text>
                  <Text style={{ color: C.ink, fontWeight: '600' }} numberOfLines={2}>{r.purpose}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{r.location_name}{r.required_by ? ` · needed by ${r.required_by}` : ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}><Text style={{ fontWeight: '800', color: C.ink }}>{ugx(r.estimated_total)}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{ugx(r.ordered_value)} ordered</Text></View>
              </Row>
              <Row style={{ marginTop: 8 }}><Badge label={r.items_left > 0 ? `${r.items_left} item${r.items_left === 1 ? '' : 's'} still to order` : 'Everything ordered'} fg={r.items_left > 0 ? C.warn : C.good} bg={r.items_left > 0 ? C.warnSoft : C.goodSoft} /></Row>
            </Card>
          ))}
        </>
      )}

      {tab === 'orders' && (
        <>
          <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>{PO_GROUPS.map((g) => <Chip key={g.key} label={g.label} active={poGroup === g.key} onPress={() => { setPoGroup(g.key); setPoOffset(0); }} />)}</Row>
          {pos && pos.length === 0 && <Card><Empty icon="document-text-outline" text="No purchase orders here." /></Card>}
          {pos?.map((p) => { const c = toneColors(poTone(p.status)); return (
            <Card key={p.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/procurement/po/${p.id}` as never)}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: C.brandDark }}>{p.number}</Text>
                  <Text style={{ color: C.ink, fontWeight: '600' }}>{p.supplier}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{p.location_name} · for {p.requisition_number}{p.expected_date ? ` · due ${p.expected_date}` : ''}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(p.total)}</Text>
              </Row>
              <Row style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                <Badge label={PO_LABEL[p.status]} fg={c.fg} bg={c.bg} />
                {(p.status === 'issued' || p.status === 'partially_received') && <Badge label={`${p.received_pct}% delivered`} fg={C.soft} bg={C.mute} />}
                {p.late && <Badge label="Delivery late" fg={C.bad} bg={C.badSoft} />}
              </Row>
            </Card>); })}
          <Pager total={poTotal} offset={poOffset} limit={PAGE} onChange={setPoOffset} />
        </>
      )}

      {tab === 'suppliers' && (
        <>
          <Row style={{ gap: 8, marginBottom: 10, alignItems: 'center' }}>
            <View style={{ flex: 1 }}><SearchField value={q} onChangeText={setQ} placeholder="Search suppliers" /></View>
            {canSupplier && <Btn small icon="add" label="Add" onPress={() => router.navigate('/finance/procurement/supplier' as never)} />}
          </Row>
          {sup && sup.length === 0 && <Card><Empty icon="people-outline" text="No suppliers yet." /></Card>}
          {sup?.map((s) => (
            <Card key={s.id} style={{ marginBottom: 8, opacity: s.active ? 1 : 0.6 }} onPress={canSupplier ? () => router.navigate(`/finance/procurement/supplier?id=${s.id}` as never) : undefined}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: C.ink }}>{s.name}{s.active ? '' : ' (inactive)'}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{[s.phone, s.email].filter(Boolean).join(' · ') || 'No contact details'} · {s.payment_terms_days}-day terms</Text>
                </View>
                {s.balance !== null && <View style={{ alignItems: 'flex-end' }}><Text style={{ fontWeight: '800', color: s.balance > 0 ? C.warn : C.ink }}>{ugx(s.balance)}</Text><Text style={{ color: C.soft, fontSize: 12 }}>{s.open_invoices} open</Text></View>}
              </Row>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
