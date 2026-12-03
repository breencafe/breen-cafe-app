import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { FinanceGuard } from '@/components/finance/FinanceGuard';
import { ExceptionBadge, Pager, StatusBadge } from '@/components/finance/bits';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { ReqRow, VoucherRow } from '@/lib/financeTypes';
import { METHOD_LABEL } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Empty, ErrorBanner, Row, Screen, Segmented, Stat, Title } from '@/components/ui';

const PAGE = 20;
type ApprovalTab = 'requisitions' | 'vouchers';

export default function ApprovalCentre() {
  return <FinanceGuard area="approvals"><Body /></FinanceGuard>;
}

function Body() {
  const router = useRouter();
  const { me } = useFinanceAccess();
  const isCeo = !!me?.is_ceo;

  const [tab, setTab] = useState<ApprovalTab>('requisitions');
  const [rows, setRows] = useState<ReqRow[] | null>(null);
  const [vouchers, setVouchers] = useState<VoucherRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [vTotal, setVTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setErr(null);
    fin.list({ statuses: ['ceo_approval'], limit: PAGE, offset })
      .then((r) => { setRows(r.rows); setTotal(r.total); })
      .catch((e) => setErr(e.message));

    if (isCeo) {
      fin.vouchers({ statuses: ['pending_approval'], limit: PAGE, offset: 0 })
        .then((r) => { setVouchers(r.rows); setVTotal(r.total); })
        .catch(() => {});
    }
  }, [isCeo, offset]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const sorted = [...(rows ?? [])].sort((a, b) => Number(b.budget_exception) - Number(a.budget_exception) || a.created_at.localeCompare(b.created_at));
  const value = sorted.reduce((s, r) => s + r.estimated_total, 0);
  const exceptions = sorted.filter((r) => r.budget_exception).length;

  return (
    <Screen scroll>
      <Title sub="Final requisition approval (Manager below CEO). CEO approves payment & disbursement.">Approval centre</Title>

      {isCeo && (
        <View style={{ maxWidth: 420, marginBottom: 12 }}>
          <Segmented<ApprovalTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'requisitions', label: 'Requisitions', badge: total },
              { value: 'vouchers', label: 'Payment Vouchers', badge: vTotal },
            ]}
          />
        </View>
      )}

      {err && <ErrorBanner text={err} onRetry={load} />}

      {tab === 'requisitions' && (
        <>
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
            <View style={{ flex: 1 }}><Stat label="Waiting" value={String(total)} icon="hourglass" /></View>
            <View style={{ flex: 1 }}><Stat label="This page" value={ugx(value)} icon="cash" /></View>
            <View style={{ flex: 1 }}><Stat label="Budget exceptions" value={String(exceptions)} icon="alert-circle" color={exceptions > 0 ? C.bad : undefined} /></View>
          </View>
          {rows && rows.length === 0 && !err && <Card><Empty icon="checkmark-done-outline" text="No requisitions waiting for approval." /></Card>}
          {sorted.map((r) => (
            <Card key={r.id} style={{ marginBottom: 8, borderLeftWidth: r.budget_exception ? 4 : 0, borderLeftColor: C.bad }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: C.brandDark }}>{r.number}{r.revision > 1 ? ` · revised (rev ${r.revision})` : ''}</Text>
                  <Text style={{ color: C.ink, fontWeight: '600' }} numberOfLines={2}>{r.purpose}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{r.location_name} · {r.requester_name ?? 'Unknown'}{r.required_by ? ` · needed by ${r.required_by}` : ''}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(r.estimated_total)}</Text>
              </Row>
              <Row style={{ gap: 6, marginTop: 8, justifyContent: 'space-between' }}>
                <Row style={{ gap: 6 }}><StatusBadge status={r.status} />{r.budget_exception && <ExceptionBadge />}</Row>
                <Btn small icon="open-outline" label="Review and decide" onPress={() => router.navigate(`/finance/requisitions/${r.id}` as never)} />
              </Row>
            </Card>
          ))}
          <Pager total={total} offset={offset} limit={PAGE} onChange={setOffset} />
        </>
      )}

      {tab === 'vouchers' && isCeo && (
        <>
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
            <View style={{ flex: 1 }}><Stat label="Vouchers Awaiting CEO" value={String(vTotal)} icon="card" /></View>
            <View style={{ flex: 1 }}><Stat label="Total Value" value={ugx((vouchers ?? []).reduce((s, v) => s + v.amount, 0))} icon="cash" /></View>
          </View>
          {vouchers && vouchers.length === 0 && <Card><Empty icon="checkmark-done-outline" text="No payment vouchers waiting for CEO approval." /></Card>}
          {(vouchers ?? []).map((v) => (
            <Card key={v.id} style={{ marginBottom: 8 }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: C.brandDark }}>{v.voucher_number}</Text>
                  <Text style={{ color: C.ink, fontWeight: '600' }}>{v.supplier_name || 'Payee'}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{v.location_name} · {METHOD_LABEL[v.payment_method]} · Prepared by {v.prepared_by_name}</Text>
                </View>
                <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(v.amount)}</Text>
              </Row>
              <Row style={{ gap: 6, marginTop: 8, justifyContent: 'space-between' }}>
                <Badge label="Awaiting CEO" fg={C.warn} bg={C.warnSoft} />
                <Btn small icon="open-outline" label="Review & Approve Pay" onPress={() => router.navigate(`/finance/payments/${v.id}` as never)} />
              </Row>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
