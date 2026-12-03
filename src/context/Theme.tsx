import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { C, applyTheme } from '@/lib/theme';

export type ThemeMode = 'light' | 'dark' | 'system';
interface ThemeCtx { mode: ThemeMode; resolved: 'light' | 'dark'; setMode: (m: ThemeMode) => void }
const Ctx = createContext<ThemeCtx>({ mode: 'system', resolved: 'light', setMode: () => {} });
export const useTheme = () => useContext(Ctx);

const KEY = 'theme:v1';

/**
 * Remembers whether the person wants Light, Dark or "same as my phone", and applies it.
 * Put this at the very top of the app; wrap only the screens in <ThemeKey> so they redraw in the new colours.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [loaded, setLoaded] = useState(false);
  const applied = useRef<'light' | 'dark' | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => { if (v === 'light' || v === 'dark' || v === 'system') setModeState(v); }).catch(() => {}).finally(() => setLoaded(true));
  }, []);

  const resolved: 'light' | 'dark' = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
  // switch the live colours before any screen below renders
  if (applied.current !== resolved) { applyTheme(resolved); applied.current = resolved; }

  // Only force the phone's own scheme (keyboards, dialogs) when the person picks Light or Dark. Android rejects a null value,
  // so going back to Automatic passes 'unspecified', and nothing is called at all while Automatic has never been overridden.
  const forced = useRef(false);
  useEffect(() => {
    try {
      if (mode === 'system') { if (forced.current) { Appearance.setColorScheme('unspecified' as never); forced.current = false; } }
      else { Appearance.setColorScheme(mode); forced.current = true; }
    } catch { /* older systems */ }
  }, [mode]);

  const setMode = useCallback((m: ThemeMode) => { setModeState(m); void AsyncStorage.setItem(KEY, m).catch(() => {}); }, []);
  const value = useMemo(() => ({ mode, resolved, setMode }), [mode, resolved, setMode]);
  if (!loaded) return <></>;      // a few milliseconds: avoids flashing the wrong theme at start
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Redraws everything inside it when the theme changes (screens read colours from `C` while rendering). */
export function ThemeKey({ children }: { children: React.ReactNode }) {
  const { resolved } = useTheme();
  return <React.Fragment key={`${resolved}`}>{children}</React.Fragment>;
}

export const themeColors = C;
