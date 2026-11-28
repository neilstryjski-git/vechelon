// D104 — a position at join.
//
// Found 2026-11-28 (versionCode 6): a rider who joined indoors was in the Captain's roster and not
// on the map for 1 min 52 s, because nothing is sent or stored until the location engine's first
// fix, and indoors that fix is slow. The phone usually already HAS a recent position (the OS
// last-known one, or a quick network fix), so the join uses it once, as a stand-in until the
// engine's first real fix replaces it.
//
// Pure decisions only — no React Native imports — so node can test them. The caller
// (hooks/useFleetPositions.ts) does the reading, the write and the send, and runs this ONLY inside
// the same gate that starts the engine, so nothing is shared before the rider has consented.

export interface JoinFixCandidate {
  lat: number;
  lng: number;
  // When the OS took this fix (ms since epoch, device clock).
  timestampMs: number;
  // Reported horizontal accuracy in metres; null when the OS gave none.
  accuracyM: number | null;
}

// Never older than the Stopped threshold's default (2 min). The stand-in is sent as 'stopped',
// and receivers age a live ping by when it ARRIVED, so an older fix would look fresher on their
// map than it is. Older than this, nothing is sent and the engine's first fix is awaited as before.
export const JOIN_FIX_MAX_AGE_MS = 120_000;
// A network fix can be hundreds of metres out. A marker that far off is worse than a short wait.
export const JOIN_FIX_MAX_ACCURACY_M = 150;
// How long to wait for a fresh quick fix when the OS has no usable last-known one.
export const JOIN_FIX_TIMEOUT_MS = 8_000;

export function isUsableJoinFix(
  c: JoinFixCandidate | null | undefined,
  nowMs: number,
  maxAgeMs: number = JOIN_FIX_MAX_AGE_MS,
  maxAccuracyM: number = JOIN_FIX_MAX_ACCURACY_M,
): c is JoinFixCandidate {
  if (!c) return false;
  if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return false;
  if (Math.abs(c.lat) > 90 || Math.abs(c.lng) > 180) return false;
  if (c.lat === 0 && c.lng === 0) return false; // the "no fix" placeholder some devices report
  if (!Number.isFinite(c.timestampMs)) return false;
  const age = nowMs - c.timestampMs;
  // A fix stamped in the future is a clock fault; allow a few seconds of skew, no more.
  if (age < -5_000 || age > maxAgeMs) return false;
  // Negative accuracy is how some platforms flag an invalid fix (review r1).
  if (c.accuracyM !== null && (!Number.isFinite(c.accuracyM) || c.accuracyM < 0 || c.accuracyM > maxAccuracyM)) return false;
  return true;
}

// First usable candidate, in the order given (last-known first, then the fresh quick fix).
export function pickJoinFix(
  candidates: ReadonlyArray<JoinFixCandidate | null | undefined>,
  nowMs: number,
): JoinFixCandidate | null {
  for (const c of candidates) if (isUsableJoinFix(c, nowMs)) return c;
  return null;
}

// The stand-in is used only if the engine has not produced a fix in the meantime. Its timestamp is
// the fix's own (clamped to now for small forward skew), never the moment of sending.
export function joinPingTs(c: JoinFixCandidate, nowMs: number): number {
  return Math.min(c.timestampMs, nowMs);
}

// How long the stand-in waits for the join to settle before giving up (the screen itself settles
// the join after 5 s whatever happened, so this only has to outlast that).
export const JOIN_READY_WAIT_MS = 8_000;

export type JoinStandInOutcome =
  | 'engine_first' // the engine produced a fix first: nothing to stand in for
  | 'cancelled' // the rider left, or the screen closed
  | 'not_ready' // the join (and the rider's consent step) did not settle in time
  | 'no_fix' // the phone has no recent, accurate enough position
  | 'not_written' // the row already holds a position at least as new, or is not there: nothing sent
  | 'sent';

export interface JoinStandInDeps {
  // Resolves true once the join row is written AND this rider has passed the consent step.
  waitReady: () => Promise<boolean>;
  engineHasFix: () => boolean;
  cancelled: () => boolean;
  lastKnown: () => Promise<JoinFixCandidate | null>;
  quickFix: () => Promise<JoinFixCandidate | null>;
  // Conditional store. True ONLY when a row was actually changed.
  persist: (fix: JoinFixCandidate, ts: number) => Promise<boolean>;
  send: (fix: JoinFixCandidate, ts: number) => void;
  now: () => number;
}

// The whole stand-in sequence, with every effect injected so node can test the ordering.
//
// ORDER MATTERS (review r1):
//  - after the join has settled: the server admits a sender only once their row carries the
//    first-open mark, and a refused send is answered 202 and silently dropped; the store matches
//    no row before the insert;
//  - stored before sent, and sent ONLY when the store changed the row. That makes "a real join"
//    the trigger (the row had no position, or an older one). Reopening the map mid-ride finds a
//    position at least as new already stored, writes nothing and sends nothing, so a moving
//    rider is never flipped to Stopped by their own stand-in.
export async function runJoinStandIn(d: JoinStandInDeps): Promise<{ outcome: JoinStandInOutcome; source: 'last_known' | 'quick_fix' | 'none' }> {
  const stop = (): JoinStandInOutcome | null =>
    d.cancelled() ? 'cancelled' : d.engineHasFix() ? 'engine_first' : null;
  let early = stop();
  if (early) return { outcome: early, source: 'none' };
  const ready = await d.waitReady().catch(() => false);
  early = stop();
  if (early) return { outcome: early, source: 'none' };
  if (!ready) return { outcome: 'not_ready', source: 'none' };

  let source: 'last_known' | 'quick_fix' | 'none' = 'none';
  let fix = pickJoinFix([await d.lastKnown().catch(() => null)], d.now());
  if (fix) source = 'last_known';
  if (!fix) {
    early = stop();
    if (early) return { outcome: early, source };
    fix = pickJoinFix([await d.quickFix().catch(() => null)], d.now());
    if (fix) source = 'quick_fix';
  }
  early = stop();
  if (early) return { outcome: early, source };
  if (!fix) return { outcome: 'no_fix', source };

  const ts = joinPingTs(fix, d.now());
  const wrote = await d.persist(fix, ts).catch(() => false);
  early = stop();
  if (early) return { outcome: early, source };
  if (!wrote) return { outcome: 'not_written', source };
  d.send(fix, ts);
  return { outcome: 'sent', source };
}
