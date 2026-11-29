// D105 — bound and order the SEND side.
//
// Found on the 2026-11-28 walk test: a pocketed phone kept taking fixes for 48 minutes while
// nothing it sent completed. Every request simply WAITED (none failed: they all landed in one
// burst when the network came back), because nothing here had a time limit. Each fix started a
// new request, so 81 of them piled up and were released together, out of order.
//
// Three small pure pieces, no React Native imports, so node can test them:
//   1. bounded()         — run one async step with a deadline; a hang becomes a 'timeout' result.
//   2. makeLatestWins()  — at most ONE send in flight; while it runs, only the NEWEST waiting
//                          item is kept. A silence can never turn into a replay burst, and sends
//                          can never overtake each other.
//   3. isOutOfOrderPing()— receive side: a position older than the one already held for that
//                          rider is not applied (covers senders still on an older build).
//
// Pillar II §2: nothing here reads or writes the database, and nothing here sees coordinates
// except as an opaque item passed through.

// Generous on purpose: a healthy send completes well under a second, so this never clips a real
// one; it only ends a stalled one. Also the longest a newer position can wait behind a dead send.
export const SEND_TIMEOUT_MS = 10_000;

export type BoundedResult<T> =
  | { kind: 'done'; value: T; elapsedMs: number }
  | { kind: 'timeout'; elapsedMs: number }
  | { kind: 'exception'; error: unknown; elapsedMs: number };

export interface BoundedDeps {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

// Every bounded() step still running, so its deadline can be enforced WITHOUT a JavaScript timer.
// Review r1: React Native stops firing JS timers while the Android activity is paused, unless a
// headless task is running. A pocketed phone is exactly that case, so setTimeout alone would not
// end a stalled request until the phone was unlocked. Location fixes and engine heartbeats DO
// reach JavaScript in the background, so the callers sweep on each of them (sweepBounded).
const running = new Set<{ startedMs: number; timeoutMs: number; expire: () => void }>();

// Ends every bounded() step that has outlived its deadline, by the caller's clock. Called on each
// location fix, each engine heartbeat and each position offer. Cheap: the set holds only requests
// in flight. Returns how many were ended (evidence for tests and logs).
export function sweepBounded(nowMs: number = Date.now()): number {
  let ended = 0;
  for (const entry of [...running]) {
    if (nowMs - entry.startedMs >= entry.timeoutMs) {
      entry.expire();
      ended += 1;
    }
  }
  return ended;
}

// Runs `run` with an AbortSignal that fires at the deadline. Resolves (never rejects) with what
// happened. The deadline wins even if `run` ignores the signal: the caller is released, and the
// abandoned promise's late result is swallowed. The deadline comes from a timer when timers run
// (foreground) and from sweepBounded() when they do not (pocketed).
export async function bounded<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = SEND_TIMEOUT_MS,
  deps: BoundedDeps = {},
): Promise<BoundedResult<T>> {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const startedMs = now();
  const controller = new AbortController();
  let timer: unknown;
  let timedOut = false;
  let expire: () => void = () => undefined;
  const deadline = new Promise<'deadline'>((resolve) => {
    expire = () => {
      if (timedOut) return;
      timedOut = true;
      controller.abort();
      resolve('deadline');
    };
    timer = setTimer(expire, timeoutMs);
  });
  const entry = { startedMs, timeoutMs, expire };
  running.add(entry);
  try {
    const work = run(controller.signal);
    // The abandoned promise must not surface as an unhandled rejection after the deadline.
    work.catch(() => undefined);
    const winner = await Promise.race([work.then((value) => ({ value })), deadline]);
    if (winner === 'deadline') return { kind: 'timeout', elapsedMs: now() - startedMs };
    return { kind: 'done', value: winner.value, elapsedMs: now() - startedMs };
  } catch (error) {
    // An aborted fetch rejects with AbortError: that IS the timeout, not a separate failure.
    if (timedOut) return { kind: 'timeout', elapsedMs: now() - startedMs };
    return { kind: 'exception', error, elapsedMs: now() - startedMs };
  } finally {
    running.delete(entry);
    clearTimer(timer);
  }
}

export interface LatestWins<T> {
  // Hand over an item. Sent at once if nothing is in flight; otherwise it replaces whatever was
  // waiting. Never throws.
  offer: (item: T) => void;
  // True while a send is running. Used to avoid discarding a lane that is mid-send.
  inFlight: () => boolean;
}

// `send` must settle (resolve or reject) in bounded time — pair it with bounded(). `dropped`,
// passed to `send`, is how many older waiting items were replaced by a newer one while the
// previous send was running: evidence for the outcome log, nothing more.
export function makeLatestWins<T>(send: (item: T, dropped: number) => Promise<unknown>): LatestWins<T> {
  let busy = false;
  let waiting: { item: T } | null = null;
  let dropped = 0;
  const start = (item: T, skipped: number): void => {
    busy = true;
    let p: Promise<unknown>;
    try {
      p = send(item, skipped);
    } catch (e) {
      p = Promise.reject(e);
    }
    void p
      .catch(() => undefined)
      .then(() => {
        busy = false;
        if (waiting) {
          const next = waiting.item;
          const skippedNow = dropped;
          waiting = null;
          dropped = 0;
          start(next, skippedNow);
        }
      });
  };
  return {
    offer: (item) => {
      if (!busy) {
        start(item, 0);
        return;
      }
      if (waiting) dropped += 1;
      waiting = { item };
    },
    inFlight: () => busy,
  };
}

// How long a held position stays authoritative for ordering. After this, whatever arrives is
// taken (a rider's second device, or a phone whose clock was corrected, must not be shut out
// forever by one position with a later timestamp).
export const PING_ORDER_WINDOW_MS = 120_000;

// Receive side. True when `ts` (sender clock) is older than the position already held for the
// same rider (`heldTs`, same sender clock) AND that held position arrived recently
// (`heldReceivedAtMs`, my clock). Positions without a usable timestamp are never out of order.
export function isOutOfOrderPing(
  held: { ts?: unknown; receivedAtMs?: unknown } | null | undefined,
  ts: unknown,
  nowMs: number,
  windowMs: number = PING_ORDER_WINDOW_MS,
): boolean {
  if (!held) return false;
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return false;
  if (typeof held.ts !== 'number' || !Number.isFinite(held.ts)) return false;
  if (ts >= held.ts) return false;
  const receivedAt = typeof held.receivedAtMs === 'number' ? held.receivedAtMs : null;
  if (receivedAt === null) return true;
  return nowMs - receivedAt <= windowMs;
}

export type SendOutcome = 'ok' | 'partial' | 'http_error' | 'timeout' | 'exception';

// One outcome for a send that fans out to several topics. 'ok' = every topic answered 2xx;
// 'partial' = at least one did and at least one did not; otherwise the most telling failure
// (a timeout says more than an exception, which says more than an http error... in that order
// because a timeout is the egress-suppression signature this instrument exists to catch).
export function summariseTopicOutcomes(
  outcomes: ReadonlyArray<'ok' | 'http_error' | 'timeout' | 'exception'>,
): SendOutcome {
  if (outcomes.length === 0) return 'exception';
  const ok = outcomes.filter((o) => o === 'ok').length;
  if (ok === outcomes.length) return 'ok';
  if (ok > 0) return 'partial';
  if (outcomes.includes('timeout')) return 'timeout';
  if (outcomes.includes('exception')) return 'exception';
  return 'http_error';
}
