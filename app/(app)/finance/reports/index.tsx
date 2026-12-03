import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { ReportView } from '@/components/finance/ReportView';
import { saveCsv, toCsv } from '@/lib/csv';
import { exportAuditorPackXlsx } from '@/lib/xlsxEngine';
import { buildAuditorPack } from '@/lib/auditorPack';
import { saveBinaryFile } from '@/lib/saveBinary';
import { exportPdf } from '@/lib/exportPdf';
import { formatFinanceReportSummary, shareTextReport } from '@/lib/shareSummary';
import { fin } from '@/lib/financeApi';
import { apAgeingTable, arAgeingTable, balanceSheetTable, branchProfitTable, bvaTable, cashFlowTable, incomeStatementTable, monthlyTable, reportCsvRows, reportHtml, ReportTable } from '@/lib/financeReports';
import { PRESET_LABEL, RangePreset, isIsoDate, rangeFor } from '@/lib/financeUi';
import { ymd } from '@/lib/time';
import { C } from '@/lib/theme';
import { Btn, Chip, ErrorBanner, DateField, Field, Row, Screen, Title } from '@/components/ui';

type Kind = 'income' | 'balance' | 'cash' | 'ap' | 'ar' | 'budget' | 'branch' | 'monthly';
const REPORTS: { key: Kind; label: string; mode: 'range' | 'asat' | 'year' | 'branchRange'; slug: string }[] = [
  { key: 'income', label: 'Income statement', mode: 'range', slug: 'income-statement' }, { key: 'balance', label: 'Balance sheet', mode: 'asat', slug: 'balance-sheet' },
  { key: 'cash', label: 'Cash flow', mode: 'range', slug: 'cash-flow' }, { key: 'ap', label: 'Payables ageing', mode: 'asat', slug: 'payables-ageing' },
  { key: 'ar', label: 'Receivables ageing', mode: 'asat', slug: 'receivables-ageing' }, { key: 'budget', label: 'Budget vs actual', mode: 'year', slug: 'budget-vs-actual' },
  { key: 'branch', label: 'Branch profitability', mode: 'branchRange', slug: 'branch-profitability' }, { key: 'monthly', label: 'Monthly expenditure', mode: 'year', slug: 'monthly-expenditure' },
];
const PRESETS: RangePreset[] = ['month', 'prev_month', 'quarter', 'year', 'today', 'custom'];

