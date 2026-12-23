// W320 (Rail 3 Ledger §6 wTBD3) — the "While using the app" DEVICE TEST switch.
//
// TEST-ONLY. It lets the tracking engine start for a rider who has granted only "While using
// the app", so one internal build can answer the question the Ledger holds at §19.4. It is NOT
// the held change itself and must never ship: in every build except the `wiu-test` EAS profile
// on the staging backend it is off, and with it off every caller behaves exactly as before.
//
// Three independent conditions, ALL required (fail closed):
//   1. the build-time flag EXPO_PUBLIC_WIU_TEST is exactly '1' (set in ONE eas.json profile);
//   2. the backend is exactly the staging project (mirrors the W303 reviewer guard);
//   3. the native build profile is exactly `wiu-test` (an allowlist, not "anything but
//      production"). An OTA bundle carries no build profile, so the switch cannot arrive by
//      `eas update` on a store build even if the flag were inlined into the bundle.
//
// Pure (no imports at all) so it runs under `npm test`. The caller passes the staging URL
// (lib/reviewerAccess.ts STAGING_SUPABASE_URL) so there is one definition of it.
export const WIU_TEST_PROFILE = 'wiu-test';
export const WIU_TEST_ENV = 'EXPO_PUBLIC_WIU_TEST';

export function wiuTestEnabled(input: {
  flag: string | null | undefined;
  supabaseUrl: string | null | undefined;
  buildProfile: string | null | undefined;
  stagingUrl: string;
}): boolean {
  if (input.flag !== '1') return false;
  if ((input.supabaseUrl ?? '').trim().replace(/\/+$/, '') !== input.stagingUrl) return false;
  if (!input.stagingUrl) return false;
  return input.buildProfile === WIU_TEST_PROFILE;
}

// The engine gate. With the switch off this is `backgroundGranted`, unchanged. With it on, a
// foreground ("While using the app") grant is enough.
export function trackingReady(input: {
  backgroundGranted: boolean;
  foregroundGranted: boolean;
  wiuTest: boolean;
}): boolean {
  if (input.backgroundGranted) return true;
  return input.wiuTest && input.foregroundGranted;
}

// Engine config overrides. Off: none (the committed config asks for 'Always'). On: ask the SDK
// for 'WhenInUse' and silence its own "change to Always" alert, so the test measures tracking on
// the lower permission and not a dialog.
export function engineAuthConfig(wiuTest: boolean): Record<string, unknown> {
  if (!wiuTest) return {};
  return { locationAuthorizationRequest: 'WhenInUse', disableLocationAuthorizationAlert: true };
}
