import type BackgroundGeolocationType from 'react-native-background-geolocation';
import type { Location } from 'react-native-background-geolocation';
import * as Battery from 'expo-battery';
import { Platform } from 'react-native';

import { createFirstFixTracker, withTimeout, type EngineFirstFixInfo } from './engineFirstFix';
import { haversineDistanceM } from './geo';
import { sweepBounded } from './sendBound';
import { loadTrackingPingFlag, playTrackingPing } from './trackingPing';
import { engineAuthConfig } from './wiuTest';
import { WIU_TEST, WIU_SDK_VERSION, loadStopDetectionOff, persistStopDetectionOff } from './wiuTestFlag';
import { readPersistedActiveRide, clearPersistedActiveRide } from './activeRide';
import { supabase } from './supabase';
import { fetchRideStatus } from './rideStatus';
import { buildWakeAttemptPayload, decideForegroundHeartbeat } from './headlessLogic';
import { readStatusWithRetry, shouldReadStatusOnBeat, shouldTearDown } from './rideEndCheck';

export type { EngineFirstFixInfo } from './engineFirstFix';

// RC4 engine — Transistorsoft Background Geolocation (sole engine since W203).
//
// LAZY NATIVE BINDING: we `require()` the SDK lazily inside startBgGeo (and register
// onLocation there) rather than binding at module load. A top-level
// `import BackgroundGeolocation from ...` + a module-load `onLocation` registration would
// touch the native module the instant the bundle evaluates; deferring to first-track keeps
// import side-effect-free and is robust if the native module is ever absent (it throws at
// use, not at app start). This was load-bearing during the now-removed expo-only trial
// build (which excluded TS from autolinking); it's retained as defensive deferral.
let BackgroundGeolocation: typeof BackgroundGeolocationType | null = null;
function getBgGeo(): typeof BackgroundGeolocationType {
  if (!BackgroundGeolocation) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    BackgroundGeolocation = require('react-native-background-geolocation').default;
  }
  return BackgroundGeolocation as typeof BackgroundGeolocationType;
}
//
// WHY: expo-location structurally batches background location under Android Doze (the
// saffron/30ab walks: a wake-time burst, not a live 5s stream — a documented, unfixed
// expo limitation). This SDK is the Garmin/Life360-class native engine that streams
// continuously through Doze. We do NOT use its built-in HTTP layer; we keep OUR transport
// — the same REST broadcast + measurement sink the FGS path used — so the §4.1 model and
// all instrumentation are unchanged. This module is JUST the location source.
//
// LICENSE: none here on purpose. DEBUG builds run the full SDK unlicensed ("try before you
// buy"); only a RELEASE build needs the $399 Starter key. This is the free trial engine.

export interface BgFix {
  lat: number;
  lng: number;
  isMoving: boolean;
  ts: number; // device clock at receipt (we time on client_ts, never server ingest)
}

// D88 middle-ground diagnostic: the outcome of one heartbeat self-check, surfaced to the
// caller purely for the sink (so we can confirm ON-DEVICE that the heartbeat fires and
// whether it re-engaged). Not part of the location transport.
export interface HeartbeatCheckInfo {
  engineMoving: boolean; // was the engine already moving? (then onLocation owns it; we skip)
  sampled: boolean; // did we actually take a getCurrentPosition sample this beat?
  movedM: number | null; // metres from the last fix (null if no sample / no prior fix)
  reengaged: boolean; // did we force isMoving back on this beat?
}

// D88: how far the phone must have drifted from the last fix, measured on a heartbeat while
// STATIONARY, before we force the engine back to moving. ~= distanceFilter so GPS jitter at a
// standstill (typically 10–30 m) can't false-trigger a re-engage.
const HEARTBEAT_MOVE_THRESHOLD_M = 40;

