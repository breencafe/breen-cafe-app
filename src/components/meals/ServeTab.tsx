import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/lib/api';
import { defaultMeal, eatToday, holderLabel, isCardNo } from '@/lib/cards';
import { eat } from '@/lib/csv';
import { C, R, SHADOW } from '@/lib/theme';
import type { MealCard, MealKind, RecentServe } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Btn, Card, Empty, Row, Segmented, SectionTitle, Stat } from '@/components/ui';

type Banner = { kind: 'ok' | 'dup' | 'err'; title: string; sub?: string; undoId?: number };

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}

/** The serving counter: scan or type a card number (or search by name), and the meal is recorded once per person per day. */
export function ServeTab() {
  const { location } = useAuth();
  const { online } = useNetwork();
  const loc = location?.id ?? null;
  const today = eatToday();
  const [meal, setMeal] = useState<MealKind>(defaultMeal());
  const [text, setText] = useState('');
  const dq = useDebounced(text.trim(), 250);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<TextInput>(null);

  const found = usePolling(() => (dq.length >= 2 && !isCardNo(dq) ? api.mealCards({ location: loc, q: dq, limit: 8 }) : Promise.resolve([] as MealCard[])), 0, [dq, loc]);
  const counts = usePolling(() => api.mealCardCounts(today, loc), 15000, [loc]);
  const recent = usePolling(() => api.recentServes(today, loc, 10), 15000, [loc]);
  const n = (m: MealKind, h?: 'student' | 'staff') => (counts.data ?? []).filter((c) => c.meal === m && (!h || c.holder === h)).reduce((a, c) => a + c.n, 0);

  const serve = async (card: string) => {
    if (busy || !card.trim()) return;
    setBusy(true);
    try {
      const r = await api.mealServe(card.trim(), meal);
      const who = `${r.card.full_name}`;
      const sub = `${r.card.holder_type === 'student' ? (r.card.class_name || 'Student') : 'Staff'} · ${r.card.card_no}`;
      if (r.status === 'served') setBanner({ kind: 'ok', title: `${who}`, sub: `${meal === 'breakfast' ? 'Breakfast' : 'Lunch'} served · ${sub}`, undoId: r.id });
      else setBanner({ kind: 'dup', title: `${who} already had ${meal} today`, sub: `Served at ${eat(r.served_at).slice(11)} · ${sub}` });
      void counts.refresh(true); void recent.refresh(true);
    } catch (e) { setBanner({ kind: 'err', title: (e as Error).message }); }
    finally { setBusy(false); setText(''); setTimeout(() => input.current?.focus(), 50); }
  };

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    if (isCardNo(t)) { void serve(t); return; }
    const list = found.data ?? [];
    if (list.length === 1) void serve(list[0].card_no);
    else if (list.length === 0) setBanner({ kind: 'err', title: `No active card matches "${t}" at ${location?.name ?? 'this branch'}` });
    else setBanner({ kind: 'err', title: 'Several people match. Tap the right one below.' });
  };
  const undo = async (id: number) => {
    try { await api.mealUnserve(id); setBanner(null); void counts.refresh(true); void recent.refresh(true); }
    catch (e) { setBanner({ kind: 'err', title: (e as Error).message }); }
  };

  const tone = banner?.kind === 'ok' ? { bg: C.goodSoft, fg: C.good, icon: 'checkmark-circle' as const }
    : banner?.kind === 'dup' ? { bg: C.warnSoft, fg: C.warn, icon: 'alert-circle' as const } : { bg: C.badSoft, fg: C.bad, icon: 'close-circle' as const };

  return (
    <>
      <Text style={{ color: C.soft, marginBottom: 10 }}>Serving at <Text style={{ fontWeight: '800', color: C.ink }}>{location?.name ?? '…'}</Text>. Scan the card, or type the number or the name.</Text>
      <View style={{ maxWidth: 320 }}>
        <Segmented<MealKind> value={meal} onChange={setMeal} options={[{ value: 'breakfast', label: 'Breakfast' }, { value: 'lunch', label: 'Lunch' }]} />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderWidth: 2, borderColor: C.brand, borderRadius: R.lg, paddingHorizontal: 14, height: 58, marginBottom: 10, ...SHADOW }}>
        <Ionicons name="barcode-outline" size={24} color={C.brand} />
        <TextInput ref={input} value={text} onChangeText={setText} onSubmitEditing={submit} autoFocus autoCapitalize="characters" autoCorrect={false}
          placeholder="Card number or name" placeholderTextColor={C.faint} returnKeyType="go" blurOnSubmit={false} accessibilityLabel="Card number or name"
          style={{ flex: 1, fontSize: 20, fontWeight: '700', color: C.ink, paddingVertical: 0 }} />
        <Btn small icon="checkmark" label="Serve" loading={busy} disabled={!online || !text.trim()} onPress={submit} />
      </View>
      {!online && <Text style={{ color: C.bad, marginBottom: 8 }}>You are offline. Serving is paused until the connection returns.</Text>}

      {banner && (
        <View accessibilityLiveRegion="polite" style={{ backgroundColor: tone.bg, borderRadius: R.lg, padding: 16, marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ionicons name={tone.icon} size={34} color={tone.fg} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: tone.fg, fontWeight: '800', fontSize: 18 }}>{banner.title}</Text>
            {banner.sub ? <Text style={{ color: C.ink, marginTop: 2 }}>{banner.sub}</Text> : null}
          </View>
          {banner.undoId ? <Btn small kind="ghost" label="Undo" onPress={() => undo(banner.undoId as number)} /> : null}
        </View>
      )}

      {(found.data ?? []).length > 0 && (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          {(found.data ?? []).map((c, i) => {
            const allowed = meal === 'breakfast' ? c.has_breakfast : c.has_lunch;
            return (
              <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{c.full_name}</Text>
                  <Text style={{ color: C.soft, fontSize: 12 }}>{c.holder_type === 'student' ? (c.class_name || 'Student') : 'Staff'} · {c.card_no}</Text>
                </View>
                <Btn small kind={allowed ? 'primary' : 'ghost'} label={allowed ? `Serve ${meal}` : `No ${meal}`} disabled={!allowed || !online} onPress={() => serve(c.card_no)} />
              </View>
            );
          })}
        </Card>
      )}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
        <Stat icon="sunny" label="Breakfast served today" value={String(n('breakfast'))} sub={`${n('breakfast', 'student')} students · ${n('breakfast', 'staff')} staff`} />
        <Stat icon="restaurant" label="Lunch served today" value={String(n('lunch'))} sub={`${n('lunch', 'student')} students · ${n('lunch', 'staff')} staff`} />
      </View>

      <Card>
        <SectionTitle>Just served</SectionTitle>
        {(recent.data ?? []).length === 0 ? <Empty icon="restaurant-outline" text="Nobody has been served with a card yet today" /> : (recent.data ?? []).map((r: RecentServe) => (
          <Row key={r.id} style={{ paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{r.member?.full_name ?? '–'}</Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{r.member ? `${r.member.holder_type === 'student' ? (r.member.class_name || holderLabel('student')) : holderLabel('staff')} · ${r.member.card_no}` : ''} · {eat(r.served_at).slice(11)}</Text>
            </View>
            <Badge label={r.meal === 'breakfast' ? 'Breakfast' : 'Lunch'} fg={C.brandDark} bg={r.meal === 'breakfast' ? C.accentSoft : C.brandSoft} />
            <Pressable onPress={() => undo(r.id)} hitSlop={8} accessibilityLabel={`Undo ${r.meal} for ${r.member?.full_name ?? 'this person'}`}><Ionicons name="arrow-undo" size={18} color={C.faint} /></Pressable>
          </Row>
        ))}
      </Card>
    </>
  );
}
