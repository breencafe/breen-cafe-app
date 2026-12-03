import React, { useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleProp, StyleSheet, Text,
  TextInput, TextInputProps, View, ViewStyle, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, GLASS, LAYOUT, R, SHADOW, SHADOW_LG, themeVersion } from '@/lib/theme';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** True when the permanent sidebar is showing (tablet / desktop widths). */
export function useIsWide() {
  const { width } = useWindowDimensions();
  return width >= LAYOUT.wideBreakpoint;
}

/** Page container. The Shell above it already handles the safe area, so this only pads and (optionally) scrolls. */
export function Screen({ children, scroll = false, pad = true, style }: {
  children: React.ReactNode; scroll?: boolean; pad?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const wide = useIsWide();
  const p = wide ? 24 : 14;
  return scroll
    ? (
      <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={[pad && { padding: p }, { paddingBottom: 48 }]} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    )
    : <View style={[{ flex: 1, backgroundColor: C.bg }, pad && { padding: p }, style]}>{children}</View>;
}

export function Title({ children, right, sub }: { children: React.ReactNode; right?: React.ReactNode; sub?: string }) {
  return (
    <View style={s.titleRow}>
      <View style={{ flex: 1 }}>
        <Text style={s.title}>{children}</Text>
        {sub ? <Text style={s.titleSub}>{sub}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
      <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{children}</Text>
      {right}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (!onPress) return <View style={[s.card, style]}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole={Platform.OS === 'web' ? undefined : 'button'} style={({ pressed }) => [s.card, pressed && { opacity: 0.88, transform: [{ scale: 0.995 }] }, style]}>
      {children}
    </Pressable>
  );
}

type BtnKind = 'primary' | 'accent' | 'ghost' | 'danger' | 'good' | 'soft';
export function Btn({ label, onPress, kind = 'primary', icon, disabled, loading, small, style }: {
  label: string; onPress: () => void; kind?: BtnKind; icon?: IconName; disabled?: boolean; loading?: boolean;
  small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const palette: Record<BtnKind, { bg: string; fg: string; border?: string }> = {
    primary: { bg: C.brand, fg: C.onBrand }, accent: { bg: C.accent, fg: C.onAccent }, good: { bg: C.solidGood, fg: '#fff' },
    danger: { bg: C.solidBad, fg: '#fff' }, ghost: { bg: C.card, fg: C.brand, border: C.line },
    soft: { bg: C.brandSoft, fg: C.brandDark },
  };
  const p = palette[kind];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ disabled: !!off }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: p.bg, borderColor: p.border ?? p.bg, opacity: off ? 0.45 : pressed ? 0.85 : 1 }, style]}>
      {loading ? <ActivityIndicator color={p.fg} /> : (
        <>
          {icon && <Ionicons name={icon} size={small ? 15 : 18} color={p.fg} />}
          <Text style={[s.btnText, small && { fontSize: 13 }, { color: p.fg }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function IconBtn({ icon, onPress, color = C.ink, bg = C.card, size = 20, label, style }: {
  icon: IconName; onPress: () => void; color?: string; bg?: string; size?: number; label: string; style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole={Platform.OS === 'web' ? undefined : 'button'} accessibilityLabel={label} hitSlop={6}
      style={({ pressed }) => [{ width: 40, height: 40, borderRadius: 12, backgroundColor: bg, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 }, style]}>
      <Ionicons name={icon} size={size} color={color} />
    </Pressable>
  );
}

export function Chip({ label, active, onPress, icon, tone }: {
  label: string; active?: boolean; onPress?: () => void; icon?: IconName; tone?: 'warn' | 'bad';
}) {
  const bg = active ? C.brand : tone === 'bad' ? C.badSoft : tone === 'warn' ? C.warnSoft : C.card;
  const fg = active ? C.onBrand : tone === 'bad' ? C.bad : tone === 'warn' ? C.warn : C.ink;
  return (
    <Pressable onPress={onPress} accessibilityRole={Platform.OS === 'web' ? undefined : 'button'} accessibilityState={{ selected: !!active }}
      style={[s.chip, { backgroundColor: bg, borderColor: active ? C.brand : C.line }]}>
      {icon && <Ionicons name={icon} size={14} color={fg} />}
      <Text style={{ color: fg, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, fg, bg }: { label: string; fg: string; bg: string }) {
  return <View style={[s.badge, { backgroundColor: bg }]}><Text style={{ color: fg, fontSize: 12, fontWeight: '700' }}>{label}</Text></View>;
}

export function Avatar({ name, size = 38, bg = C.accent, fg = C.onAccent }: { name: string; size?: number; bg?: string; fg?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: fg, fontWeight: '800', fontSize: size * 0.38 }}>{initials}</Text>
    </View>
  );
}

export function Field({ label, error, style, ...rest }: TextInputProps & { label?: string; error?: string }) {
  const [focus, setFocus] = useState(false);
  const [show, setShow] = useState(false);
  const secure = !!rest.secureTextEntry;
  return (
    <View style={[{ marginBottom: 12 }, style as StyleProp<ViewStyle>]}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <View>
        <TextInput
          placeholderTextColor={C.faint}
          {...rest}
          secureTextEntry={secure && !show}
          onFocus={(e) => { setFocus(true); rest.onFocus?.(e); }}
          onBlur={(e) => { setFocus(false); rest.onBlur?.(e); }}
          style={[s.input, secure && { paddingRight: 44 }, rest.multiline && { height: 76, textAlignVertical: 'top' },
            focus && { borderColor: C.brand, backgroundColor: C.card }, error ? { borderColor: C.bad } : null]} />
        {secure && (
          <Pressable onPress={() => setShow((v) => !v)} hitSlop={10} accessibilityLabel={show ? 'Hide password' : 'Show password'}
            style={{ position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center' }}>
            <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={C.soft} />
          </Pressable>
        )}
      </View>
      {error ? <Text style={{ color: C.bad, fontSize: 12, marginTop: 3 }}>{error}</Text> : null}
    </View>
  );
}


export function DateField({ label, value, onChangeText, placeholder = 'YYYY-MM-DD', allowClear = false, error, style, autoCapitalize: _ac }: {
  label?: string; value: string; onChangeText: (v: string) => void; placeholder?: string; allowClear?: boolean; error?: string; style?: StyleProp<ViewStyle>; autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}) {
  const [open, setOpen] = React.useState(false);
  const parseRef = (v: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    if (m) return { y: Number(m[1]), m: Number(m[2]) - 1 };
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() };
  };
  const [cursor, setCursor] = React.useState(() => parseRef(value));

  const openPicker = () => { setCursor(parseRef(value)); setOpen(true); };
  const shiftMonth = (delta: number) => {
    setCursor((c) => {
      const d = new Date(c.y, c.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  };
  const firstDow = new Date(cursor.y, cursor.m, 1).getDay();
  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pick = (day: number) => {
    onChangeText(`${cursor.y}-${pad2(cursor.m + 1)}-${pad2(day)}`);
    setOpen(false);
  };
  const pickToday = () => {
    const t = new Date();
    onChangeText(`${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`);
    setOpen(false);
  };

  return (
    <View style={[{ marginBottom: 12 }, style]}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={C.faint}
          autoCapitalize="none"
          style={[s.input, { flex: 1 }, error ? { borderColor: C.bad } : null]}
        />
        <Pressable
          onPress={openPicker}
          accessibilityRole="button"
          accessibilityLabel={`Pick date for ${label || 'date'}`}
          style={({ pressed }) => [
            { width: 42, height: 42, borderRadius: 10, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
            pressed && { opacity: 0.7 },
          ]}
        >
          <Ionicons name="calendar-outline" size={20} color={C.brand} />
        </Pressable>
      </View>
      {error ? <Text style={{ color: C.bad, fontSize: 12, marginTop: 4 }}>{error}</Text> : null}

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          <Pressable onPress={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 340, backgroundColor: C.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: C.line }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Pressable onPress={() => shiftMonth(-1)} style={{ padding: 6 }}><Ionicons name="chevron-back" size={20} color={C.ink} /></Pressable>
              <Text style={{ fontWeight: '800', fontSize: 15, color: C.ink }}>{monthLabel}</Text>
              <Pressable onPress={() => shiftMonth(1)} style={{ padding: 6 }}><Ionicons name="chevron-forward" size={20} color={C.ink} /></Pressable>
            </View>
            <View style={{ flexDirection: 'row', marginBottom: 6 }}>
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                <Text key={d} style={{ flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '700', color: C.soft }}>{d}</Text>
              ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {Array.from({ length: firstDow }).map((_, i) => <View key={`e-${i}`} style={{ width: '14.28%', height: 36 }} />)}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const iso = `${cursor.y}-${pad2(cursor.m + 1)}-${pad2(day)}`;
                const selected = value.trim() === iso;
                return (
                  <Pressable
                    key={day}
                    onPress={() => pick(day)}
                    style={{ width: '14.28%', height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: selected ? C.brand : 'transparent' }}
                  >
                    <Text style={{ fontWeight: selected ? '800' : '500', color: selected ? C.onBrand : C.ink, fontSize: 13 }}>{day}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12, gap: 8 }}>
              <Btn small kind="soft" label="Today" onPress={pickToday} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {allowClear && <Btn small kind="ghost" label="Clear" onPress={() => { onChangeText(''); setOpen(false); }} />}
                <Btn small kind="ghost" label="Close" onPress={() => setOpen(false)} />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

export function SearchField({ value, onChangeText, placeholder = 'Search…', style }: {
  value: string; onChangeText: (t: string) => void; placeholder?: string; style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.search, style]}>
      <Ionicons name="search" size={18} color={C.faint} />
      <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={C.faint}
        autoCapitalize="none" autoCorrect={false}
        style={{ flex: 1, fontSize: 15, color: C.ink, paddingVertical: 0, ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null) }} />
      {value ? <Pressable onPress={() => onChangeText('')} hitSlop={10} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={18} color={C.faint} /></Pressable> : null}
    </View>
  );
}

export const Row = ({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) =>
  <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>{children}</View>;

export function KV({ k, v, bold, color }: { k: string; v: string; bold?: boolean; color?: string }) {
  return (
    <View style={s.kv}>
      <Text style={[{ color: C.soft, fontSize: 14 }, bold && { color: C.ink, fontWeight: '800', fontSize: 16 }]}>{k}</Text>
      <Text style={[{ color: color ?? C.ink, fontSize: 14, fontWeight: '600' }, bold && { fontWeight: '800', fontSize: 16 }]}>{v}</Text>
    </View>
  );
}

/** Metric tile with an icon, a value and an optional change versus the previous period. */
export function Stat({ label, value, sub, color, icon, delta, goodWhenUp = true }: {
  label: string; value: string; sub?: string; color?: string; icon?: IconName;
  delta?: number | null; goodWhenUp?: boolean;
}) {
  const up = (delta ?? 0) > 0;
  const flat = delta == null || Math.abs(delta) < 0.5;
  const positive = flat ? null : goodWhenUp ? up : !up;
  return (
    <View style={s.stat}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: C.soft, fontSize: 13, fontWeight: '600', flex: 1 }}>{label}</Text>
        {icon ? (
          <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: C.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={17} color={C.brand} />
          </View>
        ) : null}
      </View>
      <Text style={{ color: color ?? C.ink, fontSize: 24, fontWeight: '800', marginTop: 6 }} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
        {delta != null && !flat && (
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: positive ? C.goodSoft : C.badSoft, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, gap: 2 }}>
            <Ionicons name={up ? 'arrow-up' : 'arrow-down'} size={11} color={positive ? C.good : C.bad} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: positive ? C.good : C.bad }}>{Math.abs(Math.round(delta))}%</Text>
          </View>
        )}
        {sub ? <Text style={{ color: C.soft, fontSize: 12 }}>{sub}</Text> : null}
      </View>
    </View>
  );
}

/** − 2 + quantity control. */
export function Stepper({ value, onInc, onDec, small }: { value: number; onInc: () => void; onDec: () => void; small?: boolean }) {
  const sz = small ? 28 : 34;
  const btn = { width: sz, height: sz, borderRadius: sz / 3, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' } as const;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable onPress={onDec} style={btn} accessibilityLabel="Decrease quantity"><Ionicons name="remove" size={16} color={C.ink} /></Pressable>
      <Text style={{ minWidth: 20, textAlign: 'center', fontWeight: '800', color: C.ink }}>{value}</Text>
      <Pressable onPress={onInc} style={btn} accessibilityLabel="Increase quantity"><Ionicons name="add" size={16} color={C.ink} /></Pressable>
    </View>
  );
}

export function Empty({ icon = 'cafe-outline', text, action }: { icon?: IconName; text: string; action?: React.ReactNode }) {
  return (
    <View style={{ alignItems: 'center', padding: 40, gap: 12 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: C.mute, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={30} color={C.faint} />
      </View>
      <Text style={{ color: C.soft, textAlign: 'center', maxWidth: 280 }}>{text}</Text>
      {action}
    </View>
  );
}

export function ErrorBanner({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <View style={s.err}>
      <Ionicons name="alert-circle" size={18} color={C.bad} />
      <Text style={{ color: C.bad, flex: 1 }}>{text}</Text>
      {onRetry ? <Pressable onPress={onRetry}><Text style={{ color: C.bad, fontWeight: '800' }}>Retry</Text></Pressable> : null}
    </View>
  );
}

export function SuccessBanner({ text }: { text: string }) {
  return (
    <View style={[s.err, { backgroundColor: C.goodSoft }]}>
      <Ionicons name="checkmark-circle" size={18} color={C.good} />
      <Text style={{ color: C.good, flex: 1, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

/** Bottom sheet on phones, centred dialog on wide screens. */
export function Sheet({ visible, onClose, title, children, footer, tall }: {
  visible: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode; tall?: boolean;
}) {
  const wide = useIsWide();
  return (
    <Modal visible={visible} animationType={wide ? 'fade' : 'slide'} transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', alignItems: 'center' }}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[
          s.sheet, SHADOW_LG,
          wide ? { width: 600, maxWidth: '94%', borderRadius: R.xl, maxHeight: '90%' }
            : { width: '100%', borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, maxHeight: '92%' },
          tall && !wide && { height: '92%' },
        ]}>
          {!wide && <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.line, marginTop: 8 }} />}
          <View style={s.sheetHead}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink, flex: 1 }}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close"><Ionicons name="close" size={24} color={C.soft} /></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>{children}</ScrollView>
          {footer ? <View style={s.sheetFoot}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: string; badge?: number }[]; onChange: (v: T) => void;
}) {
  return (
    <View style={s.seg}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={[s.segItem, on && { backgroundColor: C.card, ...SHADOW }]}>
            <Text style={{ color: on ? C.brandDark : C.soft, fontWeight: on ? '800' : '600', fontSize: 13 }}>
              {o.label}{o.badge ? `  ${o.badge}` : ''}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const digits = (v: string) => v.replace(/[^0-9]/g, '');
export const asInt = (v: string) => Math.floor(Number(digits(v)) || 0);

const buildStyles = () => StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, gap: 12 },
  title: { fontSize: 26, fontWeight: '800', color: C.brandDark, letterSpacing: -0.4 },
  titleSub: { fontSize: 14, color: C.soft, marginTop: 2 },
  card: { backgroundColor: C.card, borderRadius: R.lg, padding: 16, borderWidth: 1, borderColor: C.line, marginBottom: 12, ...SHADOW, ...(Platform.OS === 'web' ? GLASS : {}) },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, paddingHorizontal: 18, borderRadius: R.md, borderWidth: 1 },
  btnSmall: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  btnText: { fontSize: 15, fontWeight: '700' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1 },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  label: { fontSize: 13, fontWeight: '600', color: C.soft, marginBottom: 5 },
  input: { backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line, borderRadius: R.md, paddingHorizontal: 13, paddingVertical: 12, fontSize: 16, color: C.ink },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: R.md, paddingHorizontal: 14, height: 48, marginBottom: 10, ...(Platform.OS === 'web' ? GLASS : {}) },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  stat: { flexBasis: 200, flexGrow: 1, backgroundColor: C.card, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, padding: 16, ...SHADOW, ...(Platform.OS === 'web' ? GLASS : {}) },
  err: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.badSoft, padding: 12, borderRadius: R.md, marginBottom: 10 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: C.overlay, ...(Platform.OS === 'web' ? GLASS : {}) },
  sheet: { backgroundColor: C.card, overflow: 'hidden', borderWidth: 1, borderColor: C.line, ...(Platform.OS === 'web' ? GLASS : {}) },
  sheetHead: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: C.line },
  sheetFoot: { padding: 14, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card, gap: 8 },
  seg: { flexDirection: 'row', backgroundColor: C.mute, borderRadius: R.md, padding: 4, marginBottom: 12, borderWidth: 1, borderColor: C.line, ...(Platform.OS === 'web' ? GLASS : {}) },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10 },
});

/** Styles read colours from the live theme, so they are rebuilt (once) after each theme change. */
let styleCache: ReturnType<typeof buildStyles> | null = null;
let styleVersion = -1;
const s = new Proxy({} as ReturnType<typeof buildStyles>, {
  get: (_t, key: string) => {
    if (!styleCache || styleVersion !== themeVersion()) { styleCache = buildStyles(); styleVersion = themeVersion(); }
    return (styleCache as Record<string, unknown>)[key];
  },
});
