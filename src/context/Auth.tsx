import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, api, loadSession, saveToken, setUnauthorizedHandler } from '@/lib/api';
import { cacheDrop, cacheGet, cacheSet } from '@/lib/cache';
import type { Location, Settings, User } from '@/lib/types';

const DEFAULT_SETTINGS: Settings = {
  cafe_name: 'Breen Cafe', cafe_tagline: '', cafe_address: '', cafe_phone: '', receipt_footer: 'Thank you for visiting!', delivery_fee: '0',
};

interface AuthCtx {
  user: User | null; loading: boolean; settings: Settings;
  /** All branches, the signed-in person's working branch, and a way to switch it (owner, managers and customers). */
  locations: Location[]; location: Location | null;
  switchLocation: (id: number) => Promise<void>;
  /** Set when the app could not reach the server at start-up (the saved login is kept). */
  connectError: string | null; retryStart: () => void;
  sessionExpired: boolean; clearSessionExpired: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, name: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshSettings: () => Promise<void>;
}
const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [locations, setLocations] = useState<Location[]>([]);

  const refreshSettings = useCallback(async () => {
    try { const st = await api.settings(); setSettings(st); void cacheSet('settings', st); }
    catch { const saved = await cacheGet<Settings>('settings'); if (saved) setSettings(saved); /* else keep defaults */ }
  }, []);

  const loadLocations = useCallback(async () => {
    try { const l = await api.locations(); setLocations(l); void cacheSet('locations', l); }
    catch { const saved = await cacheGet<Location[]>('locations'); if (saved) setLocations(saved); }
  }, []);

  const signOut = useCallback(async () => {
    // stop alerts for this account reaching this phone (must happen while still signed in)
    try { const t = await cacheGet<string>('pushToken'); if (t) await api.unregisterPushToken(t); } catch { /* offline: the next sign-in on this phone takes the token over */ }
    await saveToken(null); await cacheDrop('user', 'menu', 'pushToken'); setUser(null);
  }, []);

  const switchLocation = useCallback(async (id: number) => {
    await api.setMyLocation(id);
    const { user: u } = await api.me();
    setUser(u);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { setSessionExpired(true); void signOut(); });
    let alive = true;
    (async () => {
      setLoading(true); setConnectError(null);
      try {
        if (await loadSession()) {
          const { user: u } = await api.me();
          if (!alive) return;
          setUser(u); void cacheSet('user', u);
          await Promise.all([refreshSettings(), loadLocations()]);
        }
      } catch (e) {
        // No connection is not the same as a bad login: keep the saved session and offer a retry.
        if (e instanceof ApiError && e.status === 0) {
          // Opened with no internet: carry on with the saved profile so orders can still be taken (and saved for later).
          const saved = await cacheGet<User>('user');
          if (!alive) return;
          if (saved) { setUser(saved); await Promise.all([refreshSettings(), loadLocations()]); }
          else setConnectError(e.message);
        }
        else await saveToken(null);
      } finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; setUnauthorizedHandler(null); };
  }, [signOut, refreshSettings, loadLocations, attempt]);

  const retryStart = useCallback(() => setAttempt((n) => n + 1), []);

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const signIn = useCallback(async (email: string, password: string) => {
    setSessionExpired(false);
    const res = await api.login(email.trim(), password);
    await saveToken(res.token);
    setUser(res.user); void cacheSet('user', res.user);
    await Promise.all([refreshSettings(), loadLocations()]);
  }, [refreshSettings, loadLocations]);

  const signUp = useCallback(async (email: string, password: string, name: string) => {
    const res = await api.signUp(email.trim(), password, name.trim());
    await saveToken(res.token);
    setUser(res.user); void cacheSet('user', res.user);
    await Promise.all([refreshSettings(), loadLocations()]);
  }, [refreshSettings, loadLocations]);

  const location = useMemo(() => locations.find((l) => l.id === user?.location_id) ?? null, [locations, user?.location_id]);
  const value = useMemo(() => ({ user, loading, settings, locations, location, switchLocation, connectError, retryStart, sessionExpired, clearSessionExpired, signIn, signUp, signOut, refreshSettings }),
    [user, loading, settings, locations, location, switchLocation, connectError, retryStart, sessionExpired, clearSessionExpired, signIn, signUp, signOut, refreshSettings]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}