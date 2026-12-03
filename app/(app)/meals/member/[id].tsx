import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import { canManage } from '@/lib/permissions';
import { exportPdf } from '@/lib/exportPdf';
import { memberMealReportHtml } from '@/lib/schoolMealsReports';
import type { MemberReportData, MemberStatus } from '@/lib/types';
import { Badge, Btn, Card, Chip, ErrorBanner, KV, Row, Screen, SectionTitle, Stat, SuccessBanner, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

export default function MemberProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, settings } = useAuth();
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);

  const [data, setData] = useState<MemberReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setErr('');
    try {
      const res = await api.mealMemberReport(Number(id));
      setData(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const setStatus = async (status: MemberStatus) => {
    if (!data) return;
    setErr(''); setMsg('');
    try {
      const m = data.member;
      await api.mealMemberUpsert({
        id: m.id,
        location: m.location_id,
        holder_type: m.holder_type,
        member_no: m.member_no,
        first_name: m.first_name,
        middle_name: m.middle_name,
        last_name: m.last_name,
        full_name: m.full_name,
        gender: m.gender,
        class_name: m.class_name,
        stream: m.stream,
        department: m.department,
        designation: m.designation,
        academic_year: m.academic_year,
        contact: m.contact,
        programme_id: m.programme_id,
        has_breakfast: m.has_breakfast,
        has_lunch: m.has_lunch,
        status,
      });
      setMsg(`Updated status to ${status}`);
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const reissue = async () => {
    if (!data) return;
    setErr(''); setMsg('');
    try {
      const updated = await api.mealCardReissue(data.member.id);
      setMsg(`Reissued card: new number is ${updated.card_no}`);
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const m = data?.member;

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title
          sub={m ? `${m.card_no} · ${m.holder_type === 'student' ? `${m.class_name} ${m.stream}`.trim() : m.department}` : 'Loading member…'}
          right={data ? (
            <Btn small kind="soft" icon="document-text" label="Export Member PDF" onPress={() => exportPdf(memberMealReportHtml(data, settings.school_name || settings.cafe_name, user?.name || 'Staff'), `member-${m?.card_no}.pdf`)} />
          ) : undefined}
        >
          {m?.full_name || 'Member Profile'}
        </Title>

        {err ? <ErrorBanner text={err} onRetry={load} /> : null}
        {msg ? <SuccessBanner text={msg} /> : null}

        {data && m && (
          <>
            <Row style={{ flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
              <Stat label="Total Meals (90d)" value={String(data.summary.total_meals)} icon="restaurant" />
              <Stat label="Breakfast" value={String(data.summary.breakfast_count)} icon="sunny" />
              <Stat label="Lunch" value={String(data.summary.lunch_count)} icon="fast-food" />
              <Stat label="Last Served" value={data.summary.last_served_date || 'Never'} icon="calendar" />
            </Row>

            <Card style={{ marginBottom: 16 }}>
              <SectionTitle>Member Details</SectionTitle>
              <KV k="Card Number" v={m.card_no} bold />
              <KV k={m.holder_type === 'student' ? 'Admission No' : 'Staff No'} v={m.member_no || '—'} />
              <KV k="Category" v={m.holder_type} />
              <KV k="Branch" v={m.location_name || String(m.location_id)} />
              {m.holder_type === 'student' ? (
                <>
                  <KV k="Class / Stream" v={`${m.class_name} ${m.stream}`.trim() || '—'} />
                  <KV k="Academic Year" v={m.academic_year || '—'} />
                </>
              ) : (
                <>
                  <KV k="Department" v={m.department || '—'} />
                  <KV k="Designation" v={m.designation || '—'} />
                </>
              )}
              <KV k="Contact" v={m.contact || '—'} />
              <KV k="Entitlements" v={`${m.has_breakfast ? 'Breakfast' : ''}${m.has_breakfast && m.has_lunch ? ' & ' : ''}${m.has_lunch ? 'Lunch' : ''}` || 'None'} />
              <Row style={{ gap: 8, marginTop: 10 }}>
                <Badge label={`Status: ${m.status}`} fg={m.status === 'active' ? C.good : C.warn} bg={m.status === 'active' ? C.goodSoft : C.warnSoft} />
              </Row>

              {manager && (
                <View style={{ marginTop: 14 }}>
                  <SectionTitle>Manage Status & Card</SectionTitle>
                  <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                    {(['active', 'inactive', 'suspended', 'archived'] as MemberStatus[]).map((st) => (
                      <Chip key={st} label={st[0].toUpperCase() + st.slice(1)} active={m.status === st} onPress={() => setStatus(st)} />
                    ))}
                    <Btn small kind="soft" icon="refresh" label="Reissue Card" onPress={reissue} />
                  </Row>
                </View>
              )}
            </Card>

            <SectionTitle>Serving History ({data.history.length})</SectionTitle>
            <Card>
              {data.history.length === 0 ? (
                <Text style={{ color: C.soft }}>No servings recorded in this period.</Text>
              ) : (
                data.history.map((h, idx) => (
                  <View key={h.id} style={{ paddingVertical: 8, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: C.line }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Text style={{ fontWeight: '700', color: C.ink }}>{h.serve_date} · {h.meal}</Text>
                      <Badge label={h.status} fg={h.status === 'completed' ? C.good : C.warn} bg={h.status === 'completed' ? C.goodSoft : C.warnSoft} />
                    </Row>
                    <Text style={{ fontSize: 12, color: C.soft }}>{h.tx_ref} · {h.served_at.slice(11, 16)}{h.reversal_reason ? ` · Reason: ${h.reversal_reason}` : ''}</Text>
                  </View>
                ))
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
