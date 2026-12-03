import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { api } from '@/lib/api';
import { cacheSet } from '@/lib/cache';
import { PushStatus, enablePush, getPushStatus } from '@/lib/notifications';

/** Whether this phone is set up to receive "your order is ready" alerts, and a way to switch them on. */
export function usePush(enabled: boolean) {
  const [status, setStatus] = useState<PushStatus>('unavailable');
  const [note, setNote] = useState<string | null>(null);

  const register = useCallback(async (): Promise<PushStatus> => {
    const r = await enablePush();
    setStatus(r.status);
    if (r.token) {
      await cacheSet('pushToken', r.token);
      try { await api.registerPushToken(r.token, Platform.OS); setNote(null); } catch (e) { setNote((e as Error).message); }
    } else if (r.status === 'granted') {
      setNote('Alerts will show while the app is open. Alerts when the app is closed need the installed app (not Expo Go).');
    }
    return r.status;
  }, []);

  // already allowed earlier? quietly refresh this phone's token; otherwise just learn the current state
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void getPushStatus().then(async (s) => { if (!alive) return; if (s === 'granted') await register(); else setStatus(s); });
    return () => { alive = false; };
  }, [enabled, register]);

  return { status, note, enable: register };
}
