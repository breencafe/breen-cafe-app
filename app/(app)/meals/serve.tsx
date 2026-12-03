import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { api } from '@/lib/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { canManage } from '@/lib/permissions';
import { defaultMeal, isCardNo } from '@/lib/cards';
import type { HolderType, MealClass, MealDepartment, MealMemberFull, MealTypeCode, ServeV2Result } from '@/lib/types';
import { Avatar, Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, Screen, SearchField, SectionTitle, Segmented, SuccessBanner, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

export default function ServingDesk() {
  const { user, location, locations } = useAuth();
  const { online } = useNetwork();
  const OFFLINE_KEY = 'offline_meal_serves_v1';
  const [offlineQueue, setOfflineQueue] = useState<{ id: string; memberId?: number; cardNo?: string; fullName: string; meal: string; repeat: boolean }[]>([]);
  const wide = useIsWide();
  const manager = !!user && canManage(user.role);

  const [meal, setMeal] = useState<MealTypeCode>(() => defaultMeal());
  const [query, setQuery] = useState('');
  const [holderType, setHolderType] = useState<HolderType | ''>('');
  const [className, setClassName] = useState('');
  const [department, setDepartment] = useState('');
  const [branchId, setBranchId] = useState<number | null>(location?.id ?? null);

  const [classes, setClasses] = useState<MealClass[]>([]);
  const [departments, setDepartments] = useState<MealDepartment[]>([]);
  const [members, setMembers] = useState<MealMemberFull[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [servingId, setServingId] = useState<number | null>(null);
  const [lastResult, setLastResult] = useState<ServeV2Result | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    Promise.all([api.mealClasses(), api.mealDepartments()])
      .then(([cls, depts]) => { setClasses(cls); setDepartments(depts); })
      .catch(() => {});
  }, []);

  const search = useCallback(async (q: string) => {
    setLoading(true);
    setErr('');
    try {
      const res = await api.mealMembersSearch({
        query: q,
        location: branchId,
        holderType: holderType || null,
        className: className || null,
        department: department || null,
        status: 'active',
        limit: 40,
        offset: 0,
      });
      setMembers(res.rows);
      setTotal(res.total);
    } catch (e) {
      const em = (e as Error).message;
      setErr(online ? em : 'You are offline, so this list may be out of date.');
    } finally {
      setLoading(false);
    }
  }, [branchId, className, department, holderType]);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void search(query); }, 220);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [query, search]);


  useEffect(() => {
    void AsyncStorage.getItem(OFFLINE_KEY).then((raw) => {
      if (raw) try { setOfflineQueue(JSON.parse(raw)); } catch {}
    });
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    if (!online || offlineQueue.length === 0) return;
    const remaining: typeof offlineQueue = [];
    let synced = 0;
    for (const item of offlineQueue) {
      try {
        await api.mealServeV2({ memberId: item.memberId, cardNo: item.cardNo, meal: item.meal, repeatAuthorised: item.repeat });
        synced += 1;
      } catch (e) {
        const m = (e as Error).message.toLowerCase();
        if (m.includes('network') || m.includes('fetch') || m.includes('timeout')) remaining.push(item);
      }
    }
    setOfflineQueue(remaining);
    await AsyncStorage.setItem(OFFLINE_KEY, JSON.stringify(remaining));
    if (synced > 0) { setMsg(`Synced ${synced} offline serving(s)`); void search(query); }
  }, [offlineQueue, online, query, search]);

  useEffect(() => { if (online && offlineQueue.length > 0) void syncOfflineQueue(); }, [online, offlineQueue.length, syncOfflineQueue]);

  const handleServe = async (m: MealMemberFull, repeat = false) => {
    setServingId(m.id);
    setErr('');
    setMsg('');
    try {
      const res = await api.mealServeV2({ memberId: m.id, meal, repeatAuthorised: repeat });
      setLastResult(res);
      if (res.status === 'served') {
        setMsg(`Served ${meal} to ${m.full_name} (${res.tx_ref})`);
        void search(query);
      } else {
        setErr(`${m.full_name} was already served ${meal} today (${res.tx_ref}).`);
      }
    } catch (e) {
      const em = (e as Error).message;
      if (!online || /network|fetch|timeout|failed to fetch/i.test(em)) {
        const next = [...offlineQueue, { id: `${Date.now()}-${m.id}`, memberId: m.id, fullName: m.full_name, meal, repeat }];
        setOfflineQueue(next);
        await AsyncStorage.setItem(OFFLINE_KEY, JSON.stringify(next));
        setMsg(`Offline: queued ${meal} for ${m.full_name} (will sync automatically)`);
      } else {
        setErr(em);
      }
    } finally {
      setServingId(null);
    }
  };

  const handleQuickCardSubmit = async () => {
    if (!isCardNo(query)) return;
    setErr('');
    setMsg('');
    try {
      const res = await api.mealServeV2({ cardNo: query.trim(), meal });
      setLastResult(res);
      if (res.status === 'served') {
        setMsg(`Served ${meal} to ${res.card.full_name} (${res.tx_ref})`);
        setQuery('');
        void search('');
      } else {
        setErr(`${res.card.full_name} was already served ${meal} today (${res.tx_ref}).`);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <Title sub={`${location ? `${location.name} · ` : ''}Fast server-side search by name, admission/staff ID, card no, class or department`}>
          Serving Desk
        </Title>

        <View style={{ maxWidth: 340, marginBottom: 12 }}>
          <Segmented<MealTypeCode>
            value={meal}
            onChange={setMeal}
            options={[
              { value: 'breakfast', label: 'Breakfast' },
              { value: 'lunch', label: 'Lunch' },
              { value: 'supper', label: 'Supper' },
            ]}
          />
        </View>

        <Card style={{ marginBottom: 14 }}>
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder="Search name, admission/staff no, card no (e.g. NAA-S0007), class..."
          />
          {isCardNo(query) && (
            <View style={{ marginTop: 8 }}>
              <Btn label={`Serve ${meal} to card ${query.trim().toUpperCase()}`} icon="flash" onPress={handleQuickCardSubmit} />
            </View>
          )}
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            <Chip label="All" active={holderType === ''} onPress={() => setHolderType('')} />
            <Chip label="Students" active={holderType === 'student'} onPress={() => setHolderType('student')} />
            <Chip label="Staff" active={holderType === 'staff'} onPress={() => setHolderType('staff')} />
            {manager && locations.map((l) => (
              <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => setBranchId(l.id)} />
            ))}
          </Row>
          {holderType !== 'staff' && classes.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} contentContainerStyle={{ gap: 6 }}>
              <Chip label="All classes" active={className === ''} onPress={() => setClassName('')} />
              {classes.map((c) => (
                <Chip key={c.id} label={c.name} active={className === c.name} onPress={() => setClassName(c.name)} />
              ))}
            </ScrollView>
          )}
          {holderType === 'staff' && departments.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} contentContainerStyle={{ gap: 6 }}>
              <Chip label="All depts" active={department === ''} onPress={() => setDepartment('')} />
              {departments.map((d) => (
                <Chip key={d.id} label={d.name} active={department === d.name} onPress={() => setDepartment(d.name)} />
              ))}
            </ScrollView>
          )}
        </Card>

        {offlineQueue.length > 0 && (
          <Card style={{ marginBottom: 10, backgroundColor: C.warnSoft, borderColor: C.warn }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: C.warn, fontWeight: '700' }}>{offlineQueue.length} serving(s) queued offline</Text>
              <Btn small kind="soft" label="Sync Now" onPress={() => { void syncOfflineQueue(); }} />
            </Row>
          </Card>
        )}
        {msg ? <SuccessBanner text={msg} /> : null}
        {err ? (
          <View style={{ marginBottom: 10 }}>
            <ErrorBanner text={err} />
            {manager && lastResult?.status === 'duplicate' && (
              <Btn
                small
                kind="soft"
                label={`Authorise Repeat ${meal} for ${lastResult.card.full_name}`}
                onPress={() => {
                  const target = members.find((x) => x.id === lastResult.card.member_id);
                  if (target) void handleServe(target, true);
                }}
              />
            )}
          </View>
        ) : null}

        <SectionTitle>{loading ? 'Searching…' : `Showing ${members.length} of ${total} active members`}</SectionTitle>

        {members.length === 0 && !loading ? (
          <Empty icon="search-outline" text="No matching active members found." />
        ) : (
          members.map((m) => {
            const eligible = meal === 'breakfast' ? m.has_breakfast : meal === 'lunch' ? m.has_lunch : true;
            const alreadyServed = (meal === 'breakfast' && m.served_breakfast_today) || (meal === 'lunch' && m.served_lunch_today);
            return (
              <Card key={m.id} style={{ marginBottom: 10 }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <Row style={{ gap: 10, flex: 1, minWidth: 220 }}>
                    <Avatar name={m.full_name} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '700', fontSize: 15, color: C.ink }}>{m.full_name}</Text>
                      <Text style={{ color: C.soft, fontSize: 12 }}>
                        {m.card_no}{m.member_no ? ` · ID ${m.member_no}` : ''} · {m.holder_type === 'student' ? `${m.class_name} ${m.stream}`.trim() : m.department || 'Staff'}
                      </Text>
                      <Row style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                        <Badge label={m.holder_type === 'student' ? 'Student' : 'Staff'} fg={C.ink} bg={C.mute} />
                        {m.has_breakfast && <Badge label="Breakfast" fg={C.good} bg={C.goodSoft} />}
                        {m.has_lunch && <Badge label="Lunch" fg={C.good} bg={C.goodSoft} />}
                        {alreadyServed && <Badge label={`Served ${meal} today`} fg={C.warn} bg={C.warnSoft} />}
                      </Row>
                    </View>
                  </Row>
                  <Btn
                    small
                    loading={servingId === m.id}
                    disabled={!eligible || (alreadyServed && !manager)}
                    kind={alreadyServed ? 'soft' : 'primary'}
                    label={alreadyServed ? (manager ? 'Repeat Serve' : 'Already Served') : eligible ? `Serve ${meal}` : 'Not Eligible'}
                    onPress={() => handleServe(m, alreadyServed && manager)}
                  />
                </Row>
              </Card>
            );
          })
        )}
      </ScrollView>
    </Screen>
  );
}
