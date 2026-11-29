import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBatteryExemptionCheck, exemptionStateOf } from '../src/lib/batteryExemption.ts';

// W318: the battery setting is read at every ride start, the rider is offered Android's one-tap
// dialog, and the setting is read BACK afterwards (the old prompt never checked the result).
function rig(reads, over = {}) {
  const calls = [];
  const queue = [...reads];
  const deps = {
    os: 'android',
    readExempt: async () => (calls.push('read'), queue.length > 1 ? queue.shift() : queue[0]),
    showWarning: async () => (calls.push('warn'), 'allow'),
    requestExemption: async () => (calls.push('request'), true),
    showConfirmed: async () => void calls.push('confirmed'),
    showStillOptimised: async (opened) => void calls.push(`still:${opened}`),
    wait: () => new Promise(() => {}), // the settle timer never fires unless a test wants it
    ...over,
  };
  return { calls, deps };
}

test('state: true is exempt, false is optimised, anything else is unknown', () => {
  assert.equal(exemptionStateOf(true), 'exempt');
  assert.equal(exemptionStateOf(false), 'optimised');
  assert.equal(exemptionStateOf(null), 'unknown');
  assert.equal(exemptionStateOf(undefined), 'unknown');
});

test('already Unrestricted: nothing is shown', async () => {
  const { calls, deps } = rig([true]);
  assert.equal(await runBatteryExemptionCheck(deps), 'already_exempt');
  assert.deepEqual(calls, ['read']);
});

test('setting cannot be read: nothing is shown (never nag on a guess)', async () => {
  let t = rig([null]);
  assert.equal(await runBatteryExemptionCheck(t.deps), 'unknown');
  assert.deepEqual(t.calls, ['read']);
  t = rig([false], { readExempt: async () => { throw new Error('x'); } });
  assert.equal(await runBatteryExemptionCheck(t.deps), 'unknown');
});

test('Optimised, rider allows: dialog, read back, confirmed', async () => {
  const { calls, deps } = rig([false, true]);
  assert.equal(await runBatteryExemptionCheck(deps), 'granted');
  assert.deepEqual(calls, ['read', 'warn', 'request', 'read', 'confirmed']);
});

test('Optimised, rider says Not now: no dialog, no second read', async () => {
  const { calls, deps } = rig([false], { showWarning: async () => 'not_now' });
  assert.equal(await runBatteryExemptionCheck(deps), 'declined');
  assert.equal(calls.includes('request'), false);
});

test('dialog shown but setting unchanged: told plainly, never confirmed', async () => {
  const { calls, deps } = rig([false, false]);
  assert.equal(await runBatteryExemptionCheck(deps), 'still_optimised');
  assert.deepEqual(calls, ['read', 'warn', 'request', 'read', 'still:true']);
  assert.equal(calls.includes('confirmed'), false);
});

test('dialog could not be opened: manual route offered', async () => {
  let t = rig([false, false], { requestExemption: async () => false });
  assert.equal(await runBatteryExemptionCheck(t.deps), 'dialog_unavailable');
  assert.equal(t.calls.at(-1), 'still:false');
  t = rig([false, false], { requestExemption: async () => { throw new Error('no activity'); } });
  assert.equal(await runBatteryExemptionCheck(t.deps), 'dialog_unavailable');
  assert.equal(t.calls.at(-1), 'still:false');
});

test('it warns at EVERY ride start while the setting stays Optimised', async () => {
  const t = rig([false], { showWarning: async () => (t.calls.push('warn'), 'not_now') });
  await runBatteryExemptionCheck(t.deps);
  await runBatteryExemptionCheck(t.deps);
  assert.equal(t.calls.filter((c) => c === 'warn').length, 2);
});

test('not Android: nothing at all', async () => {
  const { calls, deps } = rig([false], { os: 'ios' });
  assert.equal(await runBatteryExemptionCheck(deps), 'not_android');
  assert.deepEqual(calls, []);
});

test('a warning that throws ends quietly', async () => {
  const { deps } = rig([false], { showWarning: async () => { throw new Error('ui'); } });
  assert.equal(await runBatteryExemptionCheck(deps), 'error');
});

// Review r1: the result message must be DISMISSED before the sequence ends, because the caller
// shows the Battery Saver advisory next and a later alert replaces an earlier one.
test('the sequence does not end until the confirmation is dismissed', async () => {
  let dismiss;
  const { deps } = rig([false, true], { showConfirmed: () => new Promise((r) => { dismiss = r; }) });
  let ended = false;
  const p = runBatteryExemptionCheck(deps).then((o) => ((ended = true), o));
  await new Promise((r) => setImmediate(r));
  assert.equal(ended, false, 'still waiting on the rider');
  dismiss();
  assert.equal(await p, 'granted');
});

test('the sequence does not end until the unchanged message is dismissed', async () => {
  let dismiss;
  const { deps } = rig([false, false], { showStillOptimised: () => new Promise((r) => { dismiss = r; }) });
  let ended = false;
  const p = runBatteryExemptionCheck(deps).then((o) => ((ended = true), o));
  await new Promise((r) => setImmediate(r));
  assert.equal(ended, false);
  dismiss();
  assert.equal(await p, 'still_optimised');
});

test('a message that never reports back is given up on, so what follows still runs', async () => {
  // warning never answers -> treated as Not now
  let t = rig([false], { showWarning: () => new Promise(() => {}), wait: async () => {} });
  assert.equal(await runBatteryExemptionCheck(t.deps), 'declined');
  // confirmation never answers -> still ends as granted
  t = rig([false, true], { showConfirmed: () => new Promise(() => {}), wait: async () => {} });
  assert.equal(await runBatteryExemptionCheck(t.deps), 'granted');
});
