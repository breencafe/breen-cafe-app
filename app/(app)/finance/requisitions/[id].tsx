import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { ExceptionBadge, StatusBadge, UseBar, toneColors } from '@/components/finance/bits';
import { DocumentsCard } from '@/components/finance/DocumentsCard';
import { fin } from '@/lib/financeApi';
import type { BudgetPos, ReqDetail } from '@/lib/financeTypes';
import { DecisionButton, actionsFor } from '@/lib/financeUi';
import { confirmAction } from '@/lib/confirm';
import { ugx } from '@/lib/money';
import { dateTimeOf } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

const ACTION_LABEL: Record<string, string> = {
  submit: 'Submitted', review: 'Reviewed', verify: 'Verified', approve: 'Approved', reject: 'Rejected', return: 'Returned',
  hold: 'Put on hold', cancel: 'Cancelled', release: 'Resumed',
};
const KIND = { good: 'good', warn: 'accent', bad: 'danger', soft: 'soft' } as const;
const STEP_LABEL: Record<string, string> = { requester: 'Requester', operations: 'Operations', accountant: 'Accountant', manager: 'Manager', ceo: 'CEO', revision: 'Revision', cancel: 'Cancellation' };

export default function RequisitionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth(); const { me } = useFinanceAccess(); const router = useRouter();
  const [d, setD] = useState<ReqDetail | null>(null); const [budget, setBudget] = useState<BudgetPos | null>(null);
  const [comment, setComment] = useState(''); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    setErr(null);
    fin.get(id).then(setD).catch((e) => setErr(e.message));
    if (me?.allowed) fin.budget(id).then(setBudget).catch(() => setBudget(null));
  }, [id, me?.allowed]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!me || !user) return null;
  if (!d) return <Screen scroll>{err ? <ErrorBanner text={err} onRetry={load} /> : <Text style={{ color: C.soft }}>Loading…</Text>}</Screen>;

  const acts = actionsFor(d, me, user.id);
  const run = (p: Promise<unknown>, msg: string) => {
    setBusy(true); setErr(null); setOk(null);
    p.then(() => { setOk(msg); setComment(''); load(); }).catch((e) => setErr(e.message)).finally(() => setBusy(false));
  };
  const decide = (b: DecisionButton) => {
    if (b.needsComment && !comment.trim()) { setErr(b.id === 'approve' ? 'This request is outside its budget. Write your reason first.' : 'Write a comment first.'); return; }
    confirmAction(b.label, `${d.number}: ${d.purpose}\n\n${ugx(d.estimated_total)}${comment.trim() ? `\n\nYour comment: ${comment.trim()}` : ''}`,
      () => run(b.via === 'approve' ? fin.approve(d.id, b.id, comment) : fin.review(d.id, b.id, comment), `${b.label}: done`), b.label);
  };
  const avail = budget?.has_line ? (budget.budget ?? 0) - (budget.committed ?? 0) - (budget.spent ?? 0) : null;

  return (
    <Screen scroll>
      <Title sub={`${d.location_name}${d.department ? ` · ${d.department}` : ''}`}>{d.number}{d.revision > 1 ? ` (rev ${d.revision})` : ''}</Title>
      <Row style={{ gap: 6, marginBottom: 12, flexWrap: 'wrap' }}><StatusBadge status={d.status} />{d.budget_exception && <ExceptionBadge />}</Row>
      {err && <ErrorBanner text={err} />}
      {ok && <SuccessBanner text={ok} />}

      {d.budget_exception && (
        <Card style={{ marginBottom: 12, backgroundColor: C.badSoft }}>
          <Text style={{ color: C.bad, fontWeight: '800' }}>Budget exception</Text>
          <Text style={{ color: C.ink, marginTop: 2 }}>{d.budget_line_id ? 'This request is more than the budget left on its line.' : 'This request has no budget line.'} It needs an explicit CEO decision with a written reason.</Text>
        </Card>
      )}

      <Card style={{ marginBottom: 12 }}>
        <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{d.purpose}</Text>
        {!!d.justification && <Text style={{ color: C.soft, marginTop: 4 }}>{d.justification}</Text>}
        <View style={{ height: 8 }} />
        <KV k="Requested by" v={d.requester_name ?? 'Unknown'} /><KV k="Requisition date" v={d.requisition_date} />
        {d.required_by && <KV k="Needed by" v={d.required_by} />}
        {d.category && <KV k="Expense category" v={d.category} />}
        {d.supplier && <KV k="Preferred supplier" v={d.supplier} />}
      </Card>

      <Card style={{ marginBottom: 12 }}>
        <SectionTitle>Items</SectionTitle>
        {d.items.map((i) => (
          <View key={i.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ color: C.ink, fontWeight: '600' }}>{i.description}</Text>
            <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: C.soft }}>{i.quantity} × {ugx(i.unit_price)}</Text><Text style={{ color: C.ink, fontWeight: '700' }}>{ugx(i.line_total)}</Text></Row>
          </View>
        ))}
        <KV k="Estimated total" v={ugx(d.estimated_total)} bold />
      </Card>

      {me.allowed && budget && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Budget</SectionTitle>
          {budget.has_line ? (
            <>
              <UseBar used={budget.spent ?? 0} committed={budget.committed ?? 0} budget={budget.budget ?? 0} />
              <View style={{ height: 8 }} />
              <KV k="Budget" v={ugx(budget.budget)} /><KV k="Committed (approved, unpaid)" v={ugx(budget.committed)} /><KV k="Spent (completed)" v={ugx(budget.spent)} />
              <KV k="Available before this request" v={ugx(avail)} bold color={(avail ?? 0) < d.estimated_total ? C.bad : undefined} />
            </>
          ) : <Text style={{ color: C.soft }}>No budget line chosen for this request.</Text>}
        </Card>
      )}

      {/* actions for this person at this stage. The database re-checks every one. */}
      {(acts.decisions.length > 0 || acts.edit || acts.revise || acts.cancel) && (
        <Card style={{ marginBottom: 12 }}>
          <SectionTitle>Actions</SectionTitle>
          {acts.decisions.length > 0 && <Field label="Comment (required to return, reject, or approve over budget)" value={comment} onChangeText={setComment} multiline style={{ minHeight: 70 }} />}
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {acts.edit && <Btn kind="soft" icon="create" label="Edit" disabled={busy} onPress={() => router.navigate(`/finance/requisitions/new?id=${d.id}` as never)} />}
            {acts.submit && <Btn icon="send" label="Submit" loading={busy} onPress={() => confirmAction('Submit requisition?', `${d.number} goes to review. You cannot change it while it is being reviewed.`, () => run(fin.submit(d.id), 'Submitted'), 'Submit')} />}
            {acts.revise && <Btn kind="soft" icon="create" label="Change after approval" disabled={busy} onPress={() => router.navigate(`/finance/requisitions/new?id=${d.id}&revise=1` as never)} />}
            {acts.decisions.map((b) => <Btn key={b.id} kind={KIND[b.tone]} label={b.label} disabled={busy} onPress={() => decide(b)} />)}
            {acts.cancel && <Btn kind="danger" icon="close-circle" label="Cancel requisition" disabled={busy}
              onPress={() => confirmAction('Cancel requisition?', `${d.number} will be cancelled and cannot continue.`, () => run(fin.cancel(d.id, comment), 'Cancelled'), 'Cancel it')} />}
          </Row>
        </Card>
      )}

      <DocumentsCard
        entity="requisition"
        entityId={String(d.id)}
        locationId={d.location_id}
        canUpload={d.status === 'draft' || d.status === 'returned' || user?.role === 'owner' || user?.role === 'accountant'}
        title="Supporting attachments"
      />

      <Card>
        <SectionTitle>History</SectionTitle>
        {d.history.length === 0 && <Text style={{ color: C.soft }}>No decisions recorded yet.</Text>}
        {d.history.map((h) => {
          const bad = h.action === 'reject' ? 'bad' : h.action === 'return' || h.action === 'hold' ? 'warn' : h.action === 'approve' || h.action === 'verify' ? 'good' : 'info';
          const c = toneColors(bad);
          return (
            <View key={h.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Badge label={`${STEP_LABEL[h.step] ?? h.step}: ${ACTION_LABEL[h.action] ?? h.action}${h.entity === 'budget_exception' ? ' (budget exception)' : ''}`} fg={c.fg} bg={c.bg} />
                <Text style={{ color: C.faint, fontSize: 11 }}>{dateTimeOf(h.created_at)}</Text>
              </Row>
              <Text style={{ color: C.soft, marginTop: 4 }}>{h.actor ?? 'Unknown'}{h.comments ? `: ${h.comments}` : ''}</Text>
            </View>
          );
        })}
      </Card>
    </Screen>
  );
}
