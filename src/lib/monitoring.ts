import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from './supabase';

/**
 * Lightweight crash log: unexpected errors are written to the app_errors table (readable only by the owner,
 * under Settings), so problems on staff phones are visible without a third-party service.
 * Failures to report are swallowed, and each session sends a handful of reports at most.
 */
const MAX_PER_SESSION = 10;
const seen = new Set<string>();
let sent = 0;

/** The one place the running app's version is read from (app.json via Expo); package.json and app.json are kept equal by versions.test.ts. */
export const APP_VERSION = Constants.expoConfig?.version ?? '';
export const IS_TEST_SYSTEM = process.env.EXPO_PUBLIC_APP_ENV === 'staging';

export async function reportError(error: unknown, screen = ''): Promise<void> {
  const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown error');
  if (__DEV__) console.error(err);
  const message = err.message.slice(0, 500) || 'Unknown error';
  if (seen.has(message) || sent >= MAX_PER_SESSION) return;
  seen.add(message); sent += 1;
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;                     // only signed-in staff and customers can write reports
    await supabase.from('app_errors').insert({
      message, stack: (err.stack ?? '').slice(0, 4000), screen: screen.slice(0, 100), platform: Platform.OS, app_version: APP_VERSION.slice(0, 20),
    });
  } catch { /* reporting must never cause another crash */ }
}

/** Catches errors that escape React (async code, event handlers) and reports them. */
export function installGlobalHandlers(): void {
  const eu = (globalThis as unknown as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void } }).ErrorUtils;
  if (!eu) return;
  const previous = eu.getGlobalHandler();
  eu.setGlobalHandler((e, fatal) => { void reportError(e, fatal ? 'fatal' : 'uncaught'); previous(e, fatal); });
}
