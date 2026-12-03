import React, { useEffect, useMemo, useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import * as Print from 'expo-print';
import { api } from '@/lib/api';
import { saveCsv, toCsv, eat } from '@/lib/csv';
import { MEALS, NO_RATES, eachDay, fmtDay, mealCsvRows, mealMoney, mealRate, mealReportHtml, periodLabel, pricesSet } from '@/lib/meals';
import { ugx } from '@/lib/money';
import { C, R, SHADOW } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import type { MealKind, MealRates } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { usePolling } from '@/hooks/usePolling';
import {
  Btn, Card, Chip, Empty, ErrorBanner, Field, Row, Segmented, SectionTitle, Sheet, Stat, SuccessBanner, asInt, digits, useIsWide,
} from '@/components/ui';
import { MEAL_COLOR, PRESETS, presetRange, type Preset } from './shared';

/* ------------------------------------------------------------------ prices and classes */

export function SetupSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { settings, refreshSettings } = useAuth();
  const classes = usePolling(() => api.mealClasses(), 0, [visible]);
  const [school, setSchool] = useState('');
  const [v, setV] = useState({ cb: '', cl: '', pb: '', pl: '' });
  const [newClass, setNewClass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setSchool(settings.school_name ?? '');
    setErr(null); setOk(false);
    api.mealRates().then((r) => setV({ cb: String(r.cost_breakfast || ''), cl: String(r.cost_lunch || ''), pb: String(r.price_breakfast || ''), pl: String(r.price_lunch || '') }))
      .catch((e: Error) => setErr(e.message));
  }, [visible, settings.school_name]);

  const guard = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); setOk(false); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const savePrices = () => guard(async () => {
    await api.saveSettings({ school_name: school.trim() });
    await api.saveMealRates({ cost_breakfast: asInt(v.cb), cost_lunch: asInt(v.cl), price_breakfast: asInt(v.pb), price_lunch: asInt(v.pl) });
    await refreshSettings(); setOk(true);
  });
  const addClass = () => guard(async () => {
    const sort = Math.max(0, ...(classes.data ?? []).map((c) => c.sort)) + 1;
    await api.saveMealClass(null, { name: newClass, sort }); setNewClass(''); await classes.refresh(true);
  });
  const num = (key: keyof typeof v, label: string) => (
    <View style={{ flex: 1 }}><Field label={label} value={v[key]} onChangeText={(t) => setV((x) => ({ ...x, [key]: digits(t) }))} keyboardType="number-pad" placeholder="0" /></View>
  );

  return (
    <Sheet visible={visible} onClose={onClose} title="School meal prices and classes" tall>
      {err && <ErrorBanner text={err} />}
      {ok && <SuccessBanner text="Saved" />}
      <Card>
        <SectionTitle>School and prices</SectionTitle>
        <Field label="School name (shown on reports)" value={school} onChangeText={setSchool} />
        <Text style={{ color: C.soft, marginBottom: 6, fontWeight: '600' }}>Food cost per plate (UGX)</Text>
        <Row style={{ alignItems: 'flex-start' }}>{num('cb', 'Breakfast')}{num('cl', 'Lunch')}</Row>
        <Text style={{ color: C.soft, marginBottom: 6, fontWeight: '600' }}>Price charged to the school per plate (UGX)</Text>
        <Row style={{ alignItems: 'flex-start' }}>{num('pb', 'Breakfast')}{num('pl', 'Lunch')}</Row>
        <Btn label="Save prices" loading={busy} onPress={savePrices} />
      </Card>
      <Card>
        <SectionTitle>Classes</SectionTitle>
        <Text style={{ color: C.soft, marginBottom: 8 }}>Switch a class off when it should no longer appear on the daily count. Past numbers are kept.</Text>
        {(classes.data ?? []).map((c) => (
          <Row key={c.id} style={{ justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Text style={{ fontWeight: '600', color: c.active ? C.ink : C.faint }}>{c.name}</Text>
            <Switch value={c.active} trackColor={{ true: C.brand, false: C.line }} accessibilityLabel={`${c.name} active`}
              onValueChange={(on) => guard(async () => { await api.saveMealClass(c.id, { active: on }); await classes.refresh(true); })} />
          </Row>
        ))}
        <Row style={{ marginTop: 10, alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}><Field value={newClass} onChangeText={setNewClass} placeholder="New class, e.g. Baby class" /></View>
          <Btn icon="add" label="Add" disabled={!newClass.trim()} loading={busy} onPress={addClass} />
        </Row>
      </Card>
    </Sheet>
  );
}
