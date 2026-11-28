// D104 — unit tests for the join-time stand-in position decisions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isUsableJoinFix,
  pickJoinFix,
  joinPingTs,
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
