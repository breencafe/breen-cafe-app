import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
// EXPO_PUBLIC_SUPABASE_ANON_KEY is the name used in the docs and CI; the older ..._KEY name keeps working.
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_KEY;
/** True until .env.local has both values. The root layout shows a setup screen instead of crashing. */
export const configMissing = !url || !key;

// Only the publishable (anon) key belongs in the app. All protection comes from the row level security
// policies and role checks in supabase/migrations. NEVER put the secret / service_role key here.
export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'missing-key', {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
  realtime: { params: { eventsPerSecond: 5 } },
});

// Refresh the login token only while the app is on screen (recommended for React Native).
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});