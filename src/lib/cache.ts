import AsyncStorage from '@react-native-async-storage/async-storage';

/** Small phone-side copy of things the till needs when the internet is down (menu, settings, who you are). */
const k = (key: string) => `cache:v1:${key}`;
export async function cacheSet(key: string, value: unknown): Promise<void> {
  try { await AsyncStorage.setItem(k(key), JSON.stringify(value)); } catch { /* a full or unavailable disk must never break the app */ }
}
export async function cacheGet<T>(key: string): Promise<T | null> {
  try { const raw = await AsyncStorage.getItem(k(key)); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}
export async function cacheDrop(...keys: string[]): Promise<void> {
  try { await AsyncStorage.multiRemove(keys.map(k)); } catch { /* ignore */ }
}
