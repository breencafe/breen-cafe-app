import React, { useMemo, useState } from 'react';
import { FlatList, LayoutChangeEvent, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C } from '@/lib/theme';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { useAuth } from '@/context/Auth';
import { useCart } from '@/context/Cart';
import { usePolling } from '@/hooks/usePolling';
import { Btn, Chip, Empty, ErrorBanner, Screen, SearchField, Title } from '@/components/ui';
import { CheckoutSheet } from '@/components/CheckoutSheet';
import { OrderDetailSheet } from '@/components/OrderDetail';
import { MenuTile } from '@/components/MenuTile';
import { CartPanel } from '@/components/CartPanel';

const GAP = 12;
const MIN_TILE = 160;

export default function Pos() {
  const { width } = useWindowDimensions();
  const showPanel = width >= 1100;
  const { user } = useAuth();
  const cart = useCart();
  const { data: menu, error, refresh } = usePolling(() => api.menu({ locationId: user?.location_id }), 30000, [user?.location_id], []);
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [placed, setPlaced] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [btNotice, setBtNotice] = useState<string | null>(null);
  const [gridW, setGridW] = useState(Math.max(320, width));

  const cats = useMemo(() => ['All', ...Array.from(new Set((menu ?? []).map((m) => m.category)))], [menu]);
  const items = useMemo(() => (menu ?? []).filter((m) =>
    (cat === 'All' || m.category === cat) && (!q || m.name.toLowerCase().includes(q.toLowerCase()))), [menu, cat, q]);
  const qtyOf = (id: number) => cart.lines.find((l) => l.item.id === id)?.qty ?? 0;

  const pad = showPanel ? 24 : width >= 900 ? 24 : 14;
  const inner = Math.max(200, gridW - pad * 2);
  const cols = Math.max(2, Math.floor((inner + GAP) / (MIN_TILE + GAP)));
  const tileW = (inner - GAP * (cols - 1)) / cols;
  const onLayout = (e: LayoutChangeEvent) => setGridW(e.nativeEvent.layout.width);

  return (
    <Screen pad={false} style={{ flexDirection: 'row' }}>
      <View style={{ flex: 1, padding: pad, paddingBottom: 0 }} onLayout={onLayout}>
        <Title sub={showPanel ? undefined : cart.count ? `${cart.count} in order` : undefined}
          right={!showPanel && cart.count > 0 ? <Chip label="Clear" icon="close" onPress={cart.clear} /> : undefined}>Sell</Title>
        {notice && (
          <Pressable onPress={() => setNotice(null)} accessibilityRole="button" style={{ backgroundColor: C.warnSoft, borderRadius: 14, padding: 12, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="save" size={20} color={C.warn} />
            <Text style={{ flex: 1, color: C.ink }}><Text style={{ fontWeight: '800' }}>Saved on this phone: </Text>{notice}. It goes to the kitchen when the internet returns. Tap to dismiss.</Text>
          </Pressable>
        )}
        {btNotice && (
          <Pressable onPress={() => setBtNotice(null)} accessibilityRole="button" style={{ backgroundColor: C.brandSoft, borderRadius: 14, padding: 12, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="print-outline" size={18} color={C.brand} />
            <Text style={{ flex: 1, color: C.ink, fontSize: 13 }}>{btNotice}</Text>
          </Pressable>
        )}
        {error && !notice && <ErrorBanner text={error} onRetry={() => refresh()} />}
        <SearchField value={q} onChangeText={setQ} placeholder="Search the menu" />
        <View style={{ height: 46 }}>
          <FlatList horizontal data={cats} keyExtractor={(c) => c} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}
            renderItem={({ item: c }) => <Chip label={c} active={cat === c} onPress={() => setCat(c)} />} />
        </View>
        <FlatList key={cols} data={items} numColumns={cols} keyExtractor={(m) => String(m.id)}
          columnWrapperStyle={{ gap: GAP }} contentContainerStyle={{ gap: GAP, paddingTop: 8, paddingBottom: showPanel ? 24 : 96 }}
          renderItem={({ item: m }) => (
            <MenuTile item={m} qty={qtyOf(m.id)} width={tileW} showStock onAdd={() => cart.add(m)} onDec={() => cart.dec(m.id)} />
          )}
          ListEmptyComponent={<Empty text="No menu items match your search" />} />

        {!showPanel && cart.count > 0 && (
          <View style={{ position: 'absolute', left: pad, right: pad, bottom: 14 }}>
            <Btn kind="accent" icon="cart" onPress={() => setOpen(true)}
              label={`View order · ${cart.count} item${cart.count === 1 ? '' : 's'} · ${ugx(cart.totals.total)}`} />
          </View>
        )}
      </View>

      {showPanel && <CartPanel onCheckout={() => setOpen(true)} />}

      <CheckoutSheet visible={open} onClose={() => setOpen(false)} onPlaced={(id, bt) => { setOpen(false); setPlaced(id); if (bt) setBtNotice(bt); void refresh(true); }}
        onQueued={(summary) => { setOpen(false); setNotice(summary); }} />
      <OrderDetailSheet orderId={placed} onClose={() => setPlaced(null)} />
    </Screen>
  );
}
