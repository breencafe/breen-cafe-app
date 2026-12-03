import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/context/Auth';
import { C, LAYOUT, SHADOW_LG } from '@/lib/theme';
import { Avatar, IconName } from './ui';
import { OfflineBanner } from '@/components/OfflineBanner';
import { EnvBanner } from '@/components/EnvBanner';
import { LocationSwitcher } from './LocationSwitcher';
import { OutboxBanner } from './OutboxBanner';
import { Logo } from '@/components/Logo';

export interface NavItem { key: string; title: string; icon: IconName; badge?: number }

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner', manager: 'Manager', cashier: 'Cashier', waiter: 'Waiter', kitchen: 'Kitchen', client: 'Customer', accountant: 'Accountant',
};

/**
 * App chrome: a permanent sidebar on tablets/desktops (collapsible to an icon rail),
 * and a top bar + slide-in sidebar on phones. Replaces the old bottom tab bar.
 */
export function Shell({ items, children }: { items: NavItem[]; children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  const wide = width >= LAYOUT.wideBreakpoint;
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const router = useRouter();
  const { settings } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);

  const active = items.find((i) => pathname === `/${i.key}` || pathname.startsWith(`/${i.key}/`));
  const go = (key: string) => { setOpen(false); if (!active || active.key !== key) router.navigate(`/${key}` as never); };

  // slide-in drawer for phones
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: open ? 1 : 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web' }).start();
  }, [open, slide]);
  useEffect(() => { if (wide) setOpen(false); }, [wide]);

  if (wide) {
    const w = collapsed ? LAYOUT.railW : LAYOUT.sidebarW;
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: C.bg }}>
        <View style={{ width: w, flexShrink: 0, backgroundColor: C.sidebar, borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.08)', paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 12) }}>
          <SidebarBody items={items} active={active?.key} onGo={go} collapsed={collapsed} name={settings.cafe_name}
            onToggle={() => setCollapsed((c) => !c)} />
        </View>
        <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}><EnvBanner /><OfflineBanner /><OutboxBanner />{children}</View>
      </View>
    );
  }

  const drawerW = Math.min(300, width * 0.82);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ paddingTop: insets.top, backgroundColor: C.sidebar }}>
        <View style={{ height: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 4 }}>
          <Pressable onPress={() => setOpen(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Open menu"
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="menu" size={26} color="#fff" />
            {items.some((i) => i.badge) && <View style={{ position: 'absolute', top: 9, right: 8, width: 9, height: 9, borderRadius: 5, backgroundColor: C.accent }} />}
          </Pressable>
          <Text style={{ flex: 1, color: '#fff', fontWeight: '700', fontSize: 17 }} numberOfLines={1}>{active?.title ?? settings.cafe_name}</Text>
          <View style={{ marginRight: 8 }}><Logo size={36} /></View>
        </View>
      </View>
      <EnvBanner />
      <OfflineBanner />
      <OutboxBanner />
      <View style={{ flex: 1 }}>{children}</View>

      {open && (
        <Pressable onPress={() => setOpen(false)} accessibilityLabel="Close menu" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
          <Animated.View style={{ flex: 1, backgroundColor: 'rgba(62,29,7,0.55)', opacity: slide }} />
        </Pressable>
      )}
      <Animated.View pointerEvents={open ? 'auto' : 'none'}
        style={[{
          position: 'absolute', top: 0, bottom: 0, left: 0, width: drawerW, backgroundColor: C.sidebar,
          paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 12),
          transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-drawerW - 10, 0] }) }],
        }, open && SHADOW_LG]}>
        <SidebarBody items={items} active={active?.key} onGo={go} name={settings.cafe_name} onClose={() => setOpen(false)} />
      </Animated.View>
    </View>
  );
}

