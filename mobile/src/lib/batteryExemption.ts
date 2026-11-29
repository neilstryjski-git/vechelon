// W318 — guide the rider to the "Unrestricted" battery setting, and CONFIRM it.
//
// Why: an aware user had seen the old one-time prompt and believed the setting was done. It was
// not ("Optimised"), and that phone went 48 minutes without delivering a position (D105). The
// old prompt showed once per rider, opened Android's list of ALL apps, and never looked at the
// result. This flow reads the real setting at every ride start, offers Android's own one-tap
// "Allow" dialog, and reads the setting again afterwards.
//
// Pure: every platform call is injected, so node tests the whole sequence. The React Native
// binding is in batteryGuards.ts.
//
// Rules kept (Pillar III R3-49): advisory only. Nothing here is awaited by ride join or by the
// engine start, and every failure ends quietly.
//
// Play policy (checked 2026-11-29, Android "Optimize for Doze and App Standby"): the direct
// request is allowed only where Doze or App Standby breaks the app's core function; "Safety app:
// apps that keep their users and their families safe" is listed as an acceptable use case.

export type ExemptionState = 'exempt' | 'optimised' | 'unknown';

export type ExemptionWarningChoice = 'allow' | 'not_now';

export type ExemptionOutcome =
  | 'not_android'
  | 'already_exempt' // nothing shown
  | 'unknown' // the setting could not be read: say nothing rather than nag wrongly
  | 'declined' // rider chose Not now on our warning
  | 'granted' // setting is now exempt, confirmed by reading it back
  | 'still_optimised' // dialog was shown, setting unchanged (rider chose Deny)
  | 'dialog_unavailable' // Android's dialog could not be opened; manual route offered
  | 'error';

export interface ExemptionDeps {
  os: string;
  // true = exempt ("Unrestricted"), false = optimised, null = could not be read.
  readExempt: () => Promise<boolean | null>;
  // Our own warning. Resolves with the rider's choice.
  showWarning: () => Promise<ExemptionWarningChoice>;
  // Android's one-tap dialog. Resolves when it closes; false if it could not be opened.
  requestExemption: () => Promise<boolean>;
  // Both result messages RESOLVE WHEN DISMISSED (review r1): whatever the caller shows next
  // (the Battery Saver advisory) must not cover or replace them.
  showConfirmed: () => Promise<void>;
  // Shown when the setting is still optimised after the dialog; carries the manual route.
  showStillOptimised: (dialogOpened: boolean) => Promise<void>;
  // Ends a message that never reports back (alert could not be shown, activity recreated), so
  // one lost callback cannot hold up whatever follows. Injected for tests.
  settleAfterMs?: number;
  wait?: (ms: number) => Promise<void>;
}

export function exemptionStateOf(value: boolean | null | undefined): ExemptionState {
  if (value === true) return 'exempt';
  if (value === false) return 'optimised';
  return 'unknown';
}

// A message the rider never answers must not hang the sequence forever: after `settleAfterMs`
// it is treated as dismissed. Long, because a rider reading it is the normal case.
export const EXEMPTION_SETTLE_MS = 120_000;

function settled<T>(shown: Promise<T>, deps: ExemptionDeps, fallback: T): Promise<T> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return Promise.race([shown, wait(deps.settleAfterMs ?? EXEMPTION_SETTLE_MS).then(() => fallback)]);
}

// One pass, run at every ride start. Never throws.
export async function runBatteryExemptionCheck(deps: ExemptionDeps): Promise<ExemptionOutcome> {
  if (deps.os !== 'android') return 'not_android';
  try {
    const before = exemptionStateOf(await deps.readExempt().catch(() => null));
    if (before === 'exempt') return 'already_exempt';
    if (before === 'unknown') return 'unknown';

    const choice = await settled(deps.showWarning(), deps, 'not_now' as ExemptionWarningChoice);
    if (choice !== 'allow') return 'declined';

    const opened = await deps.requestExemption().catch(() => false);
    // Read it back: the dialog closing says nothing about which button was pressed.
    const after = exemptionStateOf(await deps.readExempt().catch(() => null));
    if (after === 'exempt') {
      await settled(deps.showConfirmed(), deps, undefined);
      return 'granted';
    }
    await settled(deps.showStillOptimised(opened), deps, undefined);
    return opened ? 'still_optimised' : 'dialog_unavailable';
  } catch {
    return 'error';
  }
}
