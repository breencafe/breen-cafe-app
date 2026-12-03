import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Pager } from '@/components/finance/bits';
import { fin } from '@/lib/financeApi';
import type { AuditRow } from '@/lib/financeTypes';
import { AUDIT_ENTITY_LABEL, AUDIT_FILTERS, auditLines, isIsoDate } from '@/lib/financeUi';
import { dateTimeOf } from '@/lib/time';
import { C } from '@/lib/theme';
import { Badge, Card, Chip, Empty, ErrorBanner, DateField, Field, Row, Screen, SearchField, Title } from '@/components/ui';

const PAGE = 25;
const ACTION = { insert: { label: 'Created', fg: C.good, bg: C.goodSoft }, update: { label: 'Changed', fg: C.info, bg: C.infoSoft }, delete: { label: 'Removed', fg: C.bad, bg: C.badSoft } } as Record<string, { label: string; fg: string; bg: string }>;

export default function Audit() {
  const [group, setGroup] = useState('all'); const [q, setQ] = useState(''); const [search, setSearch] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<AuditRow[] | null>(null); const [total, setTotal] = useState(0); const [open, setOpen] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => { setSearch(q); setOffset(0); }, 300); return () => clearTimeout(t); }, [q]);
  const load = useCallback(() => {
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) { setErr('Write dates as YYYY-MM-DD.'); return; }
    setErr(null);
    fin.audit({ entities: AUDIT_FILTERS.find((g) => g.key === group)?.entities ?? null, from: from || null, to: to || null, search, limit: PAGE, offset }).then((r) => { setRows(r.rows); setTotal(r.total); }).catch((e) => setErr(e.message));
  }, [group, from, to, search, offset]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen scroll>
      <Title sub={`${total} record${total === 1 ? '' : 's'} · nobody can edit or delete this trail`}>Audit trail</Title>
      <SearchField value={q} onChangeText={setQ} placeholder="Search by record, action or person" style={{ marginBottom: 10 }} />
      <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>{AUDIT_FILTERS.map((g) => <Chip key={g.key} label={g.label} active={group === g.key} onPress={() => { setGroup(g.key); setOffset(0); }} />)}</Row>
      <Row style={{ gap: 8 }}><View style={{ flex: 1 }}><DateField label="From" value={from} onChangeText={(v) => { setFrom(v); setOffset(0); }} placeholder="2026-11-01" autoCapitalize="none" /></View><View style={{ flex: 1 }}><DateField label="To" value={to} onChangeText={(v) => { setTo(v); setOffset(0); }} placeholder="2026-11-30" autoCapitalize="none" /></View></Row>
      {err && <ErrorBanner text={err} onRetry={load} />}
      {rows && rows.length === 0 && !err && <Card><Empty icon="shield-checkmark-outline" text="No audit records match." /></Card>}
      {rows?.map((r) => { const a = ACTION[r.action] ?? { label: r.action, fg: C.soft, bg: C.mute }; const lines = auditLines(r); return (
        <Card key={r.id} style={{ marginBottom: 8 }} onPress={() => setOpen(open === r.id ? null : r.id)}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>{AUDIT_ENTITY_LABEL[r.entity] ?? r.entity}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{r.user_name ?? 'System'}{r.branch ? ` · ${r.branch}` : ''} · {dateTimeOf(r.at)}</Text>
              {r.action === 'update' && r.changed.length > 0 && <Text style={{ color: C.soft, fontSize: 12 }}>Changed: {r.changed.slice(0, 4).join(', ')}{r.changed.length > 4 ? '…' : ''}</Text>}
            </View>
            <Badge label={a.label} fg={a.fg} bg={a.bg} />
          </Row>
          {open === r.id && (
            <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: C.line }}>
              <Text style={{ color: C.faint, fontSize: 11, marginBottom: 4 }}>Record {r.record_id || '(none)'}</Text>
              {lines.length === 0 ? <Text style={{ color: C.soft }}>No field details recorded.</Text> : lines.map((l, i) => <Text key={i} style={{ color: C.ink, fontSize: 12 }}>{l}</Text>)}
            </View>)}
        </Card>); })}
      <Pager total={total} offset={offset} limit={PAGE} onChange={setOffset} />
    </Screen>
  );
}
