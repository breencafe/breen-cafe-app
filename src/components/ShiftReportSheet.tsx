import React, { useState } from 'react';
import { Share, Text, View } from 'react-native';
import * as Print from 'expo-print';
import { saveCsv, toCsv } from '@/lib/csv';
import { METHOD_LABEL, ugx } from '@/lib/money';
import { shiftCsvRows, shiftReportHtml, shiftReportText, varianceLabel } from '@/lib/shiftReport';
import { C, R } from '@/lib/theme';
import { dateTimeOf } from '@/lib/time';
import type { CashReport } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { Badge, Btn, Card, ErrorBanner, KV, Row, SectionTitle, Sheet } from './ui';

export const varianceTone = (v: number | null) => (v == null || v === 0 ? { fg: C.good, bg: C.goodSoft } : v > 0 ? { fg: C.warn, bg: C.warnSoft } : { fg: C.bad, bg: C.badSoft });

/** The end-of-day (Z) report for one shift, with share, print and CSV export. */
export function ShiftReportSheet({ report, onClose }: { report: CashReport | null; onClose: () => void }) {
  const { settings } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const r = report;
  const run = (fn: () => Promise<unknown>) => { setErr(null); fn().catch((e: Error) => setErr(e.message)); };
  const tone = varianceTone(r?.variance ?? null);

  return (
    <Sheet visible={!!r} onClose={onClose} title={r ? `${r.location ? `${r.location} · ` : ''}${r.status === 'closed' ? 'End of day' : 'Shift'} #${r.id}` : ''}
      footer={r ? (
        <Row style={{ flexWrap: 'wrap' }}>
          <Btn small kind="soft" icon="share-outline" label="Share" onPress={() => run(() => Share.share({ message: shiftReportText(r, settings.cafe_name) }))} />
          <Btn small kind="soft" icon="print-outline" label="Print" onPress={() => run(() => Print.printAsync({ html: shiftReportHtml(r, settings.cafe_name) }))} />
          <Btn small kind="soft" icon="download-outline" label="CSV" onPress={() => run(() => saveCsv(`breen-shift-${r.id}.csv`, toCsv(shiftCsvRows(r))))} />
        </Row>
      ) : undefined}>
      {r && (
        <>
          {err && <ErrorBanner text={err} />}
          <Text style={{ color: C.soft, marginBottom: 12 }}>
            Opened {dateTimeOf(r.opened_at)} by {r.opened_by ?? '–'}{r.closed_at ? ` · closed ${dateTimeOf(r.closed_at)} by ${r.closed_by ?? '–'}` : ' · still open'}
          </Text>
          {r.counted_cash != null && (
            <View style={{ backgroundColor: tone.bg, borderRadius: R.lg, padding: 14, marginBottom: 12 }}>
              <Text style={{ color: tone.fg, fontWeight: '800', fontSize: 18 }}>{varianceLabel(r.variance)}</Text>
              <Text style={{ color: C.ink, marginTop: 2 }}>Counted {ugx(r.counted_cash)} · expected {ugx(r.expected_cash)}</Text>
              {r.note ? <Text style={{ color: C.soft, marginTop: 6 }}>Note: {r.note}</Text> : null}
            </View>
          )}
          <Card>
            <SectionTitle>Sales</SectionTitle>
            <KV k="Orders" v={String(r.orders)} /><KV k="Gross sales" v={ugx(r.gross_sales)} /><KV k="Discounts" v={ugx(r.discounts)} />
          </Card>
          <Card>
            <SectionTitle>Money collected</SectionTitle>
            {r.by_method.length === 0 ? <Text style={{ color: C.soft }}>No payments in this shift</Text> : r.by_method.map((m) => <KV key={m.method} k={`${METHOD_LABEL[m.method]} (${m.count})`} v={ugx(m.collected)} />)}
            {r.refunds_by_method.map((m) => <KV key={`r${m.method}`} k={`Refunded ${METHOD_LABEL[m.method]} (${m.count})`} v={`− ${ugx(m.amount)}`} color={C.bad} />)}
          </Card>
          <Card>
            <SectionTitle>Cash drawer</SectionTitle>
            <KV k="Opening float" v={ugx(r.opening_float)} />
            <KV k="+ Cash sales" v={ugx(r.cash_sales)} />
            <KV k="− Cash refunds" v={ugx(r.cash_refunds)} />
            <KV k="+ Pay-ins" v={ugx(r.pay_ins)} />
            <KV k="− Pay-outs" v={ugx(r.pay_outs)} />
            <KV k="Expected in drawer" v={ugx(r.expected_cash)} bold />
            {r.counted_cash != null && <KV k="Counted" v={ugx(r.counted_cash)} bold />}
          </Card>
          {r.movements.length > 0 && (
            <Card>
              <SectionTitle>Pay-ins and pay-outs</SectionTitle>
              {r.movements.map((m) => (
                <View key={m.id} style={{ paddingVertical: 6 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{m.reason}</Text>
                    <Badge label={`${m.kind === 'pay_in' ? '+' : '−'} ${ugx(m.amount)}`} fg={m.kind === 'pay_in' ? C.good : C.bad} bg={m.kind === 'pay_in' ? C.goodSoft : C.badSoft} />
                  </Row>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{m.by} · {dateTimeOf(m.at)}</Text>
                </View>
              ))}
            </Card>
          )}
        </>
      )}
    </Sheet>
  );
}
