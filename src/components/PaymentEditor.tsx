import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C } from '@/lib/theme';
import { METHODS, METHOD_LABEL, PayRow, needsReference, resolvePayments, ugx } from '@/lib/money';
import { Btn, Chip, Field, KV, Row, digits } from './ui';

let n = 0;
export const newRow = (method: PayRow['method'] = 'cash', amount = ''): PayRow => ({ id: `r${++n}`, method, amount, reference: '' });

/** Split-payment entry. Add as many rows as needed (cash + MoMo + card…); shows what's left and any change to hand back. */
export function PaymentEditor({ due, rows, onChange }: { due: number; rows: PayRow[]; onChange: (r: PayRow[]) => void }) {
  const res = resolvePayments(rows, due);
  const update = (id: string, patch: Partial<PayRow>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const fillRemaining = (id: string) => {
    const others = rows.filter((r) => r.id !== id).reduce((s, r) => s + (Math.floor(Number(digits(r.amount))) || 0), 0);
    update(id, { amount: String(Math.max(0, due - others)) });
  };
  return (
    <View>
      {rows.map((r, idx) => (
        <View key={r.id} style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginBottom: 10 }}>
          <Row style={{ flexWrap: 'wrap', marginBottom: 10 }}>
            {METHODS.map((m) => <Chip key={m} label={METHOD_LABEL[m]} active={r.method === m} onPress={() => update(r.id, { method: m })} />)}
          </Row>
          <Row>
            <Field style={{ flex: 1, marginBottom: 0 }} label={idx === 0 ? 'Amount (UGX)' : `Payment ${idx + 1} (UGX)`} keyboardType="number-pad"
              value={r.amount} onChangeText={(t) => update(r.id, { amount: digits(t) })} placeholder="0" />
            <Btn small kind="soft" label="Rest" onPress={() => fillRemaining(r.id)} style={{ marginTop: 18 }} />
            {rows.length > 1 && (
              <Pressable onPress={() => onChange(rows.filter((x) => x.id !== r.id))} style={{ marginTop: 18, padding: 6 }}>
                <Ionicons name="trash-outline" size={20} color={C.bad} />
              </Pressable>
            )}
          </Row>
          {needsReference(r.method) && (
            <Field style={{ marginTop: 10, marginBottom: 0 }} label="Transaction ID" value={r.reference} autoCapitalize="characters"
              onChangeText={(t) => update(r.id, { reference: t })} placeholder="e.g. MP260101.1234.A56789" />
          )}
        </View>
      ))}
      <Btn kind="ghost" icon="add" label="Split with another method" onPress={() => onChange([...rows, newRow('mtn_momo')])} small />
      <View style={{ marginTop: 12 }}>
        <KV k="Amount due" v={ugx(due)} />
        <KV k="Received" v={ugx(res.tendered)} />
        {res.change > 0 && <KV k="Change to give back" v={ugx(res.change)} bold color={C.good} />}
        {res.remaining > 0 && <KV k="Still to pay" v={ugx(res.remaining)} bold color={C.bad} />}
        {res.overpaidNonCash && <Text style={{ color: C.bad, marginTop: 4 }}>Mobile money / card amounts can't be more than what's due. Lower them or add cash.</Text>}
        {res.missingRef && <Text style={{ color: C.warn, marginTop: 4 }}>Enter the mobile money transaction ID.</Text>}
      </View>
    </View>
  );
}

export function paymentsReady(rows: PayRow[], due: number) {
  const r = resolvePayments(rows, due);
  return { ...r, ok: r.payments.length > 0 && r.remaining === 0 && !r.overpaidNonCash && !r.missingRef };
}