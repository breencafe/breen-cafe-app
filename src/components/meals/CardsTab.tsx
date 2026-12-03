import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import * as Print from 'expo-print';
import { api } from '@/lib/api';
import { cardsHtml, holderLabel } from '@/lib/cards';
import { C } from '@/lib/theme';
import type { HolderType, MealCard } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Btn, Card, Chip, Empty, ErrorBanner, Row, SearchField, Stat } from '@/components/ui';
import { BulkCardsSheet, CardFormSheet } from './CardSheets';

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}

/** Everyone with a meal card at this branch: find, edit, add, print. Managers only. */
export function CardsTab() {
  const { location, locations, settings } = useAuth();
  const loc = location?.id ?? null;
  const [type, setType] = useState<'all' | HolderType>('all');
  const [cls, setCls] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const [inactive, setInactive] = useState(false);
  const [form, setForm] = useState<MealCard | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const classes = usePolling(() => api.mealClasses(), 0);
  const cards = usePolling(() => api.mealCards({ location: loc, type, className: cls ?? undefined, q: dq, includeInactive: inactive, limit: 500 }), 0, [loc, type, cls, dq, inactive]);
  const list = cards.data ?? [];
  const students = list.filter((c) => c.holder_type === 'student').length;
  const staff = list.length - students;
  const locName = (id: number) => locations.find((l) => l.id === id)?.name ?? '';
  const printAll = () => Print.printAsync({ html: cardsHtml(list, locName, settings.cafe_name) }).catch((e: Error) => setErr(e.message));

  return (
    <>
      <Row style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        <Btn icon="add" label="Issue a card" onPress={() => setForm('new')} />
        <Btn kind="soft" icon="people" label="Add many" onPress={() => setBulk(true)} />
        <Btn kind="ghost" icon="print-outline" label={`Print ${list.length} card${list.length === 1 ? '' : 's'}`} disabled={!list.length || list.length > 300} onPress={printAll} />
      </Row>
      {list.length > 300 && <Text style={{ color: C.soft, fontSize: 12, marginBottom: 8 }}>Filter by class first to print more than 300 cards at once.</Text>}
      {(err || cards.error) && <ErrorBanner text={(err ?? cards.error) as string} onRetry={() => { setErr(null); void cards.refresh(); }} />}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
        <Stat icon="school" label="Students" value={String(students)} sub={location?.name} />
        <Stat icon="briefcase" label="Staff" value={String(staff)} sub={location?.name} />
      </View>

      <SearchField value={q} onChangeText={setQ} placeholder="Search by name or card number" style={{ maxWidth: 520 }} />
      <Row style={{ flexWrap: 'wrap', marginBottom: 6 }}>
        <Chip label="Everyone" active={type === 'all'} onPress={() => setType('all')} />
        <Chip label="Students" icon="school" active={type === 'student'} onPress={() => setType('student')} />
        <Chip label="Staff" icon="briefcase" active={type === 'staff'} onPress={() => setType('staff')} />
        <Chip label={inactive ? 'Showing switched-off cards' : 'Show switched-off'} tone={inactive ? undefined : 'warn'} active={inactive} onPress={() => setInactive((v) => !v)} />
      </Row>
      {type !== 'staff' && (
        <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>
          <Chip label="All classes" active={cls === null} onPress={() => setCls(null)} />
          {(classes.data ?? []).filter((c) => c.active).map((c) => <Chip key={c.id} label={c.name} active={cls === c.name} onPress={() => setCls(cls === c.name ? null : c.name)} />)}
        </Row>
      )}

      {list.length === 0 && !cards.loading && <Empty icon="id-card-outline" text={dq ? 'No cards match that search' : `No meal cards at ${location?.name ?? 'this branch'} yet. Issue one or add many at once.`} />}
      {list.map((c) => (
        <Card key={c.id} onPress={() => setForm(c)} style={{ opacity: c.active ? 1 : 0.55 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{c.full_name}</Text>
              <Text style={{ color: C.soft, marginTop: 2 }}>{c.holder_type === 'student' ? (c.class_name || 'No class') : 'Staff'}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Text style={{ fontWeight: '800', color: C.brandDark, letterSpacing: 0.8 }}>{c.card_no}</Text>
              <Row style={{ gap: 4 }}>
                <Badge label={holderLabel(c.holder_type)} fg={C.brand} bg={C.brandSoft} />
                {!c.has_breakfast && <Badge label="No breakfast" fg={C.warn} bg={C.warnSoft} />}
                {!c.has_lunch && <Badge label="No lunch" fg={C.warn} bg={C.warnSoft} />}
                {!c.active && <Badge label="Off" fg={C.bad} bg={C.badSoft} />}
              </Row>
            </View>
          </Row>
        </Card>
      ))}

      <CardFormSheet card={form} classes={classes.data ?? []} onClose={() => setForm(null)} onSaved={() => { void cards.refresh(true); }} />
      <BulkCardsSheet visible={bulk} classes={classes.data ?? []} onClose={() => setBulk(false)} onSaved={() => { void cards.refresh(true); }} />
    </>
  );
}