// onLocation / onMotionChange are registered ONCE (the first time tracking starts), then
// persist for the process — so we route them through swappable refs rather than
// re-subscribing per ride (re-subscribing would stack listeners: the duplicate-handler bug
// we saw on the FGS path).
let currentHandler: ((fix: BgFix) => void) | null = null;
let currentMotionHandler: ((isMoving: boolean, fix: BgFix | null) => void) | null = null;
let currentHeartbeatHandler: ((info: HeartbeatCheckInfo) => void) | null = null;
let currentFirstFixHandler: ((info: EngineFirstFixInfo) => void) | null = null;
// W284 — engine lifecycle for the always-on telemetry tier (slate 6, R3-45). bgGeo stays
// ride-agnostic: the caller (useFleetPositions, which owns rideId) receives the event and
// records the counter. `reason` splits plugin-disabled from location-services-off (F-7).
export interface EngineEventInfo {
  // W286 adds 'wake_attempt' (full-capture only — the caller must not count it) and the
  // 'heartbeat_reassert' reason for an engine_started produced by the in-process re-assert.
  kind: 'engine_started' | 'engine_died' | 'wake_attempt';
  reason: 'start_resolved' | 'enabled_false' | 'provider_disabled' | 'heartbeat_reassert' | 'saved';
  detail?: Record<string, unknown>;
}
let currentEngineEventHandler: ((info: EngineEventInfo) => void) | null = null;
let configured = false;
let listenerBound = false;
// W284 guards: our OWN stopBgGeo() disables the plugin, which fires onEnabledChange(false) —
// that is a clean teardown, never an engine death. `engineRunning` ignores a stale
// enabledchange from a not-awaited previous stop() (warm restart), `diedReported` makes the
// death a one-shot per run.
let stopping = false;
let engineRunning = false;
let diedReported = false;
// W286: "we started this engine and have not stopped it". Set after start() resolves (startBgGeo
// and the heartbeat re-assert), cleared at the TOP of stopBgGeo and NEVER reset by its finally —
// unlike `stopping`, which is transient. A heartbeat whose getState() was in flight when we
// stopped therefore cannot re-assert the engine we just stopped.
let engineSession = false;
// W287: heartbeat cadence counter for the persisted-status read (reset per run) and a single-flight
// guard so a slow read never stacks across beats.
let beatIndex = 0;
let statusReadInFlight = false;

// W287: whether bgGeo currently owns a running engine session (set after start() resolves, cleared
// at the top of stopBgGeo). The R3-39 resume nudge is gated on it: a torn-down engine must not be
// poked back to life by a resume.
export function isEngineSessionActive(): boolean {
  return engineSession;
}

// W279 (wTBD2) — engine start → first fix bookkeeping for the Saver-at-start measurement.
// Pure tracker (engineFirstFix.ts); one report per engine run, surfaced to the caller the
// same way HeartbeatCheckInfo is (bgGeo stays ride-agnostic; the caller owns the sink).
const firstFixTracker = createFirstFixTracker();
// Bound the Battery Saver read at start() so measurement can never wedge the start path.
const SAVER_READ_TIMEOUT_MS = 1500;

function reportFirstFix(info: EngineFirstFixInfo | null): void {
  if (!info) return;
  try {
    currentFirstFixHandler?.(info);
  } catch (e) {
    console.warn('[Rail3][bgGeo] first-fix report failed', e);
  }
}

function reportEngineEvent(info: EngineEventInfo): void {
  try {
    currentEngineEventHandler?.(info);
  } catch (e) {
    console.warn('[Rail3][bgGeo] engine-event report failed', e);
  }
}

