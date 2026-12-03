import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import * as Print from 'expo-print';
import { api } from '@/lib/api';
import { cardsHtml, holderLabel, parseBulk } from '@/lib/cards';
import { C } from '@/lib/theme';
import type { HolderType, MealCard, MealClass } from '@/lib/types';
import { useAuth } from '@/context/Auth';
import { Badge, Btn, Card, Chip, ErrorBanner, Field, Row, Sheet, SuccessBanner } from '@/components/ui';

type Common = { classes: MealClass[]; onClose: () => void; onSaved: () => void };

function usePrint() {
  const { settings, locations } = useAuth();
  const locName = (id: number) => locations.find((l) => l.id === id)?.name ?? '';
  return (cards: MealCard[]) => Print.printAsync({ html: cardsHtml(cards, locName, settings.cafe_name) });
}

function EntitlementRow({ b, l, setB, setL }: { b: boolean; l: boolean; setB: (v: boolean) => void; setL: (v: boolean) => void }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ color: C.soft, fontWeight: '600', marginBottom: 6 }}>Meals included</Text>
      <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: C.ink }}>Breakfast</Text><Switch value={b} onValueChange={setB} trackColor={{ true: C.brand, false: C.line }} /></Row>
      <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: C.ink }}>Lunch</Text><Switch value={l} onValueChange={setL} trackColor={{ true: C.brand, false: C.line }} /></Row>
    </View>
  );
}

