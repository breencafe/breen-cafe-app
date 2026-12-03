import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, LayoutChangeEvent, Text, View, useWindowDimensions } from 'react-native';
import { C } from '@/lib/theme';
import { api } from '@/lib/api';
import { ugx } from '@/lib/money';
import { useAuth } from '@/context/Auth';
import { useCart } from '@/context/Cart';
import { usePolling } from '@/hooks/usePolling';
import { Btn, Chip, Empty, ErrorBanner, Screen, SearchField, Title } from '@/components/ui';
import { ClientCheckoutSheet } from '@/components/ClientCheckout';
import { ClientOrderSheet } from '@/components/ClientOrderSheet';
import { MenuTile } from '@/components/MenuTile';
import { NotifyCard } from '@/components/NotifyCard';

const GAP = 12;
const MIN_TILE = 160;

export default function Shop() {
  const { width } = useWindowDimensions();
  const { user, locations, location, switchLocation } = useAuth();
  const cart = useCart();
  const { data: menu, error, refresh } = usePolling(() => api.menu({ locationId: user?.location_id }), 30000, [user?.location_id]);
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [placed, setPlaced] = useState<number | null>(null);
  const [areaW, setAreaW] = useState(Math.max(320, width));

  // Customers don't have tables — default to pickup the first time they open this screen.
  useEffect(() => { if (cart.orderType === 'dine_in') cart.setOrderType('takeaway'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cats = useMemo(() => ['All', ...Array.from(new Set((menu ?? []).map((m) => m.category)))], [menu]);
  const items = useMemo(() => (menu ?? []).filter((m) =>
    m.available && (cat === 'All' || m.category === cat) && (!q || m.name.toLowerCase().includes(q.toLowerCase()))), [menu, cat, q]);
  const qtyOf = (id: number) => cart.lines.find((l) => l.item.id === id)?.qty ?? 0;

  const pad = width >= 900 ? 24 : 14;
  const inner = Math.max(200, areaW - pad * 2);
  const cols = Math.max(2, Math.floor((inner + GAP) / (MIN_TILE + GAP)));
  const tileW = (inner - GAP * (cols - 1)) / cols;
  const first = user?.name?.split(' ')[0];

  return (
    <Screen pad={false}>
      <View style={{ flex: 1, padding: pad, paddingBottom: 0 }} onLayout={(e: LayoutChangeEvent) => setAreaW(e.nativeEvent.layout.width)}>
        <Title sub="Pick what you fancy and we will have it ready."
          right={cart.count > 0 ? <Chip label="Clear" icon="close" onPress={cart.clear} /> : undefined}>
          {first ? `Hi ${first}, what are you having?` : 'Menu'}
        </Title>
        <NotifyCard />
        {error && <ErrorBanner text={error} onRetry={() => refresh()} />}
        {locations.length > 1 && (
          <View style={{ marginBottom: 10 }}>
            <Text style={{ color: C.soft, fontWeight: '600', marginBottom: 6 }}>Ordering from</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {locations.map((l) => <Chip key={l.id} label={l.name} icon="location" active={location?.id === l.id} onPress={() => { void switchLocation(l.id); }} />)}
            </View>
          </View>
        )}
        <SearchField value={q} onChangeText={setQ} placeholder="Search the menu" />
        <View style={{ height: 46 }}>
          <FlatList horizontal data={cats} keyExtractor={(c) => c} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}
            renderItem={({ item: c }) => <Chip label={c} active={cat === c} onPress={() => setCat(c)} />} />
        </View>
        <FlatList key={cols} data={items} numColumns={cols} keyExtractor={(m) => String(m.id)}
          columnWrapperStyle={{ gap: GAP }} contentContainerStyle={{ gap: GAP, paddingTop: 8, paddingBottom: 100 }}
          renderItem={({ item: m }) => <MenuTile item={m} qty={qtyOf(m.id)} width={tileW} onAdd={() => cart.add(m)} onDec={() => cart.dec(m.id)} />}
          ListEmptyComponent={<Empty text="No menu items match your search" />} />

        {cart.count > 0 && (
          <View style={{ position: 'absolute', left: pad, right: pad, bottom: 14, alignItems: width >= 900 ? 'center' : 'stretch' }}>
            <Btn kind="accent" icon="cart" style={width >= 900 ? { minWidth: 420 } : undefined} onPress={() => setOpen(true)}
              label={`View order · ${cart.count} item${cart.count === 1 ? '' : 's'} · ${ugx(cart.totals.total)}`} />
          </View>
        )}
      </View>

      <ClientCheckoutSheet visible={open} onClose={() => setOpen(false)}
        onPlaced={(id) => { setOpen(false); setPlaced(id); void refresh(true); }} />
      <ClientOrderSheet orderId={placed} onClose={() => setPlaced(null)} />
    </Screen>
  );
}
