import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import { useNetwork } from '@/context/Network';
import { useOutbox } from '@/context/Outbox';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Badge, Btn, Empty, Row, Sheet } from './ui';

const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** List of orders saved on this phone, with send, retry and discard. */
export function OutboxSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { items, syncing, syncNow, retry, discard } = useOutbox();
  const { online } = useNetwork();
  const [sure, setSure] = useState<string | null>(null);
  useEffect(() => { if (!visible) setSure(null); }, [visible]);
  return (
    <Sheet visible={visible} onClose={onClose} title={`Saved orders (${items.length})`}
      footer={<Btn icon="cloud-upload-outline" label={syncing ? 'Sending…' : online ? 'Send now' : 'Waiting for internet'} loading={syncing} disabled={!online || !items.some((i) => i.status === 'pending')} onPress={() => { void syncNow(); }} />}>
      <Text style={{ color: C.soft, marginBottom: 12 }}>These orders are kept safely on this phone and go to the kitchen as soon as the internet is back. Sending the same order twice can never create a duplicate.</Text>
      {items.length === 0 && <Empty icon="checkmark-done-outline" text="Nothing is waiting. All orders have been sent." />}
      {items.map((i) => (
        <View key={i.id} style={{ backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: i.status === 'failed' ? C.bad : C.line, padding: 12, marginBottom: 10 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '800', color: C.ink }}>Saved at {hhmm(i.savedAt)}</Text>
            <Text style={{ fontWeight: '800', color: C.ink }}>{ugx(i.total)}</Text>
          </Row>
          <Text style={{ color: C.soft, marginTop: 2 }}>{i.summary}</Text>
          <Row style={{ marginTop: 8, flexWrap: 'wrap' }}>
            {i.status === 'failed' ? <Badge label="Needs attention" fg={C.bad} bg={C.badSoft} /> : <Badge label={i.attempts ? `Waiting · tried ${i.attempts}×` : 'Waiting to send'} fg={C.warn} bg={C.warnSoft} />}
            {i.order.payments?.length ? <Badge label="Paid" fg={C.good} bg={C.goodSoft} /> : null}
          </Row>
          {i.status === 'failed' && !!i.error && <Text style={{ color: C.bad, marginTop: 6 }}>{i.error}</Text>}
          <Row style={{ marginTop: 10 }}>
            {i.status === 'failed' && <Btn small kind="soft" icon="refresh" label="Try again" onPress={() => retry(i.id)} />}
            {sure === i.id
              ? <Btn small kind="danger" icon="trash" label="Tap to confirm discard" onPress={() => { discard(i.id); setSure(null); }} />
              : <Btn small kind="ghost" icon="trash-outline" label="Discard" onPress={() => setSure(i.id)} />}
          </Row>
        </View>
      ))}
    </Sheet>
  );
}

/** Strip under the top bar while orders are waiting to be sent (admins only; customers never save orders offline). */
export function OutboxBanner() {
  const { user } = useAuth();
  const { online } = useNetwork();
  const { items, pending, failed, syncing, lastSent } = useOutbox();
  const [open, setOpen] = useState(false);
  const [showSent, setShowSent] = useState(false);
  useEffect(() => {
    if (!lastSent) return;
    setShowSent(true); const t = setTimeout(() => setShowSent(false), 4000); return () => clearTimeout(t);
  }, [lastSent]);
  if (!user || !['owner', 'manager', 'cashier', 'waiter'].includes(user.role)) return null;

  let tone: { bg: string; icon: React.ComponentProps<typeof Ionicons>['name']; text: string } | null = null;
  if (failed > 0) tone = { bg: C.solidBad, icon: 'alert-circle', text: `${failed} saved order${failed === 1 ? '' : 's'} need${failed === 1 ? 's' : ''} attention` };
  else if (pending > 0) tone = { bg: C.solidWarn, icon: syncing ? 'sync' : 'save', text: syncing ? `Sending ${pending} saved order${pending === 1 ? '' : 's'}…` : `${pending} order${pending === 1 ? '' : 's'} saved on this phone${online ? ', sending…' : ', will send when the internet is back'}` };
  else if (showSent && lastSent) tone = { bg: C.solidGood, icon: 'checkmark-circle', text: `${lastSent.count} saved order${lastSent.count === 1 ? ' was' : 's were'} sent to the kitchen` };
  if (!tone && items.length === 0) return <OutboxSheet visible={open} onClose={() => setOpen(false)} />;

  return (
    <>
      {tone && (
        <View accessibilityLiveRegion="polite" style={{ backgroundColor: tone.bg, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Ionicons name={tone.icon} size={18} color="#fff" />
          <Text style={{ color: '#fff', fontWeight: '700', flex: 1 }}>{tone.text}</Text>
          {items.length > 0 && (
            <Pressable onPress={() => setOpen(true)} accessibilityRole="button" style={{ backgroundColor: 'rgba(255,255,255,0.22)', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>View</Text>
            </Pressable>
          )}
        </View>
      )}
      <OutboxSheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}
