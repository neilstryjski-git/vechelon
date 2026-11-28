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
  if (c.accuracyM !== null && (!Number.isFinite(c.accuracyM) || c.accuracyM > maxAccuracyM)) return false;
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