// W286 (B1 device-side, R3-42): re-engage a DISABLED engine from the in-process heartbeat while
// a durable active ride exists. Calls start() + changePace(true) directly — NOT startBgGeo(),
// which would overwrite the handler refs and re-open the first-fix run. Our own teardown in
// flight (`stopping`) wins. The onEnabledChange(true) this provokes is ignored by the death
// listener; resetting `diedReported` makes a later second death reportable again. Silent on
// success (R3-48: a completed self-heal is silent); the wake_attempt row is the evidence.
async function reassertEngine(BG: typeof BackgroundGeolocationType, event: 'heartbeat'): Promise<void> {
  const wake = (
    outcome: 'ok' | 'ok_no_pace' | 'failed' | 'skipped_no_ride' | 'skipped_stopping' | 'skipped_no_session',
    err?: string,
  ) =>
    reportEngineEvent({
      kind: 'wake_attempt',
      reason: 'heartbeat_reassert',
      detail: buildWakeAttemptPayload({ outcome, reason: 'enabled_false', event, engineEnabledBefore: false, context: 'foreground', err }),
    });
  let ride: Awaited<ReturnType<typeof readPersistedActiveRide>> = null;
  try {
    ride = await readPersistedActiveRide();
  } catch {
    ride = null;
  }
  const decision = decideForegroundHeartbeat({ engineEnabled: false, persistedRide: ride, stopping, engineSession });
  if (decision !== 'reassert') {
    if (decision !== 'proceed') wake(decision);
    return;
  }
  try {
    await BG.start();
  } catch (e) {
    wake('failed', e instanceof Error ? e.message : String(e));
    return;
  }
  // The engine IS running from here on — record that before anything else can fail, so a later
  // second death is reportable (mirrors startBgGeo).
  engineRunning = true;
  engineSession = true;
  diedReported = false;
  reportEngineEvent({ kind: 'engine_started', reason: 'heartbeat_reassert' });
  try {
    await BG.changePace(true);
    engineMoving = true;
    wake('ok');
  } catch (e) {
    // Started but not forced moving: the SDK's own motion detection governs; say so distinctly.
    wake('ok_no_pace', e instanceof Error ? e.message : String(e));
  }
}

// D88 middle-ground state. Both are updated from the onLocation / onMotionChange handlers so
// the heartbeat self-check can answer "am I already moving?" and "how far from my last fix?"
// without a round-trip to the caller. Module-level (like the handler refs) so they persist
// across rides for the life of the process.
let lastFixPos: { lat: number; lng: number } | null = null;
let engineMoving = false;

