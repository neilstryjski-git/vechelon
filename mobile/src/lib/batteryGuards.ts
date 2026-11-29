import { Alert, AppState, Linking, Platform } from 'react-native';
import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import * as Application from 'expo-application';
import * as IntentLauncher from 'expo-intent-launcher';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { createScreenLockSaverWatcher, type AppStateLike } from './advisoryPolicy';
import { runBatteryExemptionCheck, type ExemptionOutcome, type ExemptionWarningChoice } from './batteryExemption';

// Battery guards (W177 / Pillar II §2 Battery Saver & OEM mitigation, Pillar III
// R3-05/R3-06, SD-010, R-001).
//
// Two SEPARATE Android power toggles can silently stop background location and make a
// rider go "Dark" mid-ride; this module surfaces advisory, non-blocking prompts for
// both and holds a wakelock during an active ride:
//
//   1. Battery Saver / Low Power Mode  -> BATTERY_SAVER_SETTINGS        (R3-05/R3-06)
//   2. Per-app battery optimisation     -> Android's one-tap exemption dialog, checked at every
//                                          ride start and read back afterwards (W318)
//
// These are DISTINCT system settings — one does not cover the other (pitfall), so they
// have separate detection and separate prompts. Every prompt is advisory: it NEVER
// blocks ride join (pitfall), and the copy does not promise guaranteed tracking —
// these mitigations reduce, but cannot eliminate, OEM background-kill risk (pitfall).
//
// Android-only: on any other platform every entry point is a safe no-op. The ride flow
// (which lives on the held W172 chain) calls these on join / screen-lock / ride end.

const RIDE_WAKELOCK_TAG = 'rail3-active-ride';

const isAndroid = Platform.OS === 'android';

// --- Battery Saver (R3-05 / R3-06) ------------------------------------------------

// True when the OS Battery Saver / Low Power Mode is active. False (not throwing) on
// non-Android or any detection failure — a missed prompt is harmless, a crash is not.
export async function isBatterySaverOn(): Promise<boolean> {
  if (!isAndroid) return false;
  try {
    return await Battery.isLowPowerModeEnabledAsync();
  } catch {
    return false;
  }
}

async function openBatterySaverSettings(): Promise<void> {
  try {
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.BATTERY_SAVER_SETTINGS,
    );
  } catch {
    // Some OEMs lack the dedicated screen — give up silently rather than throw into
    // the ride flow. (The advisory copy already names the setting for manual access.)
  }
}

// The one Battery Saver advisory, shared by the join path (R3-05) and the screen-lock
// path (R3-06). Dismissible, with a settings shortcut; nothing awaits its outcome.
function showBatterySaverAdvisory(): void {
  Alert.alert(
    'Battery Saver is on',
    "Battery Saver can pause location updates and make you disappear from your " +
      "captain's map mid-ride. For reliable tracking, turn it off for this ride.",
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open settings', onPress: () => void openBatterySaverSettings() },
    ],
  );
}

// Advisory, non-blocking. If Battery Saver is on, shows a dismissible alert with a
// settings shortcut; the caller's ride-join flow proceeds regardless. `context` is for
// the caller's instrumentation only. Returns whether a prompt fired. This join-time path
// is deliberately NOT routed through the §5.1 collision gate — the gate is an unlock-time
// rule (self-health prompt vs Saver advisory) and there is no self-health prompt at join.
export async function promptIfBatterySaverOn(
  context: 'join' | 'screen-lock',
): Promise<boolean> {
  if (!(await isBatterySaverOn())) return false;
  showBatterySaverAdvisory();
  return true;
}

export type ScreenLockSaverOptions = {
  // R3-40 self-health prompt signal, read at UNLOCK. Wired to a stub (`() => false`) until
  // the self-health overlay ticket (W285) lands; that ticket only connects the signal — the
  // gate below already exists (W280 / Ledger B3 collision ruling).
  isSelfHealthPromptActive?: () => boolean;
};

