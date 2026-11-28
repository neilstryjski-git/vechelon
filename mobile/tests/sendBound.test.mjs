// D105 — unit tests for the send bound, the latest-wins position lane and receive ordering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bounded,
  makeLatestWins,
  isOutOfOrderPing,
  summariseTopicOutcomes,
  PING_ORDER_WINDOW_MS,
} from '../src/lib/sendBound.ts';

const tick = () => new Promise((r) => setImmediate(r));

test('bounded: a step that finishes in time reports done with its value', async () => {
  const r = await bounded(async () => 42, 1000);
  assert.equal(r.kind, 'done');
  assert.equal(r.value, 42);
});

test('bounded: a step that never settles reports timeout and aborts its signal', async () => {
  let seen;
  const r = await bounded((signal) => {
    seen = signal;
    return new Promise(() => {});
  }, 20);
  assert.equal(r.kind, 'timeout');
  assert.equal(seen.aborted, true);
});

test('bounded: a fetch-style rejection on abort is a timeout, not an exception', async () => {
  const r = await bounded(
    (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
    20,
  );
  assert.equal(r.kind, 'timeout');
});

test('bounded: a throw before the deadline is an exception', async () => {
  const r = await bounded(async () => {
    throw new Error('boom');
  }, 1000);
  assert.equal(r.kind, 'exception');
});

test('bounded: a late rejection after the deadline does not surface', async () => {
  let rejectLate;
  const r = await bounded(() => new Promise((_, reject) => (rejectLate = reject)), 10);
  assert.equal(r.kind, 'timeout');
  rejectLate(new Error('late'));
  await tick(); // would crash the test run as an unhandled rejection if not swallowed
});

function lane() {
  const sent = [];
  const gates = [];
  const sender = makeLatestWins((item, dropped) => {
    sent.push({ item, dropped });
    return new Promise((resolve) => gates.push(resolve));
  });
  const finish = async () => {
    gates.shift()();
    await tick();
  };
  return { sent, sender, finish };
}

test('latest-wins: an idle lane sends at once', () => {
  const { sent, sender } = lane();
  sender.offer('a');
  assert.deepEqual(sent, [{ item: 'a', dropped: 0 }]);
  assert.equal(sender.inFlight(), true);
});

test('latest-wins: while one send waits, only the newest is kept, and it goes next', async () => {
  const { sent, sender, finish } = lane();
  sender.offer('a');
  sender.offer('b');
  sender.offer('c');
  sender.offer('d');
  assert.equal(sent.length, 1, 'nothing else starts while the first is in flight');
  await finish();
  assert.deepEqual(sent[1], { item: 'd', dropped: 2 }, 'b and c were replaced; d is sent');
  await finish();
  assert.equal(sent.length, 2, 'no replay of the skipped positions');
  assert.equal(sender.inFlight(), false);
});

test('latest-wins: 81 fixes during a stalled send produce exactly one follow-up send', async () => {
  const { sent, sender, finish } = lane();
  sender.offer(0);
  for (let i = 1; i <= 81; i += 1) sender.offer(i);
  await finish();
  await finish();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { item: 81, dropped: 80 });
});

test('latest-wins: a send that rejects or throws does not jam the lane', async () => {
  const sent = [];
  let mode = 'reject';
  const sender = makeLatestWins((item) => {
    sent.push(item);
    if (mode === 'throw') throw new Error('sync');
    return Promise.reject(new Error('async'));
  });
  sender.offer('a');
  await tick();
  mode = 'throw';
  sender.offer('b');
  await tick();
  sender.offer('c');
  await tick();
  assert.deepEqual(sent, ['a', 'b', 'c']);
});

test('ordering: an older position than the one held is out of order', () => {
  const now = 1_000_000;
  assert.equal(isOutOfOrderPing({ ts: 500, receivedAtMs: now - 1000 }, 400, now), true);
  assert.equal(isOutOfOrderPing({ ts: 500, receivedAtMs: now - 1000 }, 500, now), false, 'same instant is taken');
  assert.equal(isOutOfOrderPing({ ts: 500, receivedAtMs: now - 1000 }, 600, now), false);
});

test('ordering: nothing held, or no usable timestamps, is never out of order', () => {
  assert.equal(isOutOfOrderPing(undefined, 1, 10), false);
  assert.equal(isOutOfOrderPing(null, 1, 10), false);
  assert.equal(isOutOfOrderPing({ ts: 500, receivedAtMs: 5 }, undefined, 10), false);
  assert.equal(isOutOfOrderPing({ ts: 'x', receivedAtMs: 5 }, 1, 10), false);
  assert.equal(isOutOfOrderPing({ ts: 500, receivedAtMs: 5 }, Number.NaN, 10), false);
});

test('ordering: a held position that arrived long ago no longer shuts out an earlier clock', () => {
  const now = 10_000_000;
  const held = { ts: 9_000_000, receivedAtMs: now - PING_ORDER_WINDOW_MS - 1 };
  assert.equal(isOutOfOrderPing(held, 100, now), false, 'second device or corrected clock gets through');
  assert.equal(isOutOfOrderPing({ ...held, receivedAtMs: now - PING_ORDER_WINDOW_MS }, 100, now), true);
});

test('ordering: a burst released after a silence keeps only forward steps', () => {
  // Held position is 48 minutes old; the burst arrives out of order within a few seconds.
  let now = 50_000_000;
  let held = { ts: 1_000, receivedAtMs: now - 48 * 60_000 };
  const applied = [];
  for (const ts of [5_000, 3_000, 9_000, 4_000, 8_000, 12_000, 11_000]) {
    now += 50;
    if (isOutOfOrderPing(held, ts, now)) continue;
    held = { ts, receivedAtMs: now };
    applied.push(ts);
  }
  assert.deepEqual(applied, [5_000, 9_000, 12_000]);
});

test('outcome summary across topics', () => {
  assert.equal(summariseTopicOutcomes(['ok', 'ok']), 'ok');
  assert.equal(summariseTopicOutcomes(['ok', 'timeout']), 'partial');
  assert.equal(summariseTopicOutcomes(['http_error', 'timeout']), 'timeout');
  assert.equal(summariseTopicOutcomes(['http_error', 'exception']), 'exception');
  assert.equal(summariseTopicOutcomes(['http_error']), 'http_error');
  assert.equal(summariseTopicOutcomes([]), 'exception');
});