// Start high-accuracy tracking for a ride. Idempotent: ready() configures once.
//
// W261 un-force: the "for the trial" forced-streaming scaffold is GONE. We no longer set
// disableStopDetection or call changePace(true) — the SDK's native motion-activity
// detection now governs moving↔stationary, so a stopped phone goes QUIET (no redundant
// pings, the quota/traffic win) and fires an `onMotionChange(isMoving:false)` we hook to
// persist last-known position (W261). Cadence is DISTANCE-based (distanceFilter) instead of
// a forced 5s: speed-adaptive for free (tighter when fast/spread, looser when slow) with no
// state machine of ours. The optional `onMotionChange` handler is how the caller learns of
// the stationary transition. TUNING: distanceFilter (below) is a starting point to dial on a
// real ride via OTA. VALIDATION RISK (must be a BIKE incl. a slow seated climb, not a walk):
// the SDK false-judging a slow climber as stationary and dropping them from the live fleet —
// exactly the failure the forced scaffold used to paper over.
export async function startBgGeo(
  handler: (fix: BgFix) => void,
  onMotionChange?: (isMoving: boolean, fix: BgFix | null) => void,
  onHeartbeatCheck?: (info: HeartbeatCheckInfo) => void,
  onEngineFirstFix?: (info: EngineFirstFixInfo) => void,
  onEngineEvent?: (info: EngineEventInfo) => void,
): Promise<void> {
  currentHandler = handler;
  currentMotionHandler = onMotionChange ?? null;
  currentHeartbeatHandler = onHeartbeatCheck ?? null;
  currentFirstFixHandler = onEngineFirstFix ?? null;
  currentEngineEventHandler = onEngineEvent ?? null;
  stopping = false;
  engineRunning = false;
  diedReported = false;
  beatIndex = 0; // W287: the first beat of a run reads status
  statusReadInFlight = false; // W287: a read hung across a run boundary must not mute the next run
  // W279: cold = ready() has never run in this process; anything after is a warm re-start.
  const coldStart = !configured;
  // W279: kick off the (bounded, never-rejecting) Battery Saver read NOW so it overlaps the
  // listener binding and ready() work below instead of adding latency in front of start().
  // It is awaited only at the last moment before start(); by then it has almost always settled.
  const saverRead: Promise<boolean | null> =
    Platform.OS === 'android'
      ? withTimeout<boolean | null>(() => Battery.isLowPowerModeEnabledAsync(), SAVER_READ_TIMEOUT_MS, null)
      : Promise.resolve(null);
  const BG = getBgGeo();
  // W231: hydrate the audible-ping toggle once so the onLocation hot path reads a
  // cached flag (never storage). Off by default; see trackingPing.ts.
  void loadTrackingPingFlag();
  if (!listenerBound) {
    BG.onLocation(
      (location: Location) => {
        // D88: track the live fix + moving state so the heartbeat self-check can compare
        // against them without a caller round-trip.
        lastFixPos = { lat: location.coords.latitude, lng: location.coords.longitude };
        engineMoving = location.is_moving;
        // W279: first fix of this run only. The SDK's own timestamp lets a queued fix from the
        // PREVIOUS run (warm restart: stop() is not awaited before the next start()) be ignored
        // instead of recorded as a near-zero first fix. Parsed only while a run is pending.
        if (firstFixTracker.pending()) {
          const raw = location.timestamp as string | number; // SDK types it as string | number
          const fixTs = typeof raw === 'number' ? raw : Date.parse(raw);
          reportFirstFix(firstFixTracker.onFix(Date.now(), Number.isFinite(fixTs) ? fixTs : undefined));
        }
        currentHandler?.({
          lat: location.coords.latitude,
          lng: location.coords.longitude,
          isMoving: location.is_moving,
          ts: Date.now(),
        });
        // W231: opt-in audible field-QA chirp on each recorded fix (no-op unless the
        // toggle is on). TS-native playSound → rings under the FGS with the screen
        // locked, without enabling debug:true's diagnostic notification.
        playTrackingPing(BG);
      },
      (error) => {
        console.warn('[Rail3][bgGeo] location error', error);
      },
    );
    // W261: the stationary transition. `event.location` is the fix AT the stop, so it's the
    // position we persist as last-known (falls back to the caller's last coords if absent).
    BG.onMotionChange((event) => {
      const loc = event.location;
      // D88: mirror the moving state + last fix for the heartbeat self-check.
      engineMoving = event.isMoving;
      if (loc) lastFixPos = { lat: loc.coords.latitude, lng: loc.coords.longitude };
      currentMotionHandler?.(
        event.isMoving,
        loc
          ? { lat: loc.coords.latitude, lng: loc.coords.longitude, isMoving: event.isMoving, ts: Date.now() }
          : null,
      );
    });
    // D88 MIDDLE GROUND — engine liveness / re-engage self-check.
    //
    // The SDK's native motion detection can silently fail to notice a rider has started
    // moving: field-observed 2026-07-18 on a Galaxy S20 FE (12-min walk, ZERO fixes) while
    // the SAME person's S23 streamed ~20 fixes on the identical walk — every permission and
    // battery setting correct on both. So rather than TRUST the motion sensor to wake us, on
    // every heartbeat while STATIONARY we actively sample a fresh position and, if we've moved
    // past the threshold, force the engine back to moving. onLocation then resumes the live
    // stream. The scenario, exactly:
    //   given isMoving is off → when the heartbeat detects GPS movement → flip isMoving on.
    //
    // Cadence: Android fires onHeartbeat during the stationary state at heartbeatInterval
    // (min 60s) OFF the FGS — no preventSuspend needed (that is an iOS requirement and, on
    // Android, would keep the device fully awake = heavy battery). Battery cost here is one
    // brief getCurrentPosition per beat while stopped — far below continuous GPS.
    //
    // BOUNDARY: this only runs if the heartbeat fires, i.e. the FGS is alive. If the OS killed
    // the FGS outright (the S20 FE's actual failure — TerminateEvent + zero native events),
    // the heartbeat won't fire either; that class is covered by the captain-side silence
    // detection (D88 layer 2), NOT here.
    BG.onHeartbeat(() => {
      // D105: a heartbeat is a clock tick the OS still delivers while pocketed and standing still
      // (no fixes arrive then). End any stalled send or write that has outlived its deadline.
      sweepBounded();
      void (async () => {
        // W286: engine STATE first — `engineMoving` can be stale-true after a death, so it must
        // not short-circuit this check. A disabled engine during a persisted ride is re-asserted
        // and the D88 self-check is skipped for this beat. In-process heartbeats ride the FGS, so
        // an enabled:false here is rare; the headless task is the primary R3-42 path.
        let enabled: boolean | null = null;
        // W287: stopBgGeo() nulls the handler refs, so hold the engine-event handler for the
        // teardown evidence row that follows a stop.
        const currentEngineEventHandlerSnapshot = currentEngineEventHandler;
        try {
          enabled = (await BG.getState()).enabled;
        } catch (e) {
          console.warn('[Rail3][bgGeo] heartbeat getState failed', e);
        }
        // W287 (slate 13 / A2): the persisted-status check "hangs on B1's heartbeat" so a pocketed
        // phone converges too. Every beat when the engine is disabled (the read replaces a blind
        // re-assert on a Saved ride); every Nth beat when enabled (an enabled engine keeps
        // streaming on a Saved ride). Only an affirmative 'saved' tears down; null never does.
        if (enabled !== null && !statusReadInFlight && shouldReadStatusOnBeat({ beatIndex: beatIndex++, engineEnabled: enabled })) {
          statusReadInFlight = true;
          try {
            const ride = await readPersistedActiveRide();
            if (ride) {
              const { data } = await supabase.auth.getSession();
              if (data.session?.user?.id === ride.riderId) {
                const status = await readStatusWithRetry(() => fetchRideStatus(ride.rideId));
                if (shouldTearDown(status) && !stopping) {
                  // Same order as the headless path: engine FIRST, holder cleared only when the stop
                  // succeeded (a failed stop keeps the holder so the next beat re-reads and retries
                  // instead of going inert with the engine still streaming). Evidence is reported
                  // BEFORE stopBgGeo drops the handler refs.
                  const stopped = await stopBgGeo();
                  if (stopped) clearPersistedActiveRide();
                  currentEngineEventHandlerSnapshot?.({
                    kind: 'wake_attempt',
                    reason: 'saved',
                    detail: buildWakeAttemptPayload({
                      outcome: stopped ? 'torn_down_saved' : 'teardown_failed',
                      reason: 'saved',
                      event: 'heartbeat',
                      engineEnabledBefore: enabled,
                      context: 'foreground',
                    }),
                  });
                  return;
                }
              }
            }
          } catch (e) {
            console.warn('[Rail3][bgGeo] heartbeat status read failed', e);
          } finally {
            statusReadInFlight = false;
          }
        }
        if (enabled === false) {
          await reassertEngine(BG, 'heartbeat');
          return;
        }
        // A moving engine already streams via onLocation — nothing to re-engage.
        if (engineMoving) {
          currentHeartbeatHandler?.({ engineMoving: true, sampled: false, movedM: null, reengaged: false });
          return;
        }
        let movedM: number | null = null;
        let reengaged = false;
        try {
          // HeartbeatEvent.location is last-known/stale by contract — actively sample a fresh
          // fix. persist:false so this probe doesn't itself fire onLocation (we route it
          // ourselves below only when it actually means "moving").
          const loc = await BG.getCurrentPosition({ samples: 1, timeout: 30, persist: false });
          const cur = { lat: loc.coords.latitude, lng: loc.coords.longitude };
          movedM = lastFixPos ? haversineDistanceM(lastFixPos, cur) : Infinity;
          if (movedM >= HEARTBEAT_MOVE_THRESHOLD_M) {
            // The whole point: flip isMoving on so the SDK resumes the continuous stream.
            await BG.changePace(true);
            engineMoving = true;
            lastFixPos = cur;
            reengaged = true;
            // Route the triggering fix through the normal handler so the rider reappears live
            // IMMEDIATELY, not only on the next onLocation.
            reportFirstFix(firstFixTracker.onFix(Date.now())); // W279: a heartbeat sample counts as a fix
            currentHandler?.({ lat: cur.lat, lng: cur.lng, isMoving: true, ts: Date.now() });
          }
        } catch (e) {
          console.warn('[Rail3][bgGeo] heartbeat self-check failed', e);
        }
        currentHeartbeatHandler?.({ engineMoving: false, sampled: true, movedM, reengaged });
      })();
    });
    // W284 — engine death, detectable while the process lives. Bound ONCE like the others and
    // routed through the swappable handler ref. BOUNDARY (same as the heartbeat's): an OEM
    // that kills the process outright runs no JS, so nothing fires — that silence is the F-7
    // ambiguity the counters cannot resolve, recorded as such.
    BG.onEnabledChange((enabled: boolean) => {
      if (enabled || stopping || !engineRunning || diedReported) return;
      engineRunning = false;
      diedReported = true;
      reportEngineEvent({ kind: 'engine_died', reason: 'enabled_false' });
    });
    BG.onProviderChange((event: { enabled: boolean; gps?: boolean; network?: boolean; status?: number }) => {
      if (event.enabled || stopping || !engineRunning || diedReported) return;
      diedReported = true;
      reportEngineEvent({
        kind: 'engine_died',
        reason: 'provider_disabled',
        detail: { gps: event.gps ?? null, network: event.network ?? null, status: event.status ?? null },
      });
    });
    listenerBound = true;
  }
  if (!configured) {
    // v4 (Expo SDK 52-compatible) FLAT config. On Android `foregroundService: true`
    // runs the persistent-notification service that keeps GPS streaming through Doze.
    // v5's Config type is compound (geolocation/app/logger/authorization sub-groups), but the
    // legacy FLAT config below is still accepted at RUNTIME (v5.0.0 migration guide, with
    // deprecation warnings — the native layer maps the flat keys). We keep the v4-proven flat
    // config and cast through the compound type: re-nesting all ~15 keys by hand is riskier
    // (a misplaced key silently degrades tracking) than trusting the documented flat compat.
    // A full compound-config migration is a deferred cleanup (W208-class).
    const readyConfig = {
      desiredAccuracy: BG.DesiredAccuracy.High, // v5: renamed from BG.DESIRED_ACCURACY_HIGH
      // W261: DISTANCE-based cadence. ~40m is the STARTING point (tune on a real ride via
      // OTA). At road speed this sits near the old ~5s feel and tightens as riders speed up;
      // a stopped rider covers 0m → the SDK quiets and (after stopTimeout) fires the
      // stationary onMotionChange we persist last-known position from. NOT the SDK default
      // 10m (≈1s at bike speed, too chatty). locationUpdateInterval is now a provider RATE
      // CAP (a floor on spacing), not the cadence driver.
      distanceFilter: 40,
      locationUpdateInterval: 5000,
      fastestLocationUpdateInterval: 5000,
      disableElasticity: true, // pure fixed-distance filter — predictable to tune; elasticity would COARSEN at speed
      // D88: drive the onHeartbeat self-check. 60s is Android's floor (impossible to go
      // faster). No preventSuspend — on Android the heartbeat fires during the stationary
      // state off the FGS without it, and preventSuspend would keep the device fully awake
      // (heavy battery) for no gain here. See the onHeartbeat handler above.
      heartbeatInterval: 60,
      stopOnTerminate: false,
      // W286 (B1 device-side): keep the FGS alive after the user swipes the app away AND boot a
      // headless JS context for heartbeat / terminate / providerchange (see headlessTask.ts,
      // registered from index.ts). Android-only; requires stopOnTerminate:false; JS-only config
      // (OTA-able) — the native lib already supports it. Must be device-validated (swipe-away).
      enableHeadless: true,
      startOnBoot: false,
      foregroundService: true,
      showsBackgroundLocationIndicator: true,
      locationAuthorizationRequest: 'Always',
      // W320 TEST-ONLY (Ledger §6 wTBD3): {} in every build but the `wiu-test` profile.
      ...engineAuthConfig(WIU_TEST),
      backgroundPermissionRationale: {
        title: 'Keep sharing your position while pocketed?',
        message:
          "Vechelon shares your position with your ride's Captain and support crew while a ride is active, even when your screen is locked. If you raise a Beacon, the riders on your ride see it too.",
        positiveAction: 'Allow',
        negativeAction: 'Cancel',
      },
      notification: {
        title: 'Vechelon — sharing your position',
        text: "Shared with your ride's Captain and support crew while the ride is active.",
      },
      // W232: debug OFF. The W231 audible-ping toggle now owns the "hear tracking from a
      // pocketed phone" signal (TS playSound on each fix) — WITHOUT debug:true's developer
      // diagnostic notification, which doesn't belong in front of club riders.
      // logLevel STAYS verbose on purpose: it's the fetchable on-device diagnostic log
      // (coords + per-fix hAcc) that powers the zero-build accuracy harness — the
      // "Send diagnostic log" button (logger.emailLog) feeds tools/rail3_ts_log_accuracy.py.
      // That log is on-device only, auto-expires (logMaxDays default 3), and is pulled
      // MANUALLY (emailLog/getLog — never uploadLog), so the no-coords-on-the-server posture
      // holds. W208 takes logLevel OFF for a production release.
      debug: false,
      logLevel: BG.LogLevel.Verbose, // v5: renamed from BG.LOG_LEVEL_VERBOSE
    };
    // W280 / Ledger B1: `autoSync` (and its companions `url`, `batchSync`, `syncThreshold`) are
    // EXCLUDED by ruling and deliberately absent from readyConfig — Vechelon never persists
    // coordinates server-side, and the SDK's own HTTP sync would upload raw fixes. Positions
    // travel over the Broadcast channel only. Do not wire these keys later.
    await BG.ready(readyConfig as unknown as Parameters<typeof BG.ready>[0]);
    configured = true;
  }
  // W279 (wTBD2): Battery Saver AT start() is the state the measurement keys on (a toggle during
  // warm-up is deliberately not tracked here). Open the run BEFORE start() so a fix that lands
  // while start() is still resolving is never missed; markStarted refines the start timestamp once
  // start() resolves. The read was started above and is bounded: null = unreadable, never a
  // blocked start.
  const saverOn = await saverRead;
  // W320 TEST-ONLY: apply the leg-3 stop-detection toggle before start(), on cold and warm starts
  // alike, then read the engine's own view back so the sink records what the SDK actually holds.
  const wiuDetail = WIU_TEST ? await applyWiuTestConfig(BG) : null;
  firstFixTracker.begin({ startTs: Date.now(), coldStart, saverOn });
  await BG.start();
  firstFixTracker.markStarted(Date.now());
  // W284 — engine_started counter (always-on floor). Reported AFTER start() resolves and never
  // awaited: the caller's write is fire-and-forget by contract.
  engineRunning = true;
  engineSession = true;
  reportEngineEvent({
    kind: 'engine_started',
    reason: 'start_resolved',
    detail: { cold_start: coldStart, saver_on: saverOn, ...(wiuDetail ?? {}) },
  });
  // D90 — FORCE the moving state at ride join. Per Transistorsoft's Philosophy of Operation,
  // start() leaves the engine STATIONARY with location-services OFF; it only begins tracking once
  // its Motion-Activity API detects movement OR the device exits a ~200m stationary geofence. TS
  // explicitly recommends calling changePace(true) for "start an activity" apps ("like a Jogging
  // App"). Joining a ride IS that moment — we KNOW the rider is about to be active. Without this,
  // if the phone is locked during the brief stationary warm-up (field-observed 2026-07-19, ride
  // f51f7add: locked ~4s after start → OS suspended the app before Activity-Recognition fired →
  // engine never left stationary → ZERO fixes for the whole ride, masked by the OS blue dot),
  // the ride can run completely dark.
  //
  // This is a ONE-SHOT kick, NOT the W261 forced-streaming scaffold: we do NOT set
  // disableStopDetection, so the SDK's stopTimeout still returns the engine to stationary
  // (services off) once the rider is genuinely stopped — deterministic engagement at the start
  // that matters, with the battery savings preserved when parked. Never throw into start().
  try {
    await BG.changePace(true);
  } catch (e) {
    console.warn('[Rail3][bgGeo] changePace(true) on start failed', e);
  }
}