// W280 (Ledger B3, R3-06): subscribe to surface the Battery Saver advisory across a screen
// lock. Screen lock is proxied by the AppState foreground → background/inactive transition
// (managed workflow; no native lock listener, by ruling). The lock event ARMS the check and
// the advisory is SURFACED at the next unlock, where Battery Saver is read and the Pillar II
// §5.1 collision rule is applied: the self-health prompt takes precedence and the Saver
// advisory suppresses while it fires; the Saver advisory stands alone when Saver is on but
// tracking is healthy. Surfacing at unlock is also what the platform does anyway — Android's
// RN DialogModule defers an Alert raised while the activity is paused and shows it on
// resume — so the gate runs at the moment the rider will actually see the dialog, with the
// self-health state of THAT unlock. The state machine itself lives in advisoryPolicy.ts
// (createScreenLockSaverWatcher) so its subscribe-once / dispose / one-per-lock-cycle
// behaviour is covered by node tests; this wrapper only binds the react-native pieces.
//
// Advisory only: nothing here is a precondition for join, engine start, or the recovery
// chain (R3-49). Returns an unsubscribe the caller invokes on leave / unmount.
export function watchBatterySaverOnScreenLock(
  opts: ScreenLockSaverOptions = {},
): () => void {
  if (!isAndroid) return () => {};
  return createScreenLockSaverWatcher({
    currentState: () => (AppState.currentState as AppStateLike) ?? 'active',
    addEventListener: (handler) => {
      const sub = AppState.addEventListener('change', (s) => handler(s as AppStateLike));
      return () => sub.remove();
    },
    readSaver: isBatterySaverOn,
    // Also held back while the W318 battery check is on screen (its system dialog looks like a
    // lock and unlock to this watcher).
    isSelfHealthPromptActive: () => exemptionFlowActive || (opts.isSelfHealthPromptActive?.() ?? false),
    show: showBatterySaverAdvisory,
  });
}

// D89: watchBatterySaverCleared (D86's Saver ON->OFF edge listener) was REMOVED here. Its
// primary signal — expo-battery's low-power listener — fires only while foregrounded, so it
// MISSED the common case (Saver toggled off while the phone is locked/backgrounded), which was
// field-confirmed to never fire (ride 82a08280: Saver ON->OFF, zero bg_nudge). It is superseded
// by the unified resume-nudge in useFleetPositions.onResume, which re-asserts the engine on every
// unlock regardless of cause (Saver, OEM-suspend, or a warm-up strand). See D90 / W277.

// --- Per-app battery optimisation: manual steps by manufacturer -------------------

export type OemBatteryInstructions = { manufacturer: string; steps: string };

// OEM-specific exclusion steps, selected by device manufacturer. Generic fallback for
// anything not in the known list (edge case). Deep OEM screens aren't standard
// intents, so the steps are instructional. They are shown only when Android's one-tap
// dialog did not change the setting, beside a button to Vechelon's own settings page.
export function getOemBatteryInstructions(): OemBatteryInstructions {
  const m = (Device.manufacturer ?? '').toLowerCase();
  if (m.includes('samsung')) {
    return {
      manufacturer: 'Samsung',
      steps:
        'Settings → Battery → Background usage limits → Never sleeping apps → add ' +
        'Vechelon. Then set Vechelon to "Unrestricted" under App battery usage.',
    };
  }
  if (m.includes('xiaomi') || m.includes('redmi') || m.includes('poco')) {
    return {
      manufacturer: 'Xiaomi',
      steps:
        'Settings → Apps → Manage apps → Vechelon → Battery saver → No restrictions, ' +
        'and enable Autostart for Vechelon.',
    };
  }
  return {
    manufacturer: Device.manufacturer ?? 'your device',
    steps:
      'Open Settings → Apps → Vechelon → Battery and set it to Unrestricted / exclude ' +
      'it from battery optimisation.',
  };
}

// --- W318: battery setting check at every ride start --------------------------------
//
// Replaces the one-time promptOemExclusionOnFirstJoin (W177), which showed once per rider,
// opened Android's list of all apps, and never checked the result. The sequence and its tests
// are in batteryExemption.ts; this binds the platform calls and holds the wording.
//
// WORDING: approved by the Senior PM 2026-11-29 (docs/rail3/sprint1/voice_tone_copy_list.md,
// section W318). "Optimized" is spelled as the phone's own screen spells it, on purpose, so the
// rider recognises the word there. Do not change it here without changing it there.

