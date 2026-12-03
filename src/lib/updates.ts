import { Platform } from 'react-native';
import * as Updates from 'expo-updates';

export interface OtaCheckResult {
  supported: boolean;
  available: boolean;
  applied: boolean;
  message: string;
}

/**
 * Checks for and applies an Over-The-Air (OTA) JavaScript update via expo-updates.
 * Safe in Web, Expo Go, and development builds (never throws on unsupported environments).
 */
export async function checkAndApplyOtaUpdate(): Promise<OtaCheckResult> {
  if (Platform.OS === 'web') {
    return { supported: false, available: false, applied: false, message: 'Refresh the browser tab to load the latest web version.' };
  }
  if (__DEV__ || !Updates.isEnabled) {
    return { supported: false, available: false, applied: false, message: 'OTA updates apply automatically on installed preview/production builds.' };
  }
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) {
      return { supported: true, available: false, applied: false, message: 'You are already on the latest version.' };
    }
    await Updates.fetchUpdateAsync();
    await Updates.reloadAsync();
    return { supported: true, available: true, applied: true, message: 'Update downloaded and applied.' };
  } catch (e) {
    // no signal, or the update server is unreachable: never crash the settings screen over it
    return { supported: true, available: false, applied: false, message: `Could not check for updates: ${e instanceof Error ? e.message : 'unknown problem'}` };
  }
}
