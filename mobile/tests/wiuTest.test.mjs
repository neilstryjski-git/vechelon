// W320 (Ledger §6 wTBD3) — the TEST-ONLY "While using the app" switch. Runs via `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { engineAuthConfig, trackingReady, wiuTestEnabled, WIU_TEST_ENV, WIU_TEST_PROFILE } from '../src/lib/wiuTest.ts';
import { STAGING_SUPABASE_URL } from '../src/lib/reviewerAccess.ts';

const on = { flag: '1', supabaseUrl: STAGING_SUPABASE_URL, buildProfile: WIU_TEST_PROFILE, stagingUrl: STAGING_SUPABASE_URL, channel: WIU_TEST_PROFILE, isEmbedded: true };

test('on only when flag, staging backend, wiu-test profile and embedded wiu-test channel all hold', () => {
  assert.equal(wiuTestEnabled(on), true);
  assert.equal(wiuTestEnabled({ ...on, supabaseUrl: `${STAGING_SUPABASE_URL}/` }), true);
});

test('flag absent or not exactly "1" → off', () => {
  for (const flag of [undefined, null, '', '0', 'true', ' 1', '1 ']) {
    assert.equal(wiuTestEnabled({ ...on, flag }), false, String(flag));
  }
});

test('flag present in any other profile → off (production, validate, OTA with no profile)', () => {
  for (const buildProfile of ['production', 'validate', 'preview', 'trial', 'development', 'WIU-TEST', '', null, undefined]) {
    assert.equal(wiuTestEnabled({ ...on, buildProfile }), false, String(buildProfile));
  }
});

test('an OTA cannot carry it: wrong channel or a non-embedded bundle → off', () => {
  for (const channel of ['production', 'validate', 'preview', '', null, undefined]) {
    assert.equal(wiuTestEnabled({ ...on, channel }), false, String(channel));
  }
  for (const isEmbedded of [false, null, undefined]) {
    assert.equal(wiuTestEnabled({ ...on, isEmbedded }), false, String(isEmbedded));
  }
  // The operator-error case from review r1: every publish-time value says "wiu-test", but the
  // bundle arrived as an update on a production-channel build.
  assert.equal(wiuTestEnabled({ ...on, channel: 'production', isEmbedded: false }), false);
});

test('flag present on a non-staging backend → off', () => {
  for (const supabaseUrl of ['https://drktcxggaizkbvqccfhp.supabase.co', `${STAGING_SUPABASE_URL}.evil.com`, '', null, undefined]) {
    assert.equal(wiuTestEnabled({ ...on, supabaseUrl }), false, String(supabaseUrl));
  }
  assert.equal(wiuTestEnabled({ ...on, supabaseUrl: '', stagingUrl: '' }), false);
});

test('switch off: the gate is the background grant, exactly as before', () => {
  for (const foregroundGranted of [true, false]) {
    assert.equal(trackingReady({ backgroundGranted: true, foregroundGranted, wiuTest: false }), true);
    assert.equal(trackingReady({ backgroundGranted: false, foregroundGranted, wiuTest: false }), false);
  }
});

test('switch on: a foreground grant is enough; no grant is still not enough', () => {
  assert.equal(trackingReady({ backgroundGranted: false, foregroundGranted: true, wiuTest: true }), true);
  assert.equal(trackingReady({ backgroundGranted: false, foregroundGranted: false, wiuTest: true }), false);
  assert.equal(trackingReady({ backgroundGranted: true, foregroundGranted: false, wiuTest: true }), true);
});

test('engine config: untouched when off, WhenInUse with the SDK alert silenced when on', () => {
  assert.deepEqual(engineAuthConfig(false), {});
  assert.deepEqual(engineAuthConfig(true), { locationAuthorizationRequest: 'WhenInUse', disableLocationAuthorizationAlert: true });
});

test('eas.json: the flag lives in the wiu-test profile only, and that profile is not a store build', () => {
  const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));
  const carriers = Object.entries(eas.build).filter(([, p]) => p.env && WIU_TEST_ENV in p.env).map(([name]) => name);
  assert.deepEqual(carriers, [WIU_TEST_PROFILE]);
  const p = eas.build[WIU_TEST_PROFILE];
  assert.equal(p.distribution, 'internal');
  assert.equal(p.android.buildType, 'apk');
  assert.equal(p.env.EXPO_PUBLIC_SUPABASE_URL, STAGING_SUPABASE_URL);
  assert.equal(p.autoIncrement, undefined);
});

test('app.config.ts refuses the flag in any other EAS profile', () => {
  const src = readFileSync(new URL('../app.config.ts', import.meta.url), 'utf8');
  assert.match(src, /process\.env\.EXPO_PUBLIC_WIU_TEST &&[\s\S]{0,160}EAS_BUILD_PROFILE !== WIU_TEST_PROFILE[\s\S]{0,40}throw new Error/);
});
