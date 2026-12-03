import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import { exportPdf } from '@/lib/exportPdf';
import { formatMealReportSummary, shareTextReport } from '@/lib/shareSummary';
import { saveBinaryFile } from '@/lib/saveBinary';
import {
  buildComprehensiveExcelReport,
  comprehensiveMealReportHtml,
  computeReportRange,
  reconcileReport,
  REPORT_PRESETS,
  ReportPreset,
} from '@/lib/schoolMealsReports';
import type { ComprehensiveMealReport, HolderType, MealClass, MealDepartment, MemberStatus } from '@/lib/types';
import { Badge, Btn, Card, Chip, ErrorBanner, DateField, Field, Row, Screen, SectionTitle, Segmented, Stat, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

type ReportView = 'dashboard' | 'daily' | 'weekly' | 'monthly' | 'ytd' | 'academic_ytd';

export default function SchoolMealsReports() {
  const { user, settings, locations } = useAuth();
  const wide = useIsWide();

  const [view, setView] = useState<ReportView>('dashboard');
  const [preset, setPreset] = useState<ReportPreset>('this_month');
  const [academicStartMonth, setAcademicStartMonth] = useState(2);
  const [from, setFrom] = useState(() => computeReportRange('this_month')[0]);
  const [to, setTo] = useState(() => computeReportRange('this_month')[1]);
  const [branchId, setBranchId] = useState<number | null>(null);
  const [holderType, setHolderType] = useState<HolderType | ''>('');
  const [className, setClassName] = useState('');
  const [department, setDepartment] = useState('');
  const [meal, setMeal] = useState('');
  const [status, setStatus] = useState<MemberStatus | ''>('');

  const [classes, setClasses] = useState<MealClass[]>([]);
  const [departments, setDepartments] = useState<MealDepartment[]>([]);
  const [report, setReport] = useState<ComprehensiveMealReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    Promise.all([api.mealClasses(), api.mealDepartments()])
      .then(([c, d]) => { setClasses(c); setDepartments(d); })
      .catch(() => {});
  }, []);

  const applyView = (v: ReportView) => {
    setView(v);
    if (v === 'daily') { const [f, t] = computeReportRange('today'); setPreset('today'); setFrom(f); setTo(t); }
    else if (v === 'weekly') { const [f, t] = computeReportRange('this_week'); setPreset('this_week'); setFrom(f); setTo(t); }
    else if (v === 'monthly') { const [f, t] = computeReportRange('this_month'); setPreset('this_month'); setFrom(f); setTo(t); }
    else if (v === 'ytd') { const [f, t] = computeReportRange('this_year'); setPreset('this_year'); setFrom(f); setTo(t); }
    else if (v === 'academic_ytd') { const [f, t] = computeReportRange('academic_ytd', academicStartMonth); setPreset('academic_ytd'); setFrom(f); setTo(t); }
  };

  const applyPreset = (p: ReportPreset) => {
    setPreset(p);
    if (p !== 'custom') {
      const [f, t] = computeReportRange(p, academicStartMonth);
      setFrom(f);
      setTo(t);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await api.mealComprehensiveReport({
        from,
        to,
        location: branchId,
        holderType: holderType || null,
        className: className || null,
        department: department || null,
        meal: meal || null,
        status: status || null,
      });
      setReport(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [branchId, className, department, from, holderType, meal, status, to]);

  useEffect(() => { void load(); }, [load]);

  const branchName = branchId ? (locations.find((l) => l.id === branchId)?.name ?? 'Branch') : 'All Branches';
  const schoolName = settings.school_name || settings.cafe_name || 'Breen Cafe';
  const rec = report ? reconcileReport(report) : null;

  const doPdf = () => {
    if (!report) return;
    const html = comprehensiveMealReportHtml(report, {
      title: `${view.replace('_', ' ').toUpperCase()} Report`,
      schoolName,
      branchName,
      generatedBy: user?.name || 'Staff',
      filtersSummary: `Category: ${holderType || 'All'} · Meal: ${meal || 'All'} · Class: ${className || 'All'} · Dept: ${department || 'All'}`,
    });
    return exportPdf(html, `breen-meals-${view}-${from}-to-${to}.pdf`);
  };

  const doExcel = () => {
    if (!report) return;
    const bytes = buildComprehensiveExcelReport(report, {
      schoolName,
      branchName,
      generatedBy: user?.name || 'Staff',
      reportTitle: `${view.replace('_', ' ').toUpperCase()} Report`,
    });
    return saveBinaryFile(`breen-meals-${view}-${from}-to-${to}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title
          sub="Live database-aggregated analytics, reconciliations, PDF & multi-sheet Excel exports"
          right={report ? (
            <Row style={{ gap: 8 }}>
              <Btn small kind="soft" icon="logo-whatsapp" label="WhatsApp" onPress={() => shareTextReport("School Meals Report", formatMealReportSummary(report, schoolName, branchName), true)} />
              <Btn small kind="soft" icon="share-social-outline" label="Share" onPress={() => shareTextReport("School Meals Report", formatMealReportSummary(report, schoolName, branchName))} />
              <Btn small kind="soft" icon="document-text" label="PDF" onPress={doPdf} />
              <Btn small icon="download" label="Excel (.xlsx)" onPress={doExcel} />
            </Row>
          ) : undefined}
        >
          School Meals Reports
        </Title>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 6 }}>
          <Segmented<ReportView>
            value={view}
            onChange={applyView}
            options={[
              { value: 'dashboard', label: 'Dashboard' },
              { value: 'daily', label: 'Daily' },
              { value: 'weekly', label: 'Weekly' },
              { value: 'monthly', label: 'Monthly' },
              { value: 'ytd', label: 'Calendar YTD' },
              { value: 'academic_ytd', label: 'Academic YTD' },
            ]}
          />
        </ScrollView>

        <Card style={{ marginBottom: 14 }}>
          <SectionTitle>Filters & Date Range</SectionTitle>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {(Object.keys(REPORT_PRESETS) as ReportPreset[]).map((p) => (
              <Chip key={p} label={REPORT_PRESETS[p]} active={preset === p} onPress={() => applyPreset(p)} />
            ))}
          </Row>
          <Row style={{ gap: 10, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 140 }}><DateField label="From" value={from} onChangeText={(v) => { setPreset('custom'); setFrom(v); }} /></View>
            <View style={{ flex: 1, minWidth: 140 }}><DateField label="To" value={to} onChangeText={(v) => { setPreset('custom'); setTo(v); }} /></View>
            <View style={{ flex: 1, minWidth: 140 }}><Field label="Academic Start Month (1-12)" value={String(academicStartMonth)} onChangeText={(v) => setAcademicStartMonth(Math.min(12, Math.max(1, Number(v) || 2)))} keyboardType="numeric" /></View>
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Chip label="All branches" active={branchId === null} onPress={() => setBranchId(null)} />
            {locations.map((l) => <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => setBranchId(l.id)} />)}
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Chip label="All members" active={holderType === ''} onPress={() => setHolderType('')} />
            <Chip label="Students" active={holderType === 'student'} onPress={() => setHolderType('student')} />
            <Chip label="Staff" active={holderType === 'staff'} onPress={() => setHolderType('staff')} />
            <Chip label="All meals" active={meal === ''} onPress={() => setMeal('')} />
            <Chip label="Breakfast" active={meal === 'breakfast'} onPress={() => setMeal('breakfast')} />
            <Chip label="Lunch" active={meal === 'lunch'} onPress={() => setMeal('lunch')} />
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Chip label="All classes" active={className === ''} onPress={() => setClassName('')} />
            {classes.map((c) => <Chip key={c.id} label={c.name} active={className === c.name} onPress={() => setClassName(c.name)} />)}
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Chip label="All depts" active={department === ''} onPress={() => setDepartment('')} />
            {departments.map((d) => <Chip key={d.id} label={d.name} active={department === d.name} onPress={() => setDepartment(d.name)} />)}
            <Chip label="All statuses" active={status === ''} onPress={() => setStatus('')} />
            <Chip label="Active only" active={status === 'active'} onPress={() => setStatus('active')} />
          </Row>
          <View style={{ marginTop: 10 }}>
            <Btn small label="Refresh Report" loading={loading} onPress={load} />
          </View>
        </Card>

        {err ? <ErrorBanner text={err} onRetry={load} /> : null}

        {report && (
          <>
            <Row style={{ flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
              <Stat label="Meal Transactions" value={String(report.summary.total_transactions)} sub={`${report.summary.breakfast_count} B · ${report.summary.lunch_count} L`} icon="restaurant" />
              <Stat label="Unique Members Served" value={String(report.summary.unique_members_served)} sub={`${report.summary.student_unique} students · ${report.summary.staff_unique} staff`} icon="people" />
              <Stat label="Avg Meals / Serving Day" value={String(report.summary.serving_days ? Math.round(report.summary.total_transactions / report.summary.serving_days) : 0)} sub={`${report.summary.serving_days} serving days`} icon="trending-up" />
              <Stat label="Not Served / Reversed" value={`${report.summary.members_not_served_count} / ${report.summary.reversed_count}`} sub="Active unserved / Reversed tx" icon="alert-circle" color={C.warn} />
            </Row>

            {rec && (
              <View style={{ marginBottom: 14 }}>
                <Badge
                  label={rec.matchesTotal ? 'Reconciled: Daily, Weekly, Monthly & Branch totals match transactions' : 'Reconciliation check pending'}
                  fg={rec.matchesTotal ? C.good : C.warn}
                  bg={rec.matchesTotal ? C.goodSoft : C.warnSoft}
                />
              </View>
            )}

            <SectionTitle>Branch Performance</SectionTitle>
            <Card style={{ marginBottom: 14 }}>
              {report.by_branch.length === 0 ? <Text style={{ color: C.soft }}>No servings in range.</Text> : report.by_branch.map((b, i) => (
                <Row key={b.location_id} style={{ justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line }}>
                  <Text style={{ fontWeight: '700', color: C.ink }}>{b.name}</Text>
                  <Text style={{ color: C.soft }}>{b.breakfast} B · {b.lunch} L · <Text style={{ fontWeight: '800', color: C.ink }}>{b.total} total</Text> ({b.unique_members} unique)</Text>
                </Row>
              ))}
            </Card>

            <SectionTitle>Class Breakdown</SectionTitle>
            <Card style={{ marginBottom: 14 }}>
              {report.by_class.length === 0 ? <Text style={{ color: C.soft }}>No student servings in range.</Text> : report.by_class.map((c, i) => (
                <Row key={c.class} style={{ justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line }}>
                  <Text style={{ fontWeight: '700', color: C.ink }}>{c.class}</Text>
                  <Text style={{ color: C.soft }}>{c.breakfast} B · {c.lunch} L · <Text style={{ fontWeight: '800', color: C.ink }}>{c.total}</Text> ({c.unique_members} students)</Text>
                </Row>
              ))}
            </Card>

            {(view === 'ytd' || view === 'academic_ytd' || view === 'monthly' || view === 'dashboard') && report.monthly.length > 0 && (
              <>
                <SectionTitle>Monthly Trend</SectionTitle>
                <Card style={{ marginBottom: 14 }}>
                  {report.monthly.map((m, i) => (
                    <Row key={m.month} style={{ justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line }}>
                      <Text style={{ fontWeight: '700', color: C.ink }}>{m.month}</Text>
                      <Text style={{ color: C.soft }}>{m.breakfast} B · {m.lunch} L · <Text style={{ fontWeight: '800', color: C.ink }}>{m.total}</Text></Text>
                    </Row>
                  ))}
                </Card>
              </>
            )}

            <SectionTitle>Daily Breakdown ({report.daily.length} days)</SectionTitle>
            <Card>
              {report.daily.slice(-31).map((d, i) => (
                <Row key={d.date} style={{ justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line }}>
                  <Text style={{ fontWeight: '600', color: C.ink }}>{d.date}</Text>
                  <Text style={{ color: C.soft }}>{d.breakfast} B · {d.lunch} L · <Text style={{ fontWeight: '800', color: C.ink }}>{d.total}</Text> ({d.unique_members} unique)</Text>
                </Row>
              ))}
            </Card>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
