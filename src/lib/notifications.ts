import { Platform } from 'react-native';
import Constants from 'expo-constants';

/**
 * expo-notifications removed remote push support from Expo Go on Android (SDK 53+).
 * Importing it there throws at module-load time, which crashes the whole app.
 * This wrapper loads it lazily and only where it's safe to use.
 */
const inExpoGo = Constants.executionEnvironment === 'storeClient';

type NotifModule = typeof import('expo-notifications');

let mod: NotifModule | null = null;
if (!(Platform.OS === 'android' && inExpoGo)) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('expo-notifications') as NotifModule;
    mod.setNotificationHandler({
      // A push that arrives while the app is open is skipped on screen: the in-app banner already tells the customer.
      handleNotification: async (n) => {
        const remote = (n.request.trigger as { type?: string } | null)?.type === 'push';
        return { shouldShowBanner: !remote, shouldShowList: true, shouldPlaySound: !remote, shouldSetBadge: false };
      },
    });
  } catch {
    mod = null;
  }
}

export const notificationsAvailable = mod !== null;

export async function requestNotificationPermissions(): Promise<void> {
  try { await mod?.requestPermissionsAsync(); } catch { /* ignore */ }
}

export async function scheduleLocalNotification(title: string, body: string, data?: Record<string, unknown>, channel: 'orders' | 'new-orders' = 'orders'): Promise<void> {
  try {
    await mod?.scheduleNotificationAsync({
      content: { title, body, data },
      trigger: (Platform.OS === 'android' ? { channelId: channel } : null) as never,
    });
  } catch { /* ignore */ }
}

/* ---------------- customer push notifications ---------------- */
export type PushStatus = 'unavailable' | 'undetermined' | 'denied' | 'granted';

export async function getPushStatus(): Promise<PushStatus> {
  if (!mod || Platform.OS === 'web') return 'unavailable';
  try {
    const p = await mod.getPermissionsAsync();
    return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
  } catch { return 'unavailable'; }
}

async function ensureChannel(): Promise<void> {
  if (!mod || Platform.OS !== 'android') return;
  try {
    await mod.setNotificationChannelAsync('orders', {
      name: 'Order updates', importance: mod.AndroidImportance.HIGH, vibrationPattern: [0, 250, 150, 250], sound: 'default', lightColor: '#F7A41D',
    });
    await mod.setNotificationChannelAsync('new-orders', {
      name: 'New customer orders', importance: mod.AndroidImportance.HIGH, vibrationPattern: [0, 400, 200, 400], sound: 'default', lightColor: '#EABA7D',
    });
  } catch { /* ignore */ }
}

/**
 * Asks permission (if needed) and returns this phone's push token. `token` is missing when push is not possible
 * (Expo Go on Android, or the project has no EAS id yet); in-app alerts still work in that case.
 */
export async function enablePush(): Promise<{ status: PushStatus; token?: string; error?: string }> {
  if (!mod || Platform.OS === 'web') return { status: 'unavailable' };
  try {
    await ensureChannel();
    let p = await mod.getPermissionsAsync();
    if (!p.granted && p.canAskAgain) p = await mod.requestPermissionsAsync();
    if (!p.granted) return { status: p.canAskAgain ? 'undetermined' : 'denied' };
    try {
      const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
        ?? (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId;
      const t = await mod.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      return { status: 'granted', token: t.data };
    } catch (e) { return { status: 'granted', error: (e as Error).message }; }
  } catch (e) { return { status: 'unavailable', error: (e as Error).message }; }
}

/** Calls `fn` when the customer taps a notification. Returns a function that stops listening. */
export function onNotificationTap(fn: () => void): () => void {
  if (!mod) return () => {};
  try {
    const sub = mod.addNotificationResponseReceivedListener(() => fn());
    void mod.getLastNotificationResponseAsync().then((r) => { if (r) fn(); }).catch(() => {});
    return () => sub.remove();
  } catch { return () => {}; }
}

export async function prepareOrderChannel(): Promise<void> { await ensureChannel(); }