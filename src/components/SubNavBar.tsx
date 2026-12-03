import React, { useRef, useState } from 'react';
import { Dimensions, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { C, GLASS, R, SHADOW_LG } from '@/lib/theme';
import { Chip, useIsWide } from '@/components/ui';

export interface SubNavItem {
  href: string;
  label: string;
  icon: React.ComponentProps<typeof Chip>['icon'];
  match: (p: string) => boolean;
}

/**
 * Compact horizontal sub-navigation bar: shows `primary` items directly as chips
 * and collapses `more` items into an anchored dropdown menu.
 */
export function SubNavBar({ primary, more }: { primary: SubNavItem[]; more: SubNavItem[] }) {
  const router = useRouter();
  const path = usePathname();
  const wide = useIsWide();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<View>(null);

  const activeMore = more.find((i) => i.match(path));

  const openMenu = () => {
    const node = triggerRef.current;
    if (node && typeof node.measureInWindow === 'function') {
      node.measureInWindow((x, y, _w, h) => {
        const winW = Dimensions.get('window').width;
        const menuW = 240;
        const left = Math.max(12, Math.min(x, winW - menuW - 12));
        setAnchor({ top: y + h + 6, left });
        setOpen(true);
      });
    } else {
      setAnchor(null);
      setOpen(true);
    }
  };

  return (
    <View style={[{ borderBottomWidth: 1, borderBottomColor: C.line, backgroundColor: C.card }, Platform.OS === 'web' ? (GLASS as object) : null]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingHorizontal: wide ? 24 : 14, paddingVertical: 10, alignItems: 'center' }}
      >
        {primary.map((i) => (
          <Chip key={i.href} label={i.label} icon={i.icon} active={i.match(path)} onPress={() => router.navigate(i.href as never)} />
        ))}

        {more.length > 0 && (
          <View ref={triggerRef} collapsable={false}>
            <Pressable
              onPress={openMenu}
              accessibilityRole="button"
              accessibilityLabel={activeMore ? `More options, current: ${activeMore.label}` : 'More options'}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 999,
                borderWidth: 1,
                backgroundColor: activeMore ? C.accent : C.mute,
                borderColor: activeMore ? C.accent : C.line,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Ionicons
                name={activeMore?.icon ?? 'ellipsis-horizontal'}
                size={15}
                color={activeMore ? C.onAccent : C.ink}
              />
              <Text style={{ fontWeight: '700', fontSize: 13, color: activeMore ? C.onAccent : C.ink }}>
                {activeMore ? activeMore.label : 'More'}
              </Text>
              <Ionicons
                name={open ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={activeMore ? C.onAccent : C.soft}
              />
            </Pressable>
          </View>
        )}
      </ScrollView>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable
          onPress={() => setOpen(false)}
          style={{
            flex: 1,
            backgroundColor: anchor ? 'rgba(0,0,0,0.18)' : 'rgba(0,0,0,0.45)',
            justifyContent: anchor ? 'flex-start' : 'center',
            alignItems: anchor ? 'flex-start' : 'center',
            padding: anchor ? 0 : 16,
          }}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              {
                width: 240,
                maxHeight: Dimensions.get('window').height * 0.7,
                backgroundColor: C.card,
                borderRadius: R.lg,
                borderWidth: 1,
                borderColor: C.line,
                padding: 6,
                ...(anchor ? { position: 'absolute', top: anchor.top, left: anchor.left } : {}),
              },
              SHADOW_LG,
            ]}
          >
            <ScrollView showsVerticalScrollIndicator={false}>
              {more.map((i) => {
                const on = i.match(path);
                return (
                  <Pressable
                    key={i.href}
                    accessibilityRole="menuitem"
                    onPress={() => {
                      setOpen(false);
                      router.navigate(i.href as never);
                    }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: R.md,
                      backgroundColor: on ? C.brandSoft : pressed ? C.mute : 'transparent',
                    })}
                  >
                    <Ionicons name={i.icon} size={17} color={on ? C.brand : C.soft} />
                    <Text style={{ flex: 1, fontSize: 14, fontWeight: on ? '800' : '600', color: on ? C.brandDark : C.ink }}>
                      {i.label}
                    </Text>
                    {on && <Ionicons name="checkmark" size={16} color={C.brand} />}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
