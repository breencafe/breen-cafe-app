import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import type { Gender, MealClass, MealProgramme, MemberStatus } from '@/lib/types';
import { Btn, Card, Chip, ErrorBanner, Field, Row, Screen, SectionTitle, SuccessBanner, Title, useIsWide } from '@/components/ui';

export default function RegisterStudent() {
  const { location, locations } = useAuth();
  const router = useRouter();
  const wide = useIsWide();

  const [classes, setClasses] = useState<MealClass[]>([]);
  const [programmes, setProgrammes] = useState<MealProgramme[]>([]);

  const [memberNo, setMemberNo] = useState('');
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [gender, setGender] = useState<Gender>('female');
  const [className, setClassName] = useState('P1');
  const [stream, setStream] = useState('');
  const [branchId, setBranchId] = useState<number | null>(location?.id ?? null);
  const [academicYear, setAcademicYear] = useState(String(new Date().getFullYear()));
  const [contact, setContact] = useState('');
  const [programmeId, setProgrammeId] = useState<number | null>(null);
  const [hasBreakfast, setHasBreakfast] = useState(true);
  const [hasLunch, setHasLunch] = useState(true);
  const [status, setStatus] = useState<MemberStatus>('active');

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');

  useEffect(() => {
    Promise.all([api.mealClasses(), api.mealProgrammes()])
      .then(([c, p]) => {
        setClasses(c);
        if (c.length > 0) setClassName(c[0].name);
        setProgrammes(p);
      })
      .catch(() => {});
  }, []);

  const fullName = [firstName, middleName, lastName].map((s) => s.trim()).filter(Boolean).join(' ');

  const submit = async () => {
    setErr('');
    setOkMsg('');
    if (!firstName.trim() || !lastName.trim()) {
      setErr('First name and last name are required.');
      return;
    }
    setSaving(true);
    try {
      const m = await api.mealMemberUpsert({
        location: branchId,
        holder_type: 'student',
        member_no: memberNo,
        first_name: firstName,
        middle_name: middleName,
        last_name: lastName,
        full_name: fullName,
        gender,
        class_name: className,
        stream,
        academic_year: academicYear,
        contact,
        programme_id: programmeId,
        has_breakfast: hasBreakfast,
        has_lunch: hasLunch,
        status,
      });
      setOkMsg(`Registered ${m.full_name} with card ${m.card_no}`);
      setMemberNo(''); setFirstName(''); setMiddleName(''); setLastName(''); setStream(''); setContact('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <Title
          sub="Register an individual student and issue a unique meal card"
          right={<Btn small kind="soft" label="Bulk Import" onPress={() => router.navigate('/meals/import' as never)} />}
        >
          Student Registration
        </Title>

        {err ? <ErrorBanner text={err} /> : null}
        {okMsg ? <SuccessBanner text={okMsg} /> : null}

        <Card>
          <Field label="Admission Number / Student ID" value={memberNo} onChangeText={setMemberNo} placeholder="e.g. ADM-2026-001" />
          <Row style={{ gap: 10, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 160 }}><Field label="First Name *" value={firstName} onChangeText={setFirstName} /></View>
            <View style={{ flex: 1, minWidth: 160 }}><Field label="Middle Name" value={middleName} onChangeText={setMiddleName} /></View>
            <View style={{ flex: 1, minWidth: 160 }}><Field label="Last Name *" value={lastName} onChangeText={setLastName} /></View>
          </Row>
          {fullName ? <Text style={{ fontSize: 12, marginBottom: 10 }}>Full Name: <Text style={{ fontWeight: '700' }}>{fullName}</Text></Text> : null}

          <SectionTitle>Gender</SectionTitle>
          <Row style={{ gap: 8, marginBottom: 12 }}>
            {(['female', 'male', 'other'] as Gender[]).map((g) => (
              <Chip key={g} label={g[0].toUpperCase() + g.slice(1)} active={gender === g} onPress={() => setGender(g)} />
            ))}
          </Row>

          <SectionTitle>Class & Branch</SectionTitle>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {classes.map((c) => <Chip key={c.id} label={c.name} active={className === c.name} onPress={() => setClassName(c.name)} />)}
          </Row>
          <Row style={{ gap: 10, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 160 }}><Field label="Stream" value={stream} onChangeText={setStream} placeholder="e.g. North, Blue" /></View>
            <View style={{ flex: 1, minWidth: 160 }}><Field label="Academic Year" value={academicYear} onChangeText={setAcademicYear} /></View>
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {locations.map((l) => <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => setBranchId(l.id)} />)}
          </Row>

          <Field label="Parent / Guardian Contact (Optional)" value={contact} onChangeText={setContact} placeholder="Phone or email" />

          {programmes.length > 0 && (
            <>
              <SectionTitle>Meal Programme</SectionTitle>
              <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {programmes.map((p) => (
                  <Chip
                    key={p.id}
                    label={p.name}
                    active={programmeId === p.id}
                    onPress={() => {
                      setProgrammeId(p.id);
                      setHasBreakfast(p.includes_breakfast);
                      setHasLunch(p.includes_lunch);
                    }}
                  />
                ))}
              </Row>
            </>
          )}

          <SectionTitle>Meal Entitlements & Status</SectionTitle>
          <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Chip label="Breakfast Eligible" active={hasBreakfast} onPress={() => setHasBreakfast((v) => !v)} />
            <Chip label="Lunch Eligible" active={hasLunch} onPress={() => setHasLunch((v) => !v)} />
          </Row>
          <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            {(['active', 'inactive', 'suspended', 'archived'] as MemberStatus[]).map((st) => (
              <Chip key={st} label={st[0].toUpperCase() + st.slice(1)} active={status === st} onPress={() => setStatus(st)} />
            ))}
          </Row>

          <Btn label="Register Student & Issue Card" icon="checkmark-circle" loading={saving} onPress={submit} />
        </Card>
      </ScrollView>
    </Screen>
  );
}