/** Issue one card, or edit / reissue / switch off an existing one. */
export function CardFormSheet({ card, classes, onClose, onSaved }: Common & { card: MealCard | 'new' | null }) {
  const { location, locations } = useAuth();
  const print = usePrint();
  const editing = card && card !== 'new' ? card : null;
  const [type, setType] = useState<HolderType>('student');
  const [name, setName] = useState('');
  const [cls, setCls] = useState('');
  const [b, setB] = useState(true);
  const [l, setL] = useState(true);
  const [active, setActive] = useState(true);
  const [loc, setLoc] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<MealCard | null>(null);

  useEffect(() => {
    if (!card) return;
    setErr(null); setMade(null);
    if (card === 'new') { setType('student'); setName(''); setCls(''); setB(true); setL(true); setActive(true); setLoc(location?.id ?? null); }
    else { setType(card.holder_type); setName(card.full_name); setCls(card.class_name); setB(card.has_breakfast); setL(card.has_lunch); setActive(card.active); setLoc(card.location_id); }
  }, [card, location?.id]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const save = () => run(async () => {
    if (editing) {
      await api.mealCardUpdate(editing.id, { full_name: name.trim(), class_name: editing.holder_type === 'student' ? cls : '', has_breakfast: b, has_lunch: l, active, location_id: loc ?? editing.location_id });
      onSaved(); onClose();
    } else {
      const created = await api.mealCardCreate({ location: loc, type, name: name.trim(), class: cls, breakfast: b, lunch: l });
      setMade(created); onSaved();
    }
  });
  const reissue = () => run(async () => { if (editing) { const n = await api.mealCardReissue(editing.id); setMade(n); onSaved(); } });
  const open = !!card;

  return (
    <Sheet visible={open} onClose={onClose} title={editing ? 'Meal card' : 'Issue a meal card'}
      footer={made ? undefined : <Btn label={editing ? 'Save changes' : 'Issue card'} loading={busy} disabled={!name.trim()} onPress={save} />}>
      {err && <ErrorBanner text={err} />}
      {made ? (
        <>
          <SuccessBanner text={editing ? 'New number issued. The old number no longer works.' : 'Card issued'} />
          <Card style={{ alignItems: 'center' }}>
            <Text style={{ color: C.soft }}>{made.full_name} · {holderLabel(made.holder_type)}{made.class_name ? ` · ${made.class_name}` : ''}</Text>
            <Text style={{ fontSize: 30, fontWeight: '800', color: C.brandDark, marginTop: 6, letterSpacing: 1 }} selectable>{made.card_no}</Text>
          </Card>
          <Row style={{ flexWrap: 'wrap' }}>
            <Btn icon="print-outline" label="Print card" onPress={() => print([made]).catch((e: Error) => setErr(e.message))} />
            {!editing && <Btn kind="ghost" icon="add" label="Issue another" onPress={() => { setMade(null); setName(''); }} />}
            <Btn kind="ghost" label="Done" onPress={onClose} />
          </Row>
        </>
      ) : (
        <>
          {editing ? (
            <Row style={{ marginBottom: 12 }}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: C.brandDark, letterSpacing: 1 }} selectable>{editing.card_no}</Text>
              <Badge label={holderLabel(editing.holder_type)} fg={C.brand} bg={C.brandSoft} />
            </Row>
          ) : (
            <Row style={{ marginBottom: 12 }}>
              <Chip label="Student" icon="school" active={type === 'student'} onPress={() => setType('student')} />
              <Chip label="Staff" icon="briefcase" active={type === 'staff'} onPress={() => setType('staff')} />
            </Row>
          )}
          <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" placeholder="e.g. Aisha Nakato" />
          {(editing ? editing.holder_type : type) === 'student' && (
            <>
              <Field label="Class" value={cls} onChangeText={setCls} placeholder="e.g. P2" />
              <Row style={{ flexWrap: 'wrap', marginBottom: 12 }}>
                {classes.filter((c) => c.active).map((c) => <Chip key={c.id} label={c.name} active={cls === c.name} onPress={() => setCls(c.name)} />)}
              </Row>
            </>
          )}
          <EntitlementRow b={b} l={l} setB={setB} setL={setL} />
          {locations.length > 1 && (
            <View style={{ marginBottom: 12 }}>
              <Text style={{ color: C.soft, fontWeight: '600', marginBottom: 6 }}>{editing ? 'Branch (change to transfer)' : 'Branch'}</Text>
              <Row style={{ flexWrap: 'wrap' }}>{locations.map((x) => <Chip key={x.id} label={x.name} active={loc === x.id} onPress={() => setLoc(x.id)} />)}</Row>
            </View>
          )}
          {editing && (
            <>
              <Row style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                <Text style={{ color: C.ink }}>Card is active</Text>
                <Switch value={active} onValueChange={setActive} trackColor={{ true: C.brand, false: C.line }} />
              </Row>
              <Row style={{ flexWrap: 'wrap' }}>
                <Btn small kind="soft" icon="print-outline" label="Print card" onPress={() => print([editing]).catch((e: Error) => setErr(e.message))} />
                <Btn small kind="ghost" icon="refresh" label="Lost card? Issue new number" loading={busy} onPress={reissue} />
              </Row>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

/** Paste a list (from a spreadsheet or a register) and issue a card to everyone at once. */
export function BulkCardsSheet({ visible, classes, onClose, onSaved }: Common & { visible: boolean }) {
  const { location } = useAuth();
  const print = usePrint();
  const [type, setType] = useState<HolderType>('student');
  const [cls, setCls] = useState('');
  const [text, setText] = useState('');
  const [b, setB] = useState(true);
  const [l, setL] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ cards: MealCard[]; skipped: number } | null>(null);

  useEffect(() => { if (visible) { setErr(null); setDone(null); setText(''); } }, [visible]);
  const parsed = parseBulk(text, type === 'student' ? cls : '');

  const create = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.mealCardsBulk({ location: location?.id ?? null, type, rows: parsed.rows, breakfast: b, lunch: l });
      setDone({ cards: r.created, skipped: r.skipped }); onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={`Add many to ${location?.name ?? 'this branch'}`} tall
      footer={done ? undefined : <Btn label={parsed.rows.length ? `Issue ${parsed.rows.length} card${parsed.rows.length === 1 ? '' : 's'}` : 'Paste a list first'} loading={busy} disabled={!parsed.rows.length || parsed.rows.length > 500} onPress={create} />}>
      {err && <ErrorBanner text={err} />}
      {done ? (
        <>
          <SuccessBanner text={`${done.cards.length} card${done.cards.length === 1 ? '' : 's'} issued${done.skipped ? `, ${done.skipped} skipped because they already have a card` : ''}.`} />
          <Row style={{ flexWrap: 'wrap' }}>
            <Btn icon="print-outline" label="Print all new cards" disabled={!done.cards.length} onPress={() => print(done.cards).catch((e: Error) => setErr(e.message))} />
            <Btn kind="ghost" label="Done" onPress={onClose} />
          </Row>
        </>
      ) : (
        <>
          <Row style={{ marginBottom: 12 }}>
            <Chip label="Students" icon="school" active={type === 'student'} onPress={() => setType('student')} />
            <Chip label="Staff" icon="briefcase" active={type === 'staff'} onPress={() => setType('staff')} />
          </Row>
          {type === 'student' && (
            <View style={{ marginBottom: 12 }}>
              <Text style={{ color: C.soft, fontWeight: '600', marginBottom: 6 }}>Class for lines that do not name one</Text>
              <Row style={{ flexWrap: 'wrap' }}>{classes.filter((c) => c.active).map((c) => <Chip key={c.id} label={c.name} active={cls === c.name} onPress={() => setCls(cls === c.name ? '' : c.name)} />)}</Row>
            </View>
          )}
          <Field label="One person per line: Name, Class" value={text} onChangeText={setText} multiline autoCapitalize="words" style={{ marginBottom: 6 }}
            placeholder={type === 'student' ? 'Aisha Nakato, P2\nBen Okello, P3' : 'Mr Tom Kato\nMs Grace Auma'} />
          <Text style={{ color: parsed.rows.length > 500 ? C.bad : C.soft, marginBottom: 12 }}>
            {parsed.rows.length} {parsed.rows.length === 1 ? 'person' : 'people'} found{parsed.ignored ? ` · ${parsed.ignored} line${parsed.ignored === 1 ? '' : 's'} ignored (blank, a number only, or repeated)` : ''}{parsed.rows.length > 500 ? ' · add at most 500 at a time' : ''}
          </Text>
          <EntitlementRow b={b} l={l} setB={setB} setL={setL} />
        </>
      )}
    </Sheet>
  );
}
