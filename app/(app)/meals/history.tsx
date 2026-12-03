import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import { canManage } from '@/lib/permissions';
import { computeReportRange } from '@/lib/schoolMealsReports';
import type { ComprehensiveMealReport } from '@/lib/types';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Field, Row, Screen, SectionTitle, Sheet, SuccessBanner, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

export default function ServingHistory() {
  const { location, locations, user } = useAuth();
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);

  const [preset, setPreset] = useState<'today' | 'this_week' | 'this_month'>('today');
  const [branchId, setBranchId] = useState<number | null>(location?.id ?? null);
  const [report, setReport] = useState<ComprehensiveMealReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [revTarget, setRevTarget] = useState<{ id: number; name: string; tx: string } | null>(null);
  const [revReason, setRevReason] = useState('');
  const [reversing, setReversing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [from, to] = computeReportRange(preset);
      const res = await api.mealComprehensiveReport({ from, to, location: branchId });
      setReport(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [branchId, preset]);

  useEffect(() => { void load(); }, [load]);

  const confirmReverse = async () => {
    if (!revTarget || !revReason.trim()) return;
    setReversing(true);
    setErr('');
    try {
      await api.mealReverseServe(revTarget.id, revReason.trim());
      setMsg(`Reversed ${revTarget.tx} (${revTarget.name})`);
      setRevTarget(null);
      setRevReason('');
      void load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setReversing(false);
    }
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title sub="Completed meal transactions and supervisor reversal audit log">Serving History</Title>

        <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <Chip label="Today" active={preset === 'today'} onPress={() => setPreset('today')} />
          <Chip label="This week" active={preset === 'this_week'} onPress={() => setPreset('this_week')} />
          <Chip label="This month" active={preset === 'this_month'} onPress={() => setPreset('this_month')} />
          {manager && (
            <>
              <Chip label="All branches" active={branchId === null} onPress={() => setBranchId(null)} />
              {locations.map((l) => <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => setBranchId(l.id)} />)}
            </>
          )}
        </Row>

        {err ? <ErrorBanner text={err} onRetry={load} /> : null}
        {msg ? <SuccessBanner text={msg} /> : null}

        <SectionTitle>{loading ? 'Loading…' : `${report?.transactions.length ?? 0} completed transactions`}</SectionTitle>

        {!report || report.transactions.length === 0 ? (
          <Empty icon="time-outline" text="No serving transactions found in this period." />
        ) : (
          report.transactions.map((t) => (
            <Card key={t.id} style={{ marginBottom: 8 }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <View style={{ flex: 1, minWidth: 200 }}>
                  <Text style={{ fontWeight: '700', color: C.ink }}>{t.full_name} ({t.card_no})</Text>
                  <Text style={{ fontSize: 12, color: C.soft }}>
                    {t.tx_ref} · {t.serve_date} {t.served_at.slice(11, 16)} · {t.meal} · {t.location_name} · By {t.served_by_name}
                  </Text>
                </View>
                <Row style={{ gap: 6 }}>
                  <Badge label={t.meal} fg={C.ink} bg={C.mute} />
                  {manager && (
                    <Btn small kind="soft" label="Reverse" onPress={() => setRevTarget({ id: t.id, name: t.full_name, tx: t.tx_ref })} />
                  )}
                </Row>
              </Row>
            </Card>
          ))
        )}

        {report && report.reversed.length > 0 && (
          <>
            <SectionTitle>Reversed & Cancelled Transactions ({report.reversed.length})</SectionTitle>
            {report.reversed.map((r) => (
              <Card key={r.id} style={{ marginBottom: 8 }}>
                <Text style={{ fontWeight: '700', color: C.bad }}>{r.tx_ref} · {r.full_name} ({r.card_no})</Text>
                <Text style={{ fontSize: 12, color: C.soft }}>{r.serve_date} · {r.meal} · Reason: {r.reversal_reason || '—'}</Text>
              </Card>
            ))}
          </>
        )}
      </ScrollView>

      <Sheet visible={!!revTarget} onClose={() => setRevTarget(null)} title={`Reverse ${revTarget?.tx ?? ''}`}>
        <Text style={{ color: C.soft, marginBottom: 10 }}>
          Reversing {revTarget?.name}&apos;s serving removes it from net meal totals and records a permanent audit entry.
        </Text>
        <Field label="Reason for reversal *" value={revReason} onChangeText={setRevReason} placeholder="e.g. Wrong member selected" />
        <Btn label="Confirm Reversal" loading={reversing} disabled={!revReason.trim()} onPress={confirmReverse} />
      </Sheet>
    </Screen>
  );
}
