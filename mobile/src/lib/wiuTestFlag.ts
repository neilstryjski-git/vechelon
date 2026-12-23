import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

import { SUPABASE_URL } from './env';
import { STAGING_SUPABASE_URL } from './reviewerAccess';
import { VERSION_INFO } from './version';
import { wiuTestEnabled } from './wiuTest';

// W320 (Ledger §6 wTBD3) — the resolved test switch for THIS running build. False everywhere
// except the embedded bundle of the `wiu-test` EAS build on staging (see lib/wiuTest.ts for the four conditions).
export const WIU_TEST = wiuTestEnabled({
  flag: process.env.EXPO_PUBLIC_WIU_TEST,
  supabaseUrl: SUPABASE_URL,
  buildProfile: VERSION_INFO.buildProfile,
  stagingUrl: STAGING_SUPABASE_URL,
  channel: VERSION_INFO.channel,
  isEmbedded: VERSION_INFO.isEmbedded,
});

// The tracking engine's version as resolved at BUILD time (app.config.ts bakes it into extra), so
// the Decision Brief reports the version in this build and not the lockfile's or a checkout's.
const rawSdk: unknown = Constants.expoConfig?.extra?.rnbgVersion;
export const WIU_SDK_VERSION: string | null = typeof rawSdk === 'string' && rawSdk ? rawSdk : null;

// Leg 3 of the device test repeats leg 2 with the engine's stop detection OFF, without a second
// build. A per-device persisted toggle (the lib/trackingPing.ts shape), shown on Home only in the
// test build and read by bgGeo at every engine start. Always false when the switch is off.
const KEY = 'rail3:wiu-test-stop-detection-off';
let stopDetectionOff = false;

export async function loadStopDetectionOff(): Promise<boolean> {
  if (!WIU_TEST) return false;
  try {
    stopDetectionOff = (await AsyncStorage.getItem(KEY)) === 'true';
  } catch {
    stopDetectionOff = false;
  }
  return stopDetectionOff;
}

export function isStopDetectionOff(): boolean {
  return WIU_TEST && stopDetectionOff;
}

export async function persistStopDetectionOff(next: boolean): Promise<void> {
  if (!WIU_TEST) return;
  stopDetectionOff = next;
  try {
    await AsyncStorage.setItem(KEY, next ? 'true' : 'false');
  } catch {
    // best-effort; the in-memory value governs this session
  }
}
