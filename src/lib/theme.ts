/**
 * Design tokens. Two palettes built from the Breen Cafe logo: warm cream, coffee brown and tan for the light theme,
 * and deep charcoal with glowing tan for the dark theme. `C` always holds the live colours and is switched by applyTheme().
 */
export type Palette = {
  dark: boolean;
  // canvas & surfaces
  bg: string; card: string; surface2: string; mute: string;
  ink: string; soft: string; faint: string; line: string;
  // brand (coffee brown in light, tan in dark) and the tan accent
  brand: string; brandDark: string; brandSoft: string; onBrand: string;
  accent: string; accentSoft: string; onAccent: string;
  red: string; redSoft: string;
  // sidebar and top bar: the logo's own brown in both themes, so the emblem sits flush on it
  sidebar: string; sidebarLine: string; sidebarHover: string; sidebarActive: string; sidebarText: string;
  // status colours: text/icons on soft backgrounds ...
  good: string; goodSoft: string; warn: string; warnSoft: string; bad: string; badSoft: string; info: string; infoSoft: string;
  // ... and solid backgrounds that always carry white text
  solidGood: string; solidWarn: string; solidBad: string;
  overlay: string;
};

export const LIGHT: Palette = {
  dark: false,
  bg: '#F3EDE6', card: 'rgba(255, 255, 255, 0.78)', surface2: 'rgba(255, 252, 248, 0.72)', mute: 'rgba(232, 222, 210, 0.65)',
  ink: '#2A1A0E', soft: '#6F5E4F', faint: '#A39485', line: 'rgba(124, 62, 16, 0.13)',
  brand: '#7C3E10', brandDark: '#3E1D07', brandSoft: '#F3E6D6', onBrand: '#FFFFFF',
  accent: '#EABA7D', accentSoft: '#FAF0E1', onAccent: '#1E1400',
  red: '#E2571B', redSoft: '#FFE6D8',
  sidebar: '#4B2208', sidebarLine: 'rgba(255,255,255,0.12)', sidebarHover: 'rgba(255,255,255,0.10)',
  sidebarActive: 'rgba(255,255,255,0.16)', sidebarText: '#E2CBAE',
  good: '#1F8F5F', goodSoft: '#DDF3E8', warn: '#B87300', warnSoft: '#FFF1D2', bad: '#C93C32', badSoft: '#FCE4E1', info: '#2B6CB0', infoSoft: '#DEEAF8',
  solidGood: '#1F8F57', solidWarn: '#B86E00', solidBad: '#C9302A',
  overlay: 'rgba(30,14,4,0.55)',
};

export const DARK: Palette = {
  dark: true,
  bg: '#120E0C', card: 'rgba(36, 29, 25, 0.80)', surface2: 'rgba(27, 22, 19, 0.72)', mute: 'rgba(48, 39, 34, 0.70)',
  ink: '#F6EDE1', soft: '#BDAF9F', faint: '#847869', line: 'rgba(234, 186, 125, 0.14)',
  brand: '#EABA7D', brandDark: '#F6D7AB', brandSoft: '#3A2B1C', onBrand: '#2A1700',
  accent: '#F4C27A', accentSoft: '#3A2C1C', onAccent: '#2A1700',
  red: '#FF8A4C', redSoft: '#3A2216',
  sidebar: '#4B2208', sidebarLine: 'rgba(255,255,255,0.12)', sidebarHover: 'rgba(255,255,255,0.10)',
  sidebarActive: 'rgba(255,255,255,0.16)', sidebarText: '#E2CBAE',
  good: '#4CC585', goodSoft: '#16301F', warn: '#F0A93A', warnSoft: '#3A2A10', bad: '#FF7468', badSoft: '#3A1B19', info: '#78AEF2', infoSoft: '#182739',
  solidGood: '#1F8F57', solidWarn: '#B86E00', solidBad: '#C9302A',
  overlay: 'rgba(0,0,0,0.65)',
};

/** The live colours. Screens read these at render time; applyTheme() swaps them and the app redraws. */
export const C: Palette = { ...LIGHT };

let version = 0;
export const themeVersion = () => version;
export function applyTheme(mode: 'light' | 'dark'): void {
  Object.assign(C, mode === 'dark' ? DARK : LIGHT);
  version += 1;
}

export const R = { sm: 10, md: 14, lg: 20, xl: 26 };

/** Soft layered shadow (supported on iOS, Android and web in RN 0.76+). */
export const SHADOW = {
  boxShadow: '0 2px 6px rgba(62,29,7,0.05), 0 10px 28px rgba(62,29,7,0.07)',
} as const;
export const SHADOW_LG = {
  boxShadow: '0 8px 16px rgba(62,29,7,0.10), 0 24px 48px rgba(62,29,7,0.18)',
} as const;
export const GLASS: Record<string, unknown> = {
  backdropFilter: 'blur(16px)',
  WebkitBackdropFilter: 'blur(16px)',
};

/** Layout constants shared by the shell and screens. */
export const LAYOUT = { sidebarW: 256, railW: 76, wideBreakpoint: 768 };

export const TYPE_LABEL = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' } as const;
export const TYPE_ICON = { dine_in: 'restaurant', takeaway: 'bag-handle', delivery: 'bicycle' } as const;

type Tone = { fg: string; bg: string; label: string };
// getters so the colours follow the theme even though these objects are created once
export const STATUS_COLOR: Record<string, Tone> = {
  pending: { get fg() { return C.warn; }, get bg() { return C.warnSoft; }, label: 'Pending' },
  preparing: { get fg() { return C.info; }, get bg() { return C.infoSoft; }, label: 'Preparing' },
  ready: { get fg() { return C.good; }, get bg() { return C.goodSoft; }, label: 'Ready' },
  out_for_delivery: { get fg() { return C.brand; }, get bg() { return C.brandSoft; }, label: 'Out for delivery' },
  completed: { get fg() { return C.soft; }, get bg() { return C.mute; }, label: 'Completed' },
  cancelled: { get fg() { return C.bad; }, get bg() { return C.badSoft; }, label: 'Cancelled' },
};
export const PAY_COLOR: Record<string, Tone> = {
  unpaid: { get fg() { return C.bad; }, get bg() { return C.badSoft; }, label: 'Unpaid' },
  partial: { get fg() { return C.warn; }, get bg() { return C.warnSoft; }, label: 'Part-paid' },
  paid: { get fg() { return C.good; }, get bg() { return C.goodSoft; }, label: 'Paid' },
  partially_refunded: { get fg() { return C.warn; }, get bg() { return C.warnSoft; }, label: 'Part-refunded' },
  refunded: { get fg() { return C.soft; }, get bg() { return C.mute; }, label: 'Refunded' },
};