// true = exempt ("Unrestricted"), false = optimised, null = could not be read.
export async function readBatteryExempt(): Promise<boolean | null> {
  if (!isAndroid) return null;
  try {
    return !(await Battery.isBatteryOptimizationEnabledAsync());
  } catch {
    return null;
  }
}

// Android's own one-tap "Allow" dialog for THIS app. Resolves when the dialog closes; false if
// it could not be opened (the caller then offers the manual route).
async function requestBatteryExemption(): Promise<boolean> {
  // The INSTALLED application id, read natively (review r1). The app config is not safe here:
  // after an over-the-air update it is the update's config, evaluated without the build profile,
  // which names the test package instead of ca.vechelon.
  const pkg = Application.applicationId;
  if (!pkg) return false;
  try {
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
      { data: `package:${pkg}` },
    );
    return true;
  } catch {
    return false;
  }
}

function showExemptionWarning(): Promise<ExemptionWarningChoice> {
  return new Promise((resolve) => {
    Alert.alert(
      'Battery setting: Optimized',
      'Your phone may stop Vechelon sending your location when the screen is locked. ' +
        'Allow Vechelon to run in the background so your position keeps updating on the ride.',
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve('not_now') },
        { text: 'Allow', onPress: () => resolve('allow') },
      ],
      { cancelable: true, onDismiss: () => resolve('not_now') },
    );
  });
}

function showExemptionConfirmed(): Promise<void> {
  return new Promise((resolve) => {
    Alert.alert(
      'Battery setting: Unrestricted',
      'Vechelon can keep sending your location with the screen locked.',
      [{ text: 'OK', onPress: () => resolve() }],
      { cancelable: true, onDismiss: () => resolve() },
    );
  });
}

function showExemptionStillOptimised(): Promise<void> {
  const { steps } = getOemBatteryInstructions();
  return new Promise((resolve) => {
    Alert.alert(
      'Still set to Optimized',
      `Your location may stop updating when your phone is locked. To change it yourself:\n\n${steps}`,
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve() },
        {
          text: 'Open settings',
          onPress: () => {
            resolve();
            void Linking.openSettings().catch(() => {});
          },
        },
      ],
      { cancelable: true, onDismiss: () => resolve() },
    );
  });
}

// True from the moment the check starts until its last message is dismissed. While true, the
// screen-lock Battery Saver watcher and the self-health prompt hold back: opening Android's
// dialog pauses the app, and coming back from it looks like an unlock to both (review r1).
let exemptionFlowActive = false;
export function isBatteryExemptionFlowActive(): boolean {
  return exemptionFlowActive;
}

// Run at EVERY ride start. Silent when the setting is already Unrestricted or cannot be read.
// Advisory and non-blocking (R3-49): callers do not await this before joining or tracking.
export async function checkBatteryExemptionOnRideStart(): Promise<ExemptionOutcome | 'in_progress'> {
  if (exemptionFlowActive) return 'in_progress'; // one at a time; a second ride open does not restart it
  exemptionFlowActive = true;
  try {
    return await runBatteryExemptionCheck({
      os: Platform.OS,
      readExempt: readBatteryExempt,
      showWarning: showExemptionWarning,
      requestExemption: requestBatteryExemption,
      showConfirmed: showExemptionConfirmed,
      showStillOptimised: showExemptionStillOptimised,
    });
  } finally {
    exemptionFlowActive = false;
  }
}

// --- Active-ride wakelock ---------------------------------------------------------

// Hold a wakelock for the duration of an active ride. In the managed workflow this
// keeps the screen awake (expo-keep-awake); a deeper background/CPU partial wakelock
// is owned by the Foreground Service (separate concern). Tagged so concurrent
// keep-awake holders don't release each other.
export async function acquireRideWakelock(): Promise<void> {
  try {
    await activateKeepAwakeAsync(RIDE_WAKELOCK_TAG);
  } catch {
    // non-fatal — the ride continues without the screen-awake hint
  }
}

export function releaseRideWakelock(): void {
  try {
    deactivateKeepAwake(RIDE_WAKELOCK_TAG);
  } catch {
    // already released / unavailable — ignore
  }
}
