import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '@/lib/api';
import { canManage } from '@/lib/permissions';
import { useAuth } from '@/context/Auth';
import { computeReportRange } from '@/lib/schoolMealsReports';
import type { ComprehensiveMealReport, ImportBatch } from '@/lib/types';
import { Btn, Card, ErrorBanner, Row, Screen, SectionTitle, Stat, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

export default function MealsDashboard() {
  const { user, location } = useAuth();
  const router = useRouter();
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);

  const [todayReport, setTodayReport] = useState<ComprehensiveMealReport | null>(null);
  const [ytdReport, setYtdReport] = useState<ComprehensiveMealReport | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setErr('');
    setLoading(true);
    try {
      const [tFrom, tTo] = computeReportRange('today');
      const [yFrom, yTo] = computeReportRange('this_year');
      if (manager) {
        const [tr, yr, ib] = await Promise.all([
          api.mealComprehensiveReport({ from: tFrom, to: tTo, location: location?.id ?? null }),
          api.mealComprehensiveReport({ from: yFrom, to: yTo, location: location?.id ?? null }),
          api.mealImportBatches(5),
        ]);
        setTodayReport(tr);
        setYtdReport(yr);
        setBatches(ib);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [location?.id, manager]);

  useEffect(() => { void load(); }, [load]);

  const s = todayReport?.summary;
  const ys = ytdReport?.summary;

  return (
    <Screen pad={false}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      >
        <Title
          sub={`${location ? `${location.name} · ` : ''}Student & staff meal management, serving desk, cards & analytics`}
          right={<Btn small icon="restaurant" label="Open Serving Desk" onPress={() => router.navigate('/meals/serve' as never)} />}
        >
          School Meals
        </Title>

        {err ? <ErrorBanner text={err} onRetry={load} /> : null}

        <SectionTitle>Quick Actions</SectionTitle>
        <Row style={{ flexWrap: 'wrap', gap: 10, marginBottom: 20 }}>
          <Btn icon="restaurant" label="Serving Desk" onPress={() => router.navigate('/meals/serve' as never)} />
          <Btn kind="soft" icon="people" label="Member Directory" onPress={() => router.navigate('/meals/directory' as never)} />
          <Btn kind="soft" icon="calculator" label="Daily Count" onPress={() => router.navigate('/meals/count' as never)} />
          {manager && (
            <>
              <Btn kind="soft" icon="school" label="Register Student" onPress={() => router.navigate('/meals/register-student' as never)} />
              <Btn kind="soft" icon="briefcase" label="Register Staff" onPress={() => router.navigate('/meals/register-staff' as never)} />
              <Btn kind="soft" icon="cloud-upload" label="Bulk Import" onPress={() => router.navigate('/meals/import' as never)} />
              <Btn kind="soft" icon="card" label="Meal Cards" onPress={() => router.navigate('/meals/cards' as never)} />
              <Btn kind="soft" icon="bar-chart" label="Reports" onPress={() => router.navigate('/meals/reports' as never)} />
              <Btn kind="soft" icon="download" label="Export Centre" onPress={() => router.navigate('/meals/exports' as never)} />
            </>
          )}
        </Row>

        {manager && s && (
          <>
            <SectionTitle>Today & Year-to-Date KPIs</SectionTitle>
            <Row style={{ flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
              <Stat label="Meals Today" value={String(s.total_transactions)} sub={`${s.breakfast_count} breakfast · ${s.lunch_count} lunch`} icon="restaurant" />
              <Stat label="Unique Served Today" value={String(s.unique_members_served)} sub={`${s.student_unique} students · ${s.staff_unique} staff`} icon="people" />
              <Stat label="Active Members" value={String(s.total_active_members)} sub={`${s.total_registered_students} students · ${s.total_registered_staff} staff`} icon="school" />
              <Stat label="Not Yet Served Today" value={String(s.members_not_served_count)} sub={`${s.reversed_count} reversed today`} icon="alert-circle" color={C.warn} />
              {ys && (
                <Stat label="Meals YTD" value={String(ys.total_transactions)} sub={`${ys.breakfast_count} breakfast · ${ys.lunch_count} lunch`} icon="trending-up" color={C.good} />
              )}
            </Row>
          </>
        )}

        {manager && batches.length > 0 && (
          <>
            <SectionTitle right={<Btn small kind="soft" label="New Import" onPress={() => router.navigate('/meals/import' as never)} />}>
              Recent Bulk Imports
            </SectionTitle>
            <Card>
              {batches.map((b, idx) => (
                <View key={b.id} style={{ paddingVertical: 10, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: C.line }}>
                  <Text style={{ fontWeight: '700', color: C.ink }}>{b.file_name || `Batch #${b.id}`} ({b.holder_type})</Text>
                  <Text style={{ color: C.soft, fontSize: 12, marginTop: 2 }}>
                    Created: {b.created_count} · Updated: {b.updated_count} · Skipped: {b.skipped_count} · Errors: {b.error_count}
                  </Text>
                </View>
              ))}
            </Card>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
