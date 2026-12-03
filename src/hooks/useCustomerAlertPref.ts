import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'breen.customer_alerts_enabled';
const listeners = new Set<(val: boolean) => void>();

export function useCustomerAlertPref() {
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(KEY).then((v) => {
      if (alive && v !== null) setEnabled(v !== 'false');
    });
    const cb = (next: boolean) => setEnabled(next);
    listeners.add(cb);
    return () => { alive = false; listeners.delete(cb); };
  }, []);

  const toggle = useCallback(async (next: boolean) => {
    setEnabled(next);
    listeners.forEach((cb) => cb(next));
    await AsyncStorage.setItem(KEY, next ? 'true' : 'false');
  }, []);

  return { enabled, setAlertsEnabled: toggle };
}
