import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { InvoiceRow } from '@/lib/financeTypes';
import { INVOICE_LABEL, MATCH_LABEL, invoiceTone, matchTone, overdueText } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SearchField, Title } from '@/components/ui';
import { Pager, toneColors } from '@/components/finance/bits';

const GROUPS: { key: string; label: string; statuses: string[] | null; overdue?: boolean }[] = [
  { key: 'all', label: 'All', statuses: null },
  { key: 'check', label: 'To check', statuses: ['registered', 'disputed'] },
  { key: 'pay', label: 'To pay', statuses: ['verified', 'partially_paid'] },
  { key: 'overdue', label: 'Overdue', statuses: null, overdue: true },
  { key: 'paid', label: 'Paid', statuses: ['paid'] },
];
const PAGE = 20;

export default function Invoices() {
  const { locations } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const [group, setGroup] = useState('all'); const [branch, setBranch] = useState<number | null>(null);
  const [q, setQ] = useState(''); const [search, setSearch] = useState(''); const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<InvoiceRow[] | null>(null); const [total, setTotal] = useState(0); const [err, setErr] = useState<string | null>(null);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  useEffect(() => { const t = setTimeout(() => { setSearch(q); setOffset(0); }, 300); return () => clearTimeout(t); }, [q]);

  const load = useCallback(() => {
    const g = GROUPS.find((x) => x.key === group)!; setErr(null);
    fin.invoices({ statuses: g.statuses, overdue: !!g.overdue, location: branch, search, limit: PAGE, offset }).then((r) => { setRows(r.rows); setTotal(r.total); }).catch((e) => setErr(e.message));
  }, [group, branch, search, offset]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const isAcc = me?.role === 'accountant';

  return (
    <Screen scroll>
      <Title sub={`${total} invoice${total === 1 ? '' : 's'}`} right={isAcc ? <Btn small icon="add" label="Register" onPress={() => router.navigate('/finance/invoices/new' as never)} /> : undefined}>Supplier invoices</Title>
      <SearchField value={q} onChangeText={setQ} placeholder="Search invoice number or supplier" style={{ marginBottom: 10 }} />
      <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>{GROUPS.map((g) => <Chip key={g.key} label={g.label} active={group === g.key} onPress={() => { setGroup(g.key); setOffset(0); }} />)}</Row>
      {myBranches.length > 1 && (
        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <Chip label="All branches" active={branch === null} onPress={() => { setBranch(null); setOffset(0); }} />
          {myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => { setBranch(l.id); setOffset(0); }} />)}
        </Row>
      )}
      {err && <ErrorBanner text={err} onRetry={load} />}
      {rows && rows.length === 0 && !err && <Card><Empty icon="receipt-outline" text="No invoices match." action={isAcc ? <Btn label="Register an invoice" icon="add" onPress={() => router.navigate('/finance/invoices/new' as never)} /> : undefined} /></Card>}
      {rows?.map((i) => { const s = toneColors(invoiceTone(i.status)); const m = toneColors(matchTone(i.match_status)); return (
        <Card key={i.id} style={{ marginBottom: 8 }} onPress={() => router.navigate(`/finance/invoices/${i.id}` as never)}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', color: C.brandDark }}>{i.invoice_number}</Text>
              <Text style={{ color: C.ink, fontWeight: '600' }}>{i.supplier}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{i.location_name}{i.po_number ? ` · ${i.po_number}` : ' · no order linked'} · due {i.due_date}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}><Text style={{ fontWeight: '800', color: C.ink }}>{ugx(i.balance)}</Text><Text style={{ color: C.soft, fontSize: 12 }}>of {ugx(i.total)}</Text></View>
          </Row>
          <Row style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <Badge label={INVOICE_LABEL[i.status]} fg={s.fg} bg={s.bg} />
            {i.status !== 'paid' && i.status !== 'cancelled' && <Badge label={MATCH_LABEL[i.match_status]} fg={m.fg} bg={m.bg} />}
            {i.overdue_days > 0 && <Badge label={overdueText(i.overdue_days)} fg={C.bad} bg={C.badSoft} />}
          </Row>
        </Card>); })}
      <Pager total={total} offset={offset} limit={PAGE} onChange={setOffset} />
    </Screen>
  );
}
