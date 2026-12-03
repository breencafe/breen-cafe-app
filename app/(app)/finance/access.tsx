import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, Text, View } from 'react-native';
import { useAuth } from '@/context/Auth';
import { FinanceGuard } from '@/components/finance/FinanceGuard';
import { api } from '@/lib/api';
import { fin } from '@/lib/financeApi';
import { confirmAction } from '@/lib/confirm';
import { C } from '@/lib/theme';
import type { FinanceAccessRow, FinanceGrant } from '@/lib/types';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

const GRANTS: { key: FinanceGrant; label: string; warn: string }[] = [
  { key: 'requester', label: 'Raise requisitions', warn: 'This employee will be able to raise and view expenditure requisitions for their assigned branch(es).' },
  { key: 'operations_reviewer', label: 'Operations reviewer', warn: 'This employee will be able to review requisitions for their assigned branch(es) before the accountant.' },
  { key: 'manager_approver', label: 'Manager (Final Requisition Approver)', warn: 'This employee (below CEO) will be the final approver for requisitions at their assigned branch(es).' },
  { key: 'procurement_officer', label: 'Procurement officer', warn: 'This employee will be able to manage purchase orders and deliveries for their assigned branch(es).' },
  { key: 'payment_operator', label: 'Payment operator', warn: 'This employee will be able to record CEO-approved payments for their assigned branch(es).' },
  { key: 'finance_access', label: 'Finance viewer', warn: 'This employee will be able to READ finance records for their assigned branch(es).' },
];

export default function FinanceAccessPage() {
  return <FinanceGuard ceoOnly><Body /></FinanceGuard>;
}

