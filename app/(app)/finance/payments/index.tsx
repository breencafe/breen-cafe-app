import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { VoucherRow } from '@/lib/financeTypes';
import { METHOD_LABEL, VOUCHER_LABEL, voucherTone } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SearchField, Title } from '@/components/ui';
import { Pager, toneColors } from '@/components/finance/bits';

const GROUPS: { key: string; label: string; statuses: string[] | null }[] = [
  { key: 'all', label: 'All', statuses: null },
  { key: 'ceo', label: 'Awaiting CEO', statuses: ['pending_approval'] },
  { key: 'pay', label: 'To pay', statuses: ['approved'] },
  { key: 'paid', label: 'Paid', statuses: ['executed'] },
  { key: 'other', label: 'Failed or stopped', statuses: ['failed', 'rejected', 'cancelled'] },
];
const PAGE = 20;

export default function Payments() {
  const { locations } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const [group, setGroup] = useState('all'); const [branch, setBranch] = useState<number | null>(null);
  const [q, setQ] = useState(''); const [search, setSearch] = useState(''); const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<VoucherRow[] | null>(null); const [total, setTotal] = useState(0); const [err, setErr] = useState<string | null>(null);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  useEffect(() => { const t = setTimeout(() => { setSearch(q); setOffset(0); }, 300); return () => clearTimeout(t); }, [q]);
  const load = useCallback(() => {
    setErr(null);
    fin.vouchers({ statuses: GROUPS.find((g) => g.key === group)?.statuses ?? null, location: branch, search, limit: PAGE, offset }).then((r) => { setRows(r.rows); setTotal(r.total); }).catch((e) => setErr(e.message));
  }, [group, branch, search, offset]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!me) return null;
  const finance = !!me.allowed;
  // payment operators only ever see approved, paid and failed vouchers (the database filters the rest)
  const groups = finance ? GROUPS : GROUPS.filter((g) => ['all', 'pay', 'paid'].includes(g.key));

  return (
    <Screen scroll>
      <Title sub={`${total} voucher${total === 1 ? '' : 's'}`} right={finance && me.role === 'accountant' ? <Btn small kind="soft" icon="wallet" label="Accounts" onPress={() => router.navigate('/finance/payments/accounts' as never)} /> : undefined}>Payments</Title>
      <SearchField value={q} onChangeText={setQ} placeholder="Search voucher, supplier or invoice" style={{ marginBottom: 10 }} />
      <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>{groups.map((g) => <Chip key={g.key} label={g.label} active={group === g.key} onPress={() => { setGroup(g.key); setOffset(0); }} />)}</Row>
      {myBranches.length > 1 && (
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <Chip label="All branches" active={branch === null} onPress={() => { setBranch(null); setOffset(0); }} />
          {myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => { setBranch(l.id); setOffset(0); }} />)}
        </Row>
      )}
      {err && <ErrorBanner text={err} onRetry={load} />}
      {rows && rows.length === 0 && !err && <Card><Empty icon="card-outline" text={finance ? 'No payment vouchers yet. Prepare one from a verified invoice.' : 'No approved payments are waiting.'} /></Card>}
      {rows?.map((v) => { const c = toneColors(voucherTone(v.status)); return (
        <Card key={v.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/payments/${v.id}` as never)}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', color: C.brandDark }}>{v.number}</Text>
              <Text style={{ color: C.ink, fontWeight: '600' }}>{v.beneficiary}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{v.location_name} · {METHOD_LABEL[v.method]}{v.invoice_number ? ` · invoice ${v.invoice_number}` : ''}</Text>
            </View>
            <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(v.amount)}</Text>
          </Row>
          <Row style={{ marginTop: 8 }}><Badge label={VOUCHER_LABEL[v.status]} fg={c.fg} bg={c.bg} /></Row>
        </Card>); })}
      <Pager total={total} offset={offset} limit={PAGE} onChange={setOffset} />
    </Screen>
  );
}
