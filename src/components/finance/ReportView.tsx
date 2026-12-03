import React, { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import type { ReportTable } from '@/lib/financeReports';
import { exportFinanceReportXlsx } from '@/lib/xlsxEngine';
import { saveBinaryFile } from '@/lib/saveBinary';
import { C } from '@/lib/theme';
import { Btn, Card, Row } from '@/components/ui';

/** Draws any report table with 1-click native Excel (.xlsx) export. */
export function ReportView({ t }: { t: ReportTable }) {
  const [busy, setBusy] = useState(false);
  const wide = t.columns.length > 3;
  const first = wide ? 190 : 230;
  const other = t.columns.length > 8 ? 78 : 104;
  const w = (i: number) => (i === 0 ? first : other);

  const downloadXlsx = async () => {
    setBusy(true);
    try {
      const bytes = exportFinanceReportXlsx(t);
      const slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'finance-report';
      await saveBinaryFile(`${slug}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } catch (e) {
      Alert.alert('Excel export failed', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginBottom: 12, padding: 0, overflow: 'hidden' }}>
      <Row style={{ padding: 14, paddingBottom: 6, justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '800', fontSize: 17, color: C.brandDark }}>{t.title}</Text>
          <Text style={{ color: C.soft, fontSize: 12, marginTop: 2 }}>{t.subtitle}</Text>
        </View>
        <Btn small kind="ghost" icon="grid-outline" label="Excel (.xlsx)" loading={busy} onPress={() => void downloadXlsx()} />
      </Row>
      <ScrollView horizontal showsHorizontalScrollIndicator={wide}>
        <View>
          <View style={{ flexDirection: 'row', backgroundColor: C.brand }}>
            {t.columns.map((c, i) => <Text key={i} style={{ width: w(i), paddingVertical: 8, paddingHorizontal: 10, color: '#fff', fontWeight: '700', textAlign: i === 0 ? 'left' : 'right' }}>{c}</Text>)}
          </View>
          {t.rows.map((r, ri) => (
            <View key={ri} style={{ flexDirection: 'row', backgroundColor: r.kind === 'section' ? C.brandSoft : r.kind === 'total' ? C.card : undefined, borderTopWidth: r.kind === 'total' ? 2 : r.kind === 'subtotal' ? 1 : 0, borderTopColor: r.kind === 'total' ? C.brand : C.line }}>
              {r.cells.map((c, i) => (
                <Text key={i} numberOfLines={2} style={{ width: w(i), paddingVertical: 6, paddingHorizontal: 10, paddingLeft: i === 0 && r.kind === 'line' ? 18 : 10, textAlign: i === 0 ? 'left' : 'right',
                  fontWeight: r.kind === 'line' ? '400' : '800', color: c.startsWith('(') && i > 0 ? C.bad : C.ink }}>{c}</Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      <View style={{ padding: 14, paddingTop: 8 }}>{t.notes.map((n, i) => <Text key={i} style={{ color: C.faint, fontSize: 11, marginTop: 2 }}>{n}</Text>)}</View>
    </Card>
  );
}
