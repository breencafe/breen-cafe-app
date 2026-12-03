import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { ReqRow } from '@/lib/financeTypes';
import { STATUS_GROUPS } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SearchField, Title } from '@/components/ui';
import { ExceptionBadge, Pager, StatusBadge } from '@/components/finance/bits';

const PAGE = 20;

export default function Requisitions() {
  const { locations } = useAuth();
  const { me } = useFinanceAccess();
  const router = useRouter();
  const [group, setGroup] = useState('all');
  const [branch, setBranch] = useState<number | null>(null);
  const [q, setQ] = useState(''); const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<ReqRow[] | null>(null); const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null); const [loading, setLoading] = useState(false);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);

  useEffect(() => { const t = setTimeout(() => { setSearch(q); setOffset(0); }, 300); return () => clearTimeout(t); }, [q]);
  const load = useCallback(() => {
    const statuses = STATUS_GROUPS.find((g) => g.key === group)?.statuses ?? null;
    setLoading(true); setErr(null);
    fin.list({ statuses, location: branch, search, limit: PAGE, offset })
      .then((r) => { setRows(r.rows); setTotal(r.total); }).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [group, branch, search, offset]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const canRaise = !!me?.grants.includes('requester');
  return (
    <Screen scroll>
      <Title sub={loading ? 'Updating…' : `${total} requisition${total === 1 ? '' : 's'}`}
        right={canRaise ? <Btn small icon="add" label="New" onPress={() => router.navigate('/finance/requisitions/new' as never)} /> : undefined}>Requisitions</Title>
      <SearchField value={q} onChangeText={setQ} placeholder="Search by number or purpose" style={{ marginBottom: 10 }} />
      <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {STATUS_GROUPS.map((g) => <Chip key={g.key} label={g.label} active={group === g.key} onPress={() => { setGroup(g.key); setOffset(0); }} />)}
      </Row>
      {myBranches.length > 1 && (
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <Chip label="All branches" active={branch === null} onPress={() => { setBranch(null); setOffset(0); }} />
          {myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => { setBranch(l.id); setOffset(0); }} />)}
        </Row>
      )}
      {err && <ErrorBanner text={err} onRetry={load} />}
      {rows && rows.length === 0 && !err && (
        <Card><Empty icon="document-text-outline" text={search || group !== 'all' ? 'No requisitions match these filters.' : 'No requisitions yet.'}
          action={canRaise ? <Btn label="Raise a requisition" icon="add" onPress={() => router.navigate('/finance/requisitions/new' as never)} /> : undefined} /></Card>
      )}
      {rows?.map((r) => (
        <Card key={r.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/requisitions/${r.id}` as never)}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', color: C.brandDark }}>{r.number}{r.revision > 1 ? ` · rev ${r.revision}` : ''}</Text>
              <Text style={{ color: C.ink, fontWeight: '600' }} numberOfLines={2}>{r.purpose}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{r.location_name}{r.department ? ` · ${r.department}` : ''} · {r.requester_name ?? 'Unknown'} · {r.requisition_date}</Text>
            </View>
            <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(r.estimated_total)}</Text>
          </Row>
          <Row style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}><StatusBadge status={r.status} />{r.budget_exception && <ExceptionBadge />}</Row>
        </Card>
      ))}
      <Pager total={total} offset={offset} limit={PAGE} onChange={setOffset} />
    </Screen>
  );
}