export default function Reports() {
  const { locations, user } = useAuth(); const { me } = useFinanceAccess();
  const [kind, setKind] = useState<Kind>('income'); const [preset, setPreset] = useState<RangePreset>('month'); const [custom, setCustom] = useState({ from: '', to: '' });
  const [asAt, setAsAt] = useState(ymd(new Date())); const [year, setYear] = useState(String(new Date().getFullYear())); const [branch, setBranch] = useState<number | null>(null);
  const [table, setTable] = useState<ReportTable | null>(null); const [err, setErr] = useState<string | null>(null); const [loading, setLoading] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const meta = REPORTS.find((r) => r.key === kind)!;
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);
  const range = useMemo(() => rangeFor(preset, new Date(), custom), [preset, custom]);
  const branchLabel = branch === null ? 'All branches' : (locations.find((l) => l.id === branch)?.name ?? 'Branch');

  const load = useCallback(() => {
    setErr(null); setMsg(null);
    const yr = Number(year);
    const need = (ok: boolean, text: string) => { if (!ok) { setErr(text); setTable(null); } return ok; };
    let p: Promise<ReportTable> | null = null;
    if (meta.mode === 'range' || meta.mode === 'branchRange') {
      if (!need(!!range, 'Enter a valid start and end date.')) return;
      const { from, to } = range!;
      p = kind === 'income' ? fin.incomeStatement(from, to, branch).then((d) => incomeStatementTable(d, branchLabel))
        : kind === 'cash' ? fin.cashFlow(from, to, branch).then((d) => cashFlowTable(d, branchLabel)) : fin.branchProfit(from, to).then((d) => branchProfitTable(d.rows, d.from, d.to));
    } else if (meta.mode === 'asat') {
      if (!need(isIsoDate(asAt), 'Write the date as YYYY-MM-DD.')) return;
      p = kind === 'balance' ? fin.balanceSheet(asAt, branch).then((d) => balanceSheetTable(d, branchLabel))
        : kind === 'ap' ? fin.apAgeing(asAt, branch).then((d) => apAgeingTable(d, branchLabel)) : fin.arAgeing(asAt, branch).then((d) => arAgeingTable(d, branchLabel));
    } else {
      if (!need(Number.isInteger(yr) && yr >= 2000 && yr <= 2100, 'Enter a year such as 2026.')) return;
      p = kind === 'budget' ? fin.budgetVsActual(yr, branch).then((d) => bvaTable(d, yr, branchLabel)) : fin.monthlySpend(yr, branch).then((d) => monthlyTable(d, branchLabel));
    }
    setLoading(true);
    p.then(setTable).catch((e) => { setTable(null); setErr(e.message); }).finally(() => setLoading(false));
  }, [kind, meta.mode, range, asAt, year, branch, branchLabel]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  /** Ledger, journals, trial balance, statements, ageing and VAT for the period chosen above, in one workbook. */
  const exportPack = async () => {
    if (!range) { setErr('Choose a valid period first (for custom dates, write them as YYYY-MM-DD).'); return; }
    setLoading(true); setErr(null); setMsg(null);
    try {
      const { sheets, notes } = await buildAuditorPack(fin, { from: range.from, to: range.to, location: branch, branchLabel, preparedBy: user?.name ?? 'Finance', generatedAt: new Date().toLocaleString('en-GB') });
      const bytes = exportAuditorPackXlsx(sheets);
      await saveBinaryFile(`breen-auditor-pack-${range.from}-to-${range.to}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      setMsg(`Auditor Pack (.xlsx) ready: ${range.from} to ${range.to}, ${branchLabel}.${notes.length ? ' ' + notes.join(' ') : ''}`);
    } catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  };

  const csv = () => table && saveCsv(`breen-${meta.slug}-${ymd(new Date())}.csv`, toCsv(reportCsvRows(table))).then(() => setMsg('CSV ready')).catch((e) => setErr(e.message));
  const pdf = () => table && exportPdf(reportHtml(table, user?.name ?? 'Finance', new Date().toLocaleString('en-GB')), `${meta.slug}.pdf`).catch((e) => setErr(e.message));

  return (
    <Screen scroll>
      <Title right={<Btn small kind="soft" icon="briefcase-outline" label="Auditor Pack (.xlsx)" onPress={exportPack} loading={loading} />} sub="Every figure is read from posted journals in the general ledger. The Auditor Pack covers the period chosen below.">Financial reports</Title>
      <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>{REPORTS.map((r) => <Chip key={r.key} label={r.label} active={kind === r.key} onPress={() => { setKind(r.key); setTable(null); }} />)}</Row>
      {(meta.mode === 'range' || meta.mode === 'branchRange') && (
        <>
          <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>{PRESETS.map((p) => <Chip key={p} label={PRESET_LABEL[p]} active={preset === p} onPress={() => setPreset(p)} />)}</Row>
          {preset === 'custom' && <Row style={{ gap: 8 }}><View style={{ flex: 1 }}><DateField label="From" value={custom.from} onChangeText={(v) => setCustom((c) => ({ ...c, from: v }))} placeholder="2026-11-01" autoCapitalize="none" /></View><View style={{ flex: 1 }}><DateField label="To" value={custom.to} onChangeText={(v) => setCustom((c) => ({ ...c, to: v }))} placeholder="2026-11-30" autoCapitalize="none" /></View></Row>}
        </>
      )}
      {meta.mode === 'asat' && <DateField label="As at" value={asAt} onChangeText={setAsAt} autoCapitalize="none" />}
      {meta.mode === 'year' && <Field label="Financial year" value={year} onChangeText={setYear} keyboardType="number-pad" />}
      {meta.mode !== 'branchRange' && myBranches.length > 1 && (
        <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}><Chip label="All branches" active={branch === null} onPress={() => setBranch(null)} />{myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => setBranch(l.id)} />)}</Row>
      )}
      {err && <ErrorBanner text={err} onRetry={load} />}
      {loading && <Text style={{ color: C.soft, marginBottom: 8 }}>Working it out…</Text>}
      {table && (
        <>
          <Row style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}><Btn small kind="soft" icon="logo-whatsapp" label="WhatsApp" onPress={() => table && shareTextReport(table.title, formatFinanceReportSummary(table), true)} /><Btn small kind="soft" icon="share-social-outline" label="Share summary" onPress={() => table && shareTextReport(table.title, formatFinanceReportSummary(table))} /><Btn small kind="soft" icon="download-outline" label="Export CSV" onPress={csv} /><Btn small kind="soft" icon="print" label="PDF / print" onPress={pdf} /></Row>
          {msg && <Text style={{ color: C.good, marginBottom: 8 }}>{msg}</Text>}
          <ReportView t={table} />
        </>
      )}
    </Screen>
  );
}
