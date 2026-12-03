import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '@/lib/supabase';

const isVisible = () => {
  if (AppState.currentState !== 'active') return false;
  if (Platform.OS === 'web' && typeof document !== 'undefined' && document.hidden) return false;
  return true;
};

/**
 * Loads data when the screen is focused, refreshes when any `live` table changes in Supabase (realtime),
 * and re-polls with jittered intervals while visible. Prevents overlapping in-flight requests and
 * avoids thundering-herd spikes across thousands of concurrent clients.
 */
export function usePolling<T>(load: () => Promise<T>, ms = 0, deps: unknown[] = [], live: string[] = [], filter?: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  loadRef.current = load;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refresh = useCallback(async (quiet = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (!quiet && mountedRef.current) setLoading(true);
    try {
      const res = await loadRef.current();
      if (mountedRef.current) { setData(res); setError(null); }
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void refresh();

    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const scheduleNext = () => {
      if (!ms || !active) return;
      // Add +-15% jitter so thousands of concurrent clients do not poll in lockstep
      const jitter = ms * (0.85 + Math.random() * 0.3);
      pollTimer = setTimeout(() => {
        if (isVisible()) void refresh(true);
        scheduleNext();
      }, jitter);
    };
    scheduleNext();

    let rtTimer: ReturnType<typeof setTimeout> | undefined;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (live.length) {
      const ch = supabase.channel(`live-${live.join('-')}-${Math.random().toString(36).slice(2, 8)}`);
      for (const table of live) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, () => {
          if (!isVisible()) return;
          clearTimeout(rtTimer);
          rtTimer = setTimeout(() => void refresh(true), 350 + Math.random() * 250);
        });
      }
      ch.subscribe();
      channel = ch;
    }

    const onVis = () => {
      if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.hidden) void refresh(true);
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);

    return () => {
      active = false;
      if (pollTimer) clearTimeout(pollTimer);
      clearTimeout(rtTimer);
      if (channel) void supabase.removeChannel(channel);
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, refresh, live.join(','), filter, ...deps]));

  return { data, error, loading, refresh, setData };
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}