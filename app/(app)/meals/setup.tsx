import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { api } from '@/lib/api';
import type { MealClass, MealDepartment, MealProgramme, MealRates, MealServingPeriod } from '@/lib/types';
import { Btn, Card, ErrorBanner, Field, Row, Screen, SectionTitle, SuccessBanner, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

export default function MealsSetupScreen() {
  const wide = useIsWide();
  const [classes, setClasses] = useState<MealClass[]>([]);
  const [departments, setDepartments] = useState<MealDepartment[]>([]);
  const [programmes, setProgrammes] = useState<MealProgramme[]>([]);
  const [periods, setPeriods] = useState<MealServingPeriod[]>([]);
  const [rates, setRates] = useState<MealRates>({ cost_breakfast: 0, cost_lunch: 0, price_breakfast: 0, price_lunch: 0 });

  const [newClass, setNewClass] = useState('');
  const [newDept, setNewDept] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setErr('');
    try {
      const [c, d, p, sp, r] = await Promise.all([
        api.mealClasses(),
        api.mealDepartments(),
        api.mealProgrammes(),
        api.mealServingPeriods(),
        api.mealRates(),
      ]);
      setClasses(c);
      setDepartments(d);
      setProgrammes(p);
      setPeriods(sp);
      setRates(r);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const addClass = async () => {
    if (!newClass.trim()) return;
    setErr(''); setMsg('');
    try {
      await api.saveMealClass(null, { name: newClass.trim(), sort: classes.length + 1, active: true });
      setNewClass('');
      setMsg('Added class');
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const addDept = async () => {
    if (!newDept.trim()) return;
    setErr(''); setMsg('');
    try {
      await api.saveMealDepartment(newDept.trim());
      setNewDept('');
      setMsg('Added department');
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const saveRates = async () => {
    setErr(''); setMsg('');
    try {
      await api.saveMealRates(rates);
      setMsg('Saved meal costs & billing prices');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title sub="Manage classes, departments, meal programmes, serving periods, and pricing">
          Class, Department & Eligibility Setup
        </Title>

        {err ? <ErrorBanner text={err} onRetry={load} /> : null}
        {msg ? <SuccessBanner text={msg} /> : null}

        <Card style={{ marginBottom: 14 }}>
          <SectionTitle>Classes ({classes.length})</SectionTitle>
          <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {classes.map((c) => (
              <View key={c.id} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.mute }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>{c.name}</Text>
              </View>
            ))}
          </Row>
          <Row style={{ gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}><Field label="New Class Name" value={newClass} onChangeText={setNewClass} placeholder="e.g. S1" /></View>
            <Btn small label="Add Class" onPress={addClass} />
          </Row>
        </Card>

        <Card style={{ marginBottom: 14 }}>
          <SectionTitle>Staff Departments ({departments.length})</SectionTitle>
          <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {departments.map((d) => (
              <View key={d.id} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.mute }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>{d.name}</Text>
              </View>
            ))}
          </Row>
          <Row style={{ gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}><Field label="New Department" value={newDept} onChangeText={setNewDept} placeholder="e.g. Science" /></View>
            <Btn small label="Add Department" onPress={addDept} />
          </Row>
        </Card>

        <Card style={{ marginBottom: 14 }}>
          <SectionTitle>Meal Programmes & Serving Periods</SectionTitle>
          {programmes.map((p) => (
            <Text key={p.id} style={{ color: C.ink, marginBottom: 4 }}>
              • <Text style={{ fontWeight: '700' }}>{p.name}</Text> ({p.code}) — {p.includes_breakfast ? 'Breakfast' : ''}{p.includes_breakfast && p.includes_lunch ? ' & ' : ''}{p.includes_lunch ? 'Lunch' : ''}
            </Text>
          ))}
          <View style={{ height: 10 }} />
          {periods.map((sp) => (
            <Text key={sp.id} style={{ color: C.soft, fontSize: 13, marginBottom: 2 }}>
              • {sp.name} ({sp.meal_type_code}): {sp.start_time.slice(0, 5)} – {sp.end_time.slice(0, 5)}
            </Text>
          ))}
        </Card>

        <Card>
          <SectionTitle>Meal Cost & Invoice Prices (UGX per plate)</SectionTitle>
          <Row style={{ gap: 10, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 150 }}><Field label="Breakfast Cost" value={String(rates.cost_breakfast)} onChangeText={(v) => setRates({ ...rates, cost_breakfast: Number(v) || 0 })} keyboardType="numeric" /></View>
            <View style={{ flex: 1, minWidth: 150 }}><Field label="Breakfast Price" value={String(rates.price_breakfast)} onChangeText={(v) => setRates({ ...rates, price_breakfast: Number(v) || 0 })} keyboardType="numeric" /></View>
            <View style={{ flex: 1, minWidth: 150 }}><Field label="Lunch Cost" value={String(rates.cost_lunch)} onChangeText={(v) => setRates({ ...rates, cost_lunch: Number(v) || 0 })} keyboardType="numeric" /></View>
            <View style={{ flex: 1, minWidth: 150 }}><Field label="Lunch Price" value={String(rates.price_lunch)} onChangeText={(v) => setRates({ ...rates, price_lunch: Number(v) || 0 })} keyboardType="numeric" /></View>
          </Row>
          <Btn label="Save Pricing" onPress={saveRates} />
        </Card>
      </ScrollView>
    </Screen>
  );
}