// W320 TEST-ONLY (Ledger §6 wTBD3). Never called unless WIU_TEST. Sets stop detection from the
// persisted leg-3 toggle and returns what the engine reports, for the engine_started row: the
// Decision Brief needs the stop timeout and stop-detection state the SDK really ran with, not
// what we asked for. Never throws into start().
async function applyWiuTestConfig(BG: typeof BackgroundGeolocationType): Promise<Record<string, unknown>> {
  const want = await loadStopDetectionOff();
  const detail: Record<string, unknown> = { wiu_test: true, stop_detection_off_wanted: want, sdk_version: WIU_SDK_VERSION };
  try {
    await BG.setConfig({ disableStopDetection: want } as unknown as Parameters<typeof BG.setConfig>[0]);
  } catch (e) {
    detail.set_config_error = String(e).slice(0, 120);
  }
  try {
    const st = (await BG.getState()) as unknown as Record<string, unknown>;
    const geo = (st.geolocation ?? {}) as Record<string, unknown>;
    const auth = (st.authorization ?? {}) as Record<string, unknown>;
    detail.sdk_stop_detection_off = st.disableStopDetection ?? geo.disableStopDetection ?? null;
    detail.sdk_stop_timeout_min = st.stopTimeout ?? geo.stopTimeout ?? null;
    detail.sdk_auth_request = st.locationAuthorizationRequest ?? geo.locationAuthorizationRequest ?? auth.locationAuthorizationRequest ?? null;
  } catch (e) {
    detail.get_state_error = String(e).slice(0, 120);
  }
  return detail;
}