function Body() {
  const { user, locations } = useAuth();
  const [rows, setRows] = useState<FinanceAccessRow[] | null>(null);
  const [branchFilter, setBranchFilter] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [settings, setSettings] = useState<Record<string, string>>({});
  const loadSettings = useCallback(() => { fin.settings().then(setSettings).catch(() => {}); }, []);
  useEffect(loadSettings, [loadSettings]);
  const setPolicy = (key: string, value: string, what: string) =>
    confirmAction('Change policy?', what, () => run(fin.setSetting(key, value).then(loadSettings), 'Policy updated'));

  const load = useCallback(() => { setErr(null); api.financeListAccess().then(setRows).catch((e) => setErr(e.message)); }, []);
  useEffect(load, [load]);

  const run = (p: Promise<unknown>, msg: string) => {
    setBusy(true); setOk(null); setErr(null);
    p.then(() => { setOk(msg); load(); }).catch((e) => { setErr(e.message); if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(e.message); else Alert.alert('Could not update access', e.message); }).finally(() => setBusy(false));
  };

  const toggleGrant = (r: FinanceAccessRow, g: (typeof GRANTS)[number]) => {
    const has = r.grants.includes(g.key);
    const homeNote = !has && r.branches.length === 0 && r.home_location_name
      ? `\n\nTheir home branch (${r.home_location_name}) will also be enabled automatically.`
      : '';
    confirmAction(
      has ? 'Remove permission?' : 'Grant permission?',
      `${r.name}: ${g.label}.\n\n${has ? 'They lose this access immediately.' : g.warn}${homeNote}`,
      () => run(has ? api.financeRevokeRole(r.id, g.key) : api.financeGrantRole(r.id, g.key), `${r.name}: ${g.label} ${has ? 'removed' : 'granted'}`),
    );
  };

  const toggleBranch = (r: FinanceAccessRow, id: number, name: string) => {
    const has = r.branches.includes(id);
    const next = has ? r.branches.filter((b) => b !== id) : [...r.branches, id];
    confirmAction('Change branch access?', `${r.name} will ${has ? 'no longer see' : 'be able to act on'} finance records for ${name}.`,
      () => run(api.financeSetBranchAccess(r.id, next), `${r.name}: ${name} ${has ? 'removed' : 'added'}`));
  };

  const setAllBranches = (r: FinanceAccessRow) => {
    const allIds = locations.map((l) => l.id);
    confirmAction('Assign all branches?', `${r.name} will be able to act on finance records across all branches.`,
      () => run(api.financeSetBranchAccess(r.id, allIds), `${r.name}: all branches assigned`));
  };

  const filteredRows = rows?.filter((r) =>
    branchFilter === null ? true : r.role === 'owner' || r.role === 'accountant' || r.home_location_id === branchFilter || r.branches.includes(branchFilter)
  ) ?? null;

  return (
    <Screen scroll>
      <Title sub="Only the Owner/CEO can change this. Accountants cover the entire cafe; assign branch rights to specific branch employees below.">
        Finance access
      </Title>
      {err && <ErrorBanner text={err} onRetry={load} />}
      {ok && <SuccessBanner text={ok} />}

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Approval policy</SectionTitle>
        <Text style={{ color: C.soft, marginBottom: 6 }}>Operations review before the accountant</Text>
        <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          <Chip label="Required" active={settings.operations_review_required !== 'false'} onPress={() => setPolicy('operations_review_required', 'true', 'Every requisition will wait for an operations reviewer before the accountant.')} />
          <Chip label="Skipped" active={settings.operations_review_required === 'false'} onPress={() => setPolicy('operations_review_required', 'false', 'Requisitions will go straight to the accountant. Use this only if nobody holds the operations reviewer permission.')} />
        </Row>
        <Text style={{ color: C.soft, marginBottom: 6 }}>Requests outside their budget</Text>
        <Row style={{ gap: 6, flexWrap: 'wrap' }}>
          <Chip label="Flag for CEO decision" active={settings.budget_control !== 'off'} onPress={() => setPolicy('budget_control', 'flag', 'Over-budget and unbudgeted requests will need an explicit CEO decision with a reason.')} />
          <Chip label="Off" active={settings.budget_control === 'off'} onPress={() => setPolicy('budget_control', 'off', 'Budget limits will not be checked. This is not recommended.')} />
        </Row>
        <Text style={{ color: C.soft, marginTop: 12, marginBottom: 6 }}>Evidence before a payment is recorded as paid</Text>
        <Row style={{ gap: 6, flexWrap: 'wrap' }}>
          <Chip label="Receipt or slip required" active={settings.payment_evidence_required !== 'false'} onPress={() => setPolicy('payment_evidence_required', 'true', 'A payment cannot be recorded as paid until a receipt, bank slip or mobile money message is attached.')} />
          <Chip label="Optional" active={settings.payment_evidence_required === 'false'} onPress={() => setPolicy('payment_evidence_required', 'false', 'Payments can be recorded without attached evidence. This is not recommended.')} />
        </Row>
      </Card>

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Filter employees by branch</SectionTitle>
        <Row style={{ flexWrap: 'wrap', gap: 6 }}>
          <Chip label="All employees" active={branchFilter === null} onPress={() => setBranchFilter(null)} />
          {locations.map((l) => (
            <Chip key={l.id} label={l.name} active={branchFilter === l.id} onPress={() => setBranchFilter(l.id)} />
          ))}
        </Row>
      </Card>

      {!filteredRows && !err && <Text style={{ color: C.soft }}>Loading…</Text>}
      {filteredRows && filteredRows.length === 0 && <Empty icon="people-outline" text="No staff accounts match this branch filter." />}
      {filteredRows?.map((r) => {
        const isOwner = r.role === 'owner';
        const isMgr = r.role === 'manager';
        const isAcc = r.role === 'accountant';
        const me = r.id === user?.id;
        return (
          <Card key={r.id} style={{ marginBottom: 12, opacity: busy ? 0.7 : 1 }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>{r.name}{me ? ' (you)' : ''}</Text>
                <Text style={{ color: C.soft, fontSize: 12 }}>
                  {r.email}{r.home_location_name ? ` · Home branch: ${r.home_location_name}` : ''}
                </Text>
              </View>
              <Badge label={isOwner ? 'Owner / CEO' : r.role[0].toUpperCase() + r.role.slice(1)} fg={C.brand} bg={C.brandSoft} />
            </Row>

            {isOwner ? (
              <Text style={{ color: C.soft, marginTop: 8 }}>Entire cafe (all branches) and holds final CEO approval authority.</Text>
            ) : isMgr ? (
              <Text style={{ color: C.soft, marginTop: 8 }}>Entire cafe (all branches) — below CEO &amp; above Accountant; final requisition approver across all branches.</Text>
            ) : isAcc ? (
              <Text style={{ color: C.soft, marginTop: 8 }}>Entire cafe (all branches) — full Finance & Accounting access across every branch.</Text>
            ) : (
              <>
                <SectionTitle right={<Btn small kind="soft" label="All branches" onPress={() => setAllBranches(r)} />}>
                  Branches this employee may act on
                </SectionTitle>
                <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                  {locations.map((l) => (
                    <Chip key={l.id} label={l.name} active={r.branches.includes(l.id)} onPress={() => toggleBranch(r, l.id, l.name)} />
                  ))}
                </Row>
                <View style={{ height: 10 }} />
                <SectionTitle>Finance rights (requisitions, payments & procurement)</SectionTitle>
                <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                  {GRANTS.map((g) => (
                    <Chip key={g.key} label={g.label} active={r.grants.includes(g.key)} onPress={() => toggleGrant(r, g)} />
                  ))}
                </Row>
              </>
            )}
          </Card>
        );
      })}
    </Screen>
  );
}
