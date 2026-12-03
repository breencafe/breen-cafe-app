import React from 'react';
import { Text, View } from 'react-native';
import { C } from '@/lib/theme';
import { STATUS_LABEL, Tone, statusTone } from '@/lib/financeUi';
import type { ReqStatus } from '@/lib/financeTypes';
import { Badge, Btn, Row } from '@/components/ui';

export function toneColors(t: Tone): { fg: string; bg: string } {
  switch (t) {
    case 'good': return { fg: C.good, bg: C.goodSoft };
    case 'bad': return { fg: C.bad, bg: C.badSoft };
    case 'warn': return { fg: C.warn, bg: C.warnSoft };
    case 'info': return { fg: C.info, bg: C.infoSoft };
    default: return { fg: C.soft, bg: C.mute };
  }
}
export function StatusBadge({ status }: { status: ReqStatus }) {
  const { fg, bg } = toneColors(statusTone(status));
  return <Badge label={STATUS_LABEL[status]} fg={fg} bg={bg} />;
}
export const ExceptionBadge = () => <Badge label="Budget exception" fg={C.bad} bg={C.badSoft} />;

export function Pager({ total, offset, limit, onChange }: { total: number; offset: number; limit: number; onChange: (offset: number) => void }) {
  if (total <= limit) return null;
  const from = offset + 1; const to = Math.min(offset + limit, total);
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
      <Btn small kind="soft" label="Previous" icon="chevron-back" disabled={offset === 0} onPress={() => onChange(Math.max(0, offset - limit))} />
      <Text style={{ color: C.soft }}>{from}-{to} of {total}</Text>
      <Btn small kind="soft" label="Next" icon="chevron-forward" disabled={offset + limit >= total} onPress={() => onChange(offset + limit)} />
    </Row>
  );
}

/** Horizontal bar: used + committed over budget. Turns red past 100%. */
export function UseBar({ used, committed, budget }: { used: number; committed: number; budget: number }) {
  const usedPct = budget > 0 ? Math.min(100, (used / budget) * 100) : 0;
  const comPct = budget > 0 ? Math.min(100 - usedPct, (committed / budget) * 100) : 0;
  const over = budget > 0 && used + committed > budget;
  return (
    <View style={{ height: 10, borderRadius: 5, backgroundColor: C.mute, overflow: 'hidden', flexDirection: 'row' }}>
      <View style={{ width: `${usedPct}%`, backgroundColor: over ? C.bad : C.brand }} />
      <View style={{ width: `${comPct}%`, backgroundColor: over ? C.warn : C.accent }} />
    </View>
  );
}

export const Grid = ({ children, wide }: { children: React.ReactNode; wide: boolean }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
    {React.Children.map(children, (c) => <View style={{ width: wide ? '24%' : '48.5%', flexGrow: 1 }}>{c}</View>)}
  </View>
);
