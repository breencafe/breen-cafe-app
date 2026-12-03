import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import { exportPdf } from '@/lib/exportPdf';
import { saveBinaryFile } from '@/lib/saveBinary';
import {
  buildComprehensiveExcelReport,
  comprehensiveMealReportHtml,
  computeReportRange,
  ReportPreset,
} from '@/lib/schoolMealsReports';
import { Btn, Card, Chip, ErrorBanner, Row, Screen, SectionTitle, SuccessBanner, Title, useIsWide } from '@/components/ui';

const EXPORT_JOBS: { key: string; title: string; preset: ReportPreset; sub: string }[] = [
  { key: 'daily', title: 'Daily Serving Report', preset: 'today', sub: 'Today’s breakfast, lunch, class, department & transaction log' },
  { key: 'weekly', title: 'Weekly Serving Report', preset: 'this_week', sub: 'Week-to-date daily totals, student vs staff & branch comparison' },
  { key: 'monthly', title: 'Monthly Serving Report', preset: 'this_month', sub: 'Month-to-date daily/weekly breakdown & unserved members' },
  { key: 'ytd', title: 'Calendar Year-to-Date Report', preset: 'this_year', sub: 'Jan 1 to today across all branches and classes' },
  { key: 'academic_ytd', title: 'Academic Year-to-Date Report', preset: 'academic_ytd', sub: 'Academic year start (Feb) to today' },
];

export default function ExportCentre() {
  const { user, settings, locations } = useAuth();
  const wide = useIsWide();
  const [branchId, setBranchId] = useState<number | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const schoolName = settings.school_name || settings.cafe_name || 'Breen Cafe';
  const branchName = branchId ? (locations.find((l) => l.id === branchId)?.name ?? 'Branch') : 'All Branches';

  const runExport = async (job: typeof EXPORT_JOBS[number], format: 'pdf' | 'xlsx') => {
    setBusyKey(`${job.key}-${format}`);
    setErr('');
    setMsg('');
    try {
      const [from, to] = computeReportRange(job.preset, 2);
      const report = await api.mealComprehensiveReport({ from, to, location: branchId });
      if (format === 'pdf') {
        const html = comprehensiveMealReportHtml(report, {
          title: job.title,
          schoolName,
          branchName,
          generatedBy: user?.name || 'Staff',
          filtersSummary: `Scope: ${branchName}`,
          landscape: job.key === 'ytd' || job.key === 'academic_ytd',
        });
        await exportPdf(html, `breen-${job.key}-${from}.pdf`);
        setMsg(`Prepared ${job.title} PDF`);
      } else {
        const bytes = buildComprehensiveExcelReport(report, {
          schoolName,
          branchName,
          generatedBy: user?.name || 'Staff',
          reportTitle: job.title,
        });
        await saveBinaryFile(`breen-${job.key}-${from}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        setMsg(`Exported ${job.title} Excel workbook`);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title sub="Generate print-ready PDFs and multi-sheet Excel (.xlsx) reports with live formulas">
          PDF & Excel Export Centre
        </Title>

        <Card style={{ marginBottom: 14 }}>
          <SectionTitle>Branch Scope</SectionTitle>
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            <Chip label="All branches" active={branchId === null} onPress={() => setBranchId(null)} />
            {locations.map((l) => <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => setBranchId(l.id)} />)}
          </Row>
        </Card>

        {err ? <ErrorBanner text={err} /> : null}
        {msg ? <SuccessBanner text={msg} /> : null}

        {EXPORT_JOBS.map((job) => (
          <Card key={job.key} style={{ marginBottom: 10 }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 220 }}>
                <Text style={{ fontWeight: '700', fontSize: 15 }}>{job.title}</Text>
                <Text style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>{job.sub}</Text>
              </View>
              <Row style={{ gap: 8 }}>
                <Btn small kind="soft" icon="document-text" label="Export PDF" loading={busyKey === `${job.key}-pdf`} onPress={() => runExport(job, 'pdf')} />
                <Btn small icon="download" label="Export Excel" loading={busyKey === `${job.key}-xlsx`} onPress={() => runExport(job, 'xlsx')} />
              </Row>
            </Row>
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
}
