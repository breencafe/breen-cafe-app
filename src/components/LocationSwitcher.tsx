import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import { C, R } from '@/lib/theme';
import { ErrorBanner, Sheet } from './ui';

/** Shows which branch you are working at. The owner and managers can switch; everyone else sees it as a label. */
export function LocationSwitcher({ collapsed }: { collapsed?: boolean }) {
  const { user, location, locations, switchLocation } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!user || user.role === 'client' || !location) return null;
  const canSwitch = (user.role === 'owner' || user.role === 'manager') && locations.length > 1;

  const pick = async (id: number) => {
    if (id === location.id) { setOpen(false); return; }
    setBusy(true); setErr(null);
    try { await switchLocation(id); setOpen(false); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <>
      <Pressable disabled={!canSwitch} onPress={() => setOpen(true)} accessibilityRole={canSwitch ? 'button' : 'text'} accessibilityLabel={`Location: ${location.name}${canSwitch ? '. Tap to change' : ''}`}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-start', gap: 8,
          marginHorizontal: collapsed ? 10 : 12, marginBottom: 14, paddingVertical: 9, paddingHorizontal: collapsed ? 0 : 12,
          borderRadius: 12, backgroundColor: pressed ? C.sidebarActive : C.sidebarHover, borderWidth: 1, borderColor: C.sidebarLine,
        })}>
        <Ionicons name="location" size={18} color={C.accent} />
        {!collapsed && <Text style={{ flex: 1, color: '#fff', fontWeight: '700' }} numberOfLines={1}>{location.name}</Text>}
        {!collapsed && canSwitch && <Ionicons name="swap-horizontal" size={16} color={C.sidebarText} />}
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title="Working at which branch?">
        {err && <ErrorBanner text={err} />}
        <Text style={{ color: C.soft, marginBottom: 12 }}>Orders, the cash drawer and school meals follow the branch you pick. Your own staff accounts and the menu are shared.</Text>
        {locations.map((l) => {
          const on = l.id === location.id;
          return (
            <Pressable key={l.id} disabled={busy} onPress={() => pick(l.id)} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: R.lg, borderWidth: on ? 2 : 1, borderColor: on ? C.brand : C.line, backgroundColor: on ? C.brandSoft : C.card, marginBottom: 8 }}>
              <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: on ? C.brand : C.mute, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="location" size={20} color={on ? C.onBrand : C.soft} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }}>{l.name}</Text>
                <Text style={{ color: C.soft, fontSize: 12 }}>Card prefix {l.code}</Text>
              </View>
              {on && <Ionicons name="checkmark-circle" size={22} color={C.brand} />}
            </Pressable>
          );
        })}
      </Sheet>
    </>
  );
}