// W320 TEST-ONLY: the Home toggle for leg 3. Persists, and if the engine is already configured
// applies it at once; turning stop detection OFF also forces the moving state so the change takes
// hold mid-ride. No-op outside the test build.
export async function setWiuStopDetectionOff(next: boolean): Promise<void> {
  if (!WIU_TEST) return;
  await persistStopDetectionOff(next);
  if (!configured) return;
  const BG = getBgGeo();
  try {
    await BG.setConfig({ disableStopDetection: next } as unknown as Parameters<typeof BG.setConfig>[0]);
    if (next && engineRunning) await BG.changePace(true);
  } catch (e) {
    console.warn('[Rail3][bgGeo] W320 stop-detection toggle failed', e);
  }
}

// D86: re-engage tracking after a condition that can leave the SDK's native motion-activity
// detection stationary (motion detection idle) — notably ready()/start() running while Android Battery Saver was ON
// (Saver throttles the motion-activity API the engine relies on, W261). One forced 'moving'
// transition kicks the engine out of the stationary (idle) state; native detection resumes
// governing afterwards — we deliberately do NOT latch moving (that would regress W261's
// un-force). No-op if tracking was never configured, so it is safe to call anytime.
//
// EMPIRICAL: that changePace(true) fully revives a Saver-throttled engine is confirmed by the
// batched D86 field session; the call is additive and strictly better than the current dead state.
export async function nudgeBgGeo(): Promise<void> {
  if (!configured) return; // engine never initialised (or expo-only build) — nothing to nudge
  const BG = getBgGeo();
  try {
    await BG.changePace(true);
  } catch (e) {
    console.warn('[Rail3][bgGeo] nudge (changePace) failed', e);
  }
}

// Returns true when the engine is stopped (or there was nothing to stop), false when BG.stop()
// rejected — callers that clear durable state on teardown (W287) must only do so on true.
export async function stopBgGeo(): Promise<boolean> {
  // W284: our own stop is a clean teardown — mark it BEFORE stop() so the onEnabledChange(false)
  // it provokes is never counted as an engine death. W286: end the engine session here too, and
  // for good (no finally reset) — see `engineSession`.
  stopping = true;
  engineRunning = false;
  engineSession = false;
  // W279: a run that ends without ever producing a fix is a first-class measurement (how long
  // it ran), reported BEFORE the handler refs are dropped so the caller can still log it.
  reportFirstFix(firstFixTracker.onStop(Date.now()));
  currentHandler = null;
  currentMotionHandler = null;
  currentHeartbeatHandler = null;
  currentFirstFixHandler = null;
  currentEngineEventHandler = null;
  if (!BackgroundGeolocation) {
    stopping = false;
    return true; // never started (e.g. expo-only build) — nothing to stop
  }
  try {
    await BackgroundGeolocation.stop();
    return true;
  } catch (e) {
    console.warn('[Rail3][bgGeo] stop failed', e);
    return false;
  } finally {
    stopping = false;
  }
}
