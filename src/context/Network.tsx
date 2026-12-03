import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { setNetworkErrorHandler } from '@/lib/api';

interface NetCtx { online: boolean; justRecovered: boolean; recheck: () => Promise<void> }
const Ctx = createContext<NetCtx>({ online: true, justRecovered: false, recheck: async () => {} });
export const useNetwork = () => useContext(Ctx);

const URL_BASE = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_KEY) ?? '';

/**
 * Knows whether the cafe's cloud database can actually be reached (not just whether Wi-Fi is on).
 * It pings the Supabase health endpoint every few seconds, re-checks when the app returns to the foreground
 * or the browser reports a change, and any failed request flips it to offline immediately.
 */
export function NetworkProvider({ children }: { children: React.ReactNode }) {
  const [online, setOnline] = useState(true);
  const [justRecovered, setJustRecovered] = useState(false);
  const was = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback((next: boolean) => {
    setOnline(next);
    if (next && !was.current) {
      setJustRecovered(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setJustRecovered(false), 3500);
    }
    was.current = next;
  }, []);

  const recheck = useCallback(async () => {
    if (!URL_BASE) return;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = setTimeout(() => ctrl?.abort(), 6000);
    try {
      await fetch(`${URL_BASE}/auth/v1/health`, { headers: { apikey: KEY }, signal: ctrl?.signal });
      apply(true);        // any HTTP answer means the server is reachable
    } catch { apply(false); } finally { clearTimeout(t); }
  }, [apply]);

  useEffect(() => {
    setNetworkErrorHandler(() => { apply(false); void recheck(); });
    void recheck();
    const id = setInterval(() => { void recheck(); }, 10_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void recheck(); });

    const w = Platform.OS === 'web' ? (globalThis as unknown as { addEventListener?: (n: string, f: () => void) => void; removeEventListener?: (n: string, f: () => void) => void }) : null;
    const goOffline = () => apply(false);
    const goOnline = () => { void recheck(); };
    w?.addEventListener?.('offline', goOffline);
    w?.addEventListener?.('online', goOnline);
    return () => {
      setNetworkErrorHandler(null);
      clearInterval(id); sub.remove();
      w?.removeEventListener?.('offline', goOffline);
      w?.removeEventListener?.('online', goOnline);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [apply, recheck]);

  const value = useMemo(() => ({ online, justRecovered, recheck }), [online, justRecovered, recheck]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