function SidebarBody({ items, active, onGo, collapsed, name, onToggle, onClose }: {
  items: NavItem[]; active?: string; onGo: (k: string) => void; collapsed?: boolean; name: string;
  onToggle?: () => void; onClose?: () => void;
}) {
  const { user, signOut } = useAuth();
  return (
    <View style={{ flex: 1 }}>
      {/* brand */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: collapsed ? 0 : 18, justifyContent: collapsed ? 'center' : 'flex-start', marginBottom: 18 }}>
        <Logo size={collapsed ? 48 : 52} />
        {!collapsed && (
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }} numberOfLines={1}>{name || 'Breen Cafe'}</Text>
            <Text style={{ color: C.sidebarText, fontSize: 12 }}>{user ? ROLE_LABEL[user.role] : ''}</Text>
          </View>
        )}
        {onClose && <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close menu"><Ionicons name="close" size={22} color={C.sidebarText} /></Pressable>}
      </View>

      <LocationSwitcher collapsed={collapsed} />

      {/* navigation */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: collapsed ? 10 : 12, gap: 4 }} showsVerticalScrollIndicator={false}>
        {items.map((i) => <NavRow key={i.key} item={i} on={i.key === active} collapsed={!!collapsed} onPress={() => onGo(i.key)} />)}
      </ScrollView>

      {/* footer: collapse + account */}
      <View style={{ borderTopWidth: 1, borderTopColor: C.sidebarLine, paddingTop: 12, paddingHorizontal: collapsed ? 10 : 12, gap: 8 }}>
        {onToggle && (
          <Pressable onPress={onToggle} accessibilityRole="button" accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-start', gap: 12, height: 40, paddingHorizontal: collapsed ? 0 : 12, borderRadius: 10, backgroundColor: pressed ? C.sidebarHover : 'transparent' })}>
            <Ionicons name={collapsed ? 'chevron-forward' : 'chevron-back'} size={18} color={C.sidebarText} />
            {!collapsed && <Text style={{ color: C.sidebarText, fontWeight: '600', fontSize: 13 }}>Collapse</Text>}
          </Pressable>
        )}
        {user && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: collapsed ? 'center' : 'flex-start', paddingHorizontal: collapsed ? 0 : 6 }}>
            <Avatar name={user.name} size={36} />
            {!collapsed && (
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#fff', fontWeight: '700' }} numberOfLines={1}>{user.name}</Text>
                <Text style={{ color: C.sidebarText, fontSize: 12 }} numberOfLines={1}>{user.email}</Text>
              </View>
            )}
          </View>
        )}
        <Pressable onPress={() => { void signOut(); }} accessibilityRole="button" accessibilityLabel="Sign out"
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-start', gap: 12, height: 42, paddingHorizontal: collapsed ? 0 : 12, borderRadius: 10, backgroundColor: pressed ? C.sidebarHover : 'transparent' })}>
          <Ionicons name="log-out-outline" size={20} color="#F4B3AD" />
          {!collapsed && <Text style={{ color: '#F4B3AD', fontWeight: '700' }}>Sign out</Text>}
        </Pressable>
      </View>
    </View>
  );
}

function NavRow({ item, on, collapsed, onPress }: { item: NavItem; on: boolean; collapsed: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={item.title}
      style={(state) => {
        const hovered = (state as unknown as { hovered?: boolean }).hovered;
        return {
          flexDirection: 'row', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-start', gap: 12,
          height: 46, paddingHorizontal: collapsed ? 0 : 12, borderRadius: 12,
          backgroundColor: on ? C.sidebarActive : state.pressed || hovered ? C.sidebarHover : 'transparent',
        };
      }}>
      {on && !collapsed && <View style={{ position: 'absolute', left: -12, top: 10, bottom: 10, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: C.accent }} />}
      <View>
        <Ionicons name={item.icon} size={21} color={on ? C.accent : C.sidebarText} />
        {collapsed && !!item.badge && <View style={{ position: 'absolute', top: -4, right: -6, width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent }} />}
      </View>
      {!collapsed && <Text style={{ flex: 1, color: on ? '#fff' : C.sidebarText, fontWeight: on ? '700' : '600', fontSize: 15 }}>{item.title}</Text>}
      {!collapsed && !!item.badge && (
        <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.onAccent, fontWeight: '800', fontSize: 12 }}>{item.badge}</Text>
        </View>
      )}
    </Pressable>
  );
}
