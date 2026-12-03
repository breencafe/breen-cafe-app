import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import { canManage } from '@/lib/permissions';
import type { HolderType, MealClass, MealDepartment, MealMemberFull, MemberStatus } from '@/lib/types';
import { Avatar, Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SearchField, SectionTitle, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

export default function MemberDirectory() {
  const { location, locations, user } = useAuth();
  const router = useRouter();
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);

  const [query, setQuery] = useState('');
  const [holderType, setHolderType] = useState<HolderType | ''>('');
  const [status, setStatus] = useState<MemberStatus | ''>('active');
  const [branchId, setBranchId] = useState<number | null>(location?.id ?? null);
  const [className, setClassName] = useState('');
  const [department, setDepartment] = useState('');
  const [page, setPage] = useState(0);

  const [classes, setClasses] = useState<MealClass[]>([]);
  const [departments, setDepartments] = useState<MealDepartment[]>([]);
  const [rows, setRows] = useState<MealMemberFull[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const PAGE_SIZE = 30;

  useEffect(() => {
    Promise.all([api.mealClasses(), api.mealDepartments()])
      .then(([c, d]) => { setClasses(c); setDepartments(d); })
      .catch(() => {});
  }, []);

  const load = useCallback(async (q: string, p: number) => {
    setLoading(true);
    setErr('');
    try {
      const res = await api.mealMembersSearch({
        query: q,
        location: branchId,
        holderType: holderType || null,
        className: className || null,
        department: department || null,
        status: status || null,
        limit: PAGE_SIZE,
        offset: p * PAGE_SIZE,
      });
      setRows(res.rows);
      setTotal(res.total);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [branchId, className, department, holderType, status]);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void load(query, page); }, 200);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [query, page, load]);

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title
          sub="Searchable register of students, teachers, and staff across branches"
          right={manager ? (
            <Row style={{ gap: 8 }}>
              <Btn small label="Add Student" onPress={() => router.navigate('/meals/register-student' as never)} />
              <Btn small kind="soft" label="Add Staff" onPress={() => router.navigate('/meals/register-staff' as never)} />
            </Row>
          ) : undefined}
        >
          Member Directory
        </Title>

        <Card style={{ marginBottom: 14 }}>
          <SearchField value={query} onChangeText={(v) => { setQuery(v); setPage(0); }} placeholder="Search by name, admission no, staff no, card no..." />
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            <Chip label="All types" active={holderType === ''} onPress={() => { setHolderType(''); setPage(0); }} />
            <Chip label="Students" active={holderType === 'student'} onPress={() => { setHolderType('student'); setPage(0); }} />
            <Chip label="Staff" active={holderType === 'staff'} onPress={() => { setHolderType('staff'); setPage(0); }} />
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {(['active', 'inactive', 'suspended', 'archived', ''] as const).map((st) => (
              <Chip key={st || 'all'} label={st ? st[0].toUpperCase() + st.slice(1) : 'All statuses'} active={status === st} onPress={() => { setStatus(st); setPage(0); }} />
            ))}
          </Row>
          {manager && (
            <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              <Chip label="All branches" active={branchId === null} onPress={() => { setBranchId(null); setPage(0); }} />
              {locations.map((l) => (
                <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => { setBranchId(l.id); setPage(0); }} />
              ))}
            </Row>
          )}
          {holderType !== 'staff' && classes.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} contentContainerStyle={{ gap: 6 }}>
              <Chip label="All classes" active={className === ''} onPress={() => { setClassName(''); setPage(0); }} />
              {classes.map((c) => <Chip key={c.id} label={c.name} active={className === c.name} onPress={() => { setClassName(c.name); setPage(0); }} />)}
            </ScrollView>
          )}
          {holderType === 'staff' && departments.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} contentContainerStyle={{ gap: 6 }}>
              <Chip label="All depts" active={department === ''} onPress={() => { setDepartment(''); setPage(0); }} />
              {departments.map((d) => <Chip key={d.id} label={d.name} active={department === d.name} onPress={() => { setDepartment(d.name); setPage(0); }} />)}
            </ScrollView>
          )}
        </Card>

        {err ? <ErrorBanner text={err} onRetry={() => load(query, page)} /> : null}

        <SectionTitle>{loading ? 'Loading…' : `${total} matching members (Page ${page + 1})`}</SectionTitle>

        {rows.length === 0 && !loading ? (
          <Empty icon="people-outline" text="No members match the selected filters." />
        ) : (
          rows.map((m) => (
            <Card key={m.id} style={{ marginBottom: 10 }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <Row style={{ gap: 10, flex: 1 }}>
                  <Avatar name={m.full_name} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700', color: C.ink, fontSize: 15 }}>{m.full_name}</Text>
                    <Text style={{ color: C.soft, fontSize: 12 }}>
                      {m.card_no}{m.member_no ? ` · ${m.member_no}` : ''} · {m.location_name || ''} · {m.holder_type === 'student' ? `${m.class_name} ${m.stream}`.trim() : `${m.department} ${m.designation}`.trim()}
                    </Text>
                  </View>
                </Row>
                <Row style={{ gap: 6 }}>
                  <Badge label={m.status} fg={m.status === 'active' ? C.good : C.warn} bg={m.status === 'active' ? C.goodSoft : C.warnSoft} />
                  <Btn small kind="soft" label="Profile" onPress={() => router.navigate(`/meals/member/${m.id}` as never)} />
                </Row>
              </Row>
            </Card>
          ))
        )}

        <Row style={{ justifyContent: 'space-between', marginTop: 12 }}>
          <Btn small kind="soft" label="Previous" disabled={page === 0} onPress={() => setPage((p) => Math.max(0, p - 1))} />
          <Btn small kind="soft" label="Next" disabled={(page + 1) * PAGE_SIZE >= total} onPress={() => setPage((p) => p + 1)} />
        </Row>
      </ScrollView>
    </Screen>
  );
}
