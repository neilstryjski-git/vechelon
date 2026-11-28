// D104 — unit tests for the join-time stand-in position decisions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isUsableJoinFix,
  pickJoinFix,
  joinPingTs,
  runJoinStandIn,
  JOIN_FIX_MAX_AGE_MS,
  JOIN_FIX_MAX_ACCURACY_M,
} from '../src/lib/joinPosition.ts';

const NOW = 1_800_000_000_000;
const fix = (over = {}) => ({ lat: 43.65, lng: -79.48, timestampMs: NOW - 10_000, accuracyM: 20, ...over });

test('a recent, accurate fix is usable', () => {
  assert.equal(isUsableJoinFix(fix(), NOW), true);
});

test('nothing, or a malformed fix, is not usable', () => {
  assert.equal(isUsableJoinFix(null, NOW), false);
  assert.equal(isUsableJoinFix(undefined, NOW), false);
  assert.equal(isUsableJoinFix(fix({ lat: Number.NaN }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ lat: 91 }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ lng: -181 }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ lat: 0, lng: 0 }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ timestampMs: Number.NaN }), NOW), false);
});

test('age: at the limit is usable, past it is not', () => {
  assert.equal(isUsableJoinFix(fix({ timestampMs: NOW - JOIN_FIX_MAX_AGE_MS }), NOW), true);
  assert.equal(isUsableJoinFix(fix({ timestampMs: NOW - JOIN_FIX_MAX_AGE_MS - 1 }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ timestampMs: NOW - 6 * 3_600_000 }), NOW), false, 'hours old: never sent');
});

test('a fix stamped in the future beyond small skew is refused', () => {
  assert.equal(isUsableJoinFix(fix({ timestampMs: NOW + 4_000 }), NOW), true);
  assert.equal(isUsableJoinFix(fix({ timestampMs: NOW + 60_000 }), NOW), false);
});

test('accuracy: unknown is allowed, poor is refused', () => {
  assert.equal(isUsableJoinFix(fix({ accuracyM: null }), NOW), true);
  assert.equal(isUsableJoinFix(fix({ accuracyM: JOIN_FIX_MAX_ACCURACY_M }), NOW), true);
  assert.equal(isUsableJoinFix(fix({ accuracyM: JOIN_FIX_MAX_ACCURACY_M + 1 }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ accuracyM: Number.NaN }), NOW), false);
  assert.equal(isUsableJoinFix(fix({ accuracyM: -1 }), NOW), false, 'negative = invalid fix on some platforms');
});

test('pickJoinFix takes the first usable candidate in order', () => {
  const stale = fix({ timestampMs: NOW - 10 * 60_000 });
  const good = fix({ lat: 43.7 });
  assert.equal(pickJoinFix([stale, good], NOW), good);
  assert.equal(pickJoinFix([null, stale], NOW), null);
  assert.equal(pickJoinFix([], NOW), null);
});

test('the ping carries the fix time, never the send time', () => {
  assert.equal(joinPingTs(fix({ timestampMs: NOW - 90_000 }), NOW), NOW - 90_000);
  assert.equal(joinPingTs(fix({ timestampMs: NOW + 3_000 }), NOW), NOW, 'forward skew is clamped to now');
});

// The stand-in sequence (review r1): ordering after the join, store before send, send only on a
// real join, and every way out when the engine or a leave gets there first.
function rig(over = {}) {
  const calls = [];
  const state = { engine: false, cancelled: false };
  const deps = {
    waitReady: async () => (calls.push('waitReady'), true),
    engineHasFix: () => state.engine,
    cancelled: () => state.cancelled,
    lastKnown: async () => (calls.push('lastKnown'), fix()),
    quickFix: async () => (calls.push('quickFix'), fix({ lat: 43.7 })),
    persist: async () => (calls.push('persist'), true),
    send: () => calls.push('send'),
    now: () => NOW,
    ...over,
  };
  return { calls, state, deps };
}

test('stand-in: waits for the join, stores, then sends', async () => {
  const { calls, deps } = rig();
  const r = await runJoinStandIn(deps);
  assert.deepEqual(r, { outcome: 'sent', source: 'last_known' });
  assert.deepEqual(calls, ['waitReady', 'lastKnown', 'persist', 'send']);
});

test('stand-in: nothing is read, stored or sent when the join never settles', async () => {
  const { calls, deps } = rig({ waitReady: async () => false });
  const r = await runJoinStandIn(deps);
  assert.equal(r.outcome, 'not_ready');
  assert.deepEqual(calls, []);
});

test('stand-in: falls back to one quick fix when the last-known one is unusable', async () => {
  const { calls, deps } = rig({ lastKnown: async () => fix({ timestampMs: NOW - 3_600_000 }) });
  const r = await runJoinStandIn(deps);
  assert.deepEqual(r, { outcome: 'sent', source: 'quick_fix' });
  assert.deepEqual(calls, ['waitReady', 'quickFix', 'persist', 'send']);
});

test('stand-in: no usable position anywhere means nothing stored or sent', async () => {
  const { calls, deps } = rig({ lastKnown: async () => null, quickFix: async () => null });
  const r = await runJoinStandIn(deps);
  assert.equal(r.outcome, 'no_fix');
  assert.equal(calls.includes('persist'), false);
  assert.equal(calls.includes('send'), false);
});

test('stand-in: a store that changed no row sends nothing (map reopened mid-ride, or no row)', async () => {
  const { calls, deps } = rig({ persist: async () => (calls.push('persist'), false) });
  const r = await runJoinStandIn(deps);
  assert.equal(r.outcome, 'not_written');
  assert.equal(calls.includes('send'), false);
});

test('stand-in: an engine fix at any point stops it before the next effect', async () => {
  // before anything
  let t = rig();
  t.state.engine = true;
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'engine_first');
  assert.deepEqual(t.calls, []);
  // while waiting for the join
  t = rig();
  t.deps.waitReady = async () => ((t.state.engine = true), true);
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'engine_first');
  assert.deepEqual(t.calls, []);
  // while looking the position up
  t = rig();
  t.deps.lastKnown = async () => ((t.state.engine = true), fix());
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'engine_first');
  assert.equal(t.calls.includes('persist'), false);
  // while storing: stored, never sent
  t = rig();
  t.deps.persist = async () => ((t.state.engine = true), true);
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'engine_first');
  assert.equal(t.calls.includes('send'), false);
});

test('stand-in: leaving while it runs sends nothing', async () => {
  const t = rig();
  t.deps.persist = async () => ((t.state.cancelled = true), true);
  const r = await runJoinStandIn(t.deps);
  assert.equal(r.outcome, 'cancelled');
  assert.equal(t.calls.includes('send'), false);
});

test('stand-in: a lookup or store that throws ends quietly', async () => {
  let t = rig({ lastKnown: async () => { throw new Error('x'); }, quickFix: async () => { throw new Error('y'); } });
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'no_fix');
  t = rig({ persist: async () => { throw new Error('z'); } });
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'not_written');
  t = rig({ waitReady: async () => { throw new Error('w'); } });
  assert.equal((await runJoinStandIn(t.deps)).outcome, 'not_ready');
});
