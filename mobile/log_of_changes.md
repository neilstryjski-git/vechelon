# Rail 3 Mobile — Log of Changes (LLD decisions)

## 2026-07-30 — W277 Architecture & state-machine survey (assessment only — ZERO code changed)

- SCOPE: survey task under G33. Two artifacts delivered to
  `productdocuments/rail 3 integration back to hands/`: `w277_artifact1_current_state.md`
  (six-domain state model + drift + SC-1–8 + integration surface) and
  `w277_artifact2_recommendations.md` (proposals for the Strategic Re-engagement session).
  Baseline surveyed: `rail3-integration` @ 2e422f8. No source file was modified — the dead
  detector code found below was deliberately LEFT IN PLACE per the brief's Edit Authority.
- CHANGE REQUEST applied first (Senior PM-approved 2026-07-27): G33 description candidate-example
  sentence replaced with the D91 engine-lifecycle consolidation; W277 `why` APPENDED (not rewritten)
  with the D91-supersedes-D86–D90 note.
- HEADLINE: the consolidation W277 was chartered to PROPOSE is already BUILT. D86's Saver-off
  listener was deleted, D89 + D90 prong 2 are one idempotent resume-nudge
  (`useFleetPositions.ts:330-348`), and D90 prong 1 is MERGED at `bgGeo.ts:261-265` — not "coded on
  branch" as the BDD inventory states. SC-6's dead-detector class is therefore NOT the D86–D90
  cluster; the real dead code is `watchBatterySaverOnScreenLock` (`batteryGuards.ts:77-85`, zero
  callers), whose absence ALSO silently drops committed behaviour (Pillar II §2 + committed R3-06).
- ENGINE VERDICT: healthy. D91 correctly implemented (deps `[backgroundReady, rideId, myRiderId]`).
  What is missing is the lifecycle AROUND the engine — BDD Layer 3 is entirely absent (no native
  heartbeat/headless, no autoSync, no server staleness, no FCM wake), so against OEM suspension of a
  HEALTHY engine there is still no mechanism and no surface reports the failure (R3-48 invariant
  does not hold).
- STOP POSTURE (R3-50, documented not selected): the build runs the stopTimeout-stationary posture —
  stop detection ACTIVE, `stopTimeout` never set so the vendor default 5 min governs
  (`node_modules/react-native-background-geolocation/src/declarations/interfaces/Config.d.ts:81`).
  Noted that this 5 min and the fleet-view Inactive default 5 min coincide by ACCIDENT, not design.
- DRIFT (f) REFUTED: there is no Leave Ride action. Departure is an implicit side effect of
  navigating off the map (`RideMapScreen.tsx:288-294`). The behaviour is implemented; the
  first-class action the finding describes is not.
- DRIFT (e) CORRECTED: guests are `ride_participants` rows (`account_id NULL`, `role='guest'`), not a
  separate entity; the map excludes them by a null-check, the ROSTER PAGE renders them by design
  (`RosterScreen.tsx:21-25`). Senior PM ruled 2026-07-30 that the PoC is not guest-exposed and the
  observed rows were captain-seeded test data — recorded as such. Structural note retained because
  Pillar II §1 (no guests in PoC) and §4.1/§4.2 ("Rider / Guest Rider", identical capability)
  contradict each other; that conflict is Brain territory (A1).
- LIFECYCLE GAP (largest non-engine finding): neither the auto-close nor the Hard Purge edge function
  is SCHEDULED — no pg_cron, no cron.schedule, no config.toml entry. The purge also touches NO Rail 3
  table, so `rail3_breadcrumb` retains the full leader route as JSONB indefinitely. R3-36 fails and
  V-008 would fail today.
- Two authorization defects found incidentally and filed separately with Senior PM approval:
  D93 (`participant_update_policy` has no WITH CHECK → a rider can self-promote to captain) and
  D94 (rail3 Broadcast authz is tenant-scoped, not ride-scoped → any tenant member can receive any
  ride's live GPS). Both are on shared Rails 1 & 2 schema that is LIVE ON PRODUCTION. Not fixed here.

## 2026-07-19 — D91 Engine torn down ~1s after ride start (the REAL root cause; supersedes D86–D90)

- THE FINDING (native TSLocationManager log, captain phone, Cinnamon ride): the engine started
  cleanly (requestLocationUpdates OK, Location-services ON, 3 fixes at 17:46:08.840), then the APP
  disabled it at 17:46:09.100 (`enabledchange` → Location-services OFF); it stayed `enabled:false`
  the whole ride. Battery Saver was a RED HERRING — the engine was switched OFF ~18 min BEFORE Saver
  was turned off, and the native engine never even saw the Saver-off (it had unsubscribed from
  powersave in the same teardown). Every `changePace(true)` nudge (D86/D88/D89/D90) was a no-op on
  the disabled engine — zero native trace — which is why the whole cluster failed in the field.
- ROOT CAUSE: the engine start/stop effect (`useFleetPositions`) had `thresholds` in its deps.
  `thresholds` = `ride?.thresholds` (RideMapScreen), an UNMEMOIZED fresh object built in
  `useRideDetails` when the ride DB read resolves (~1s after start). That reference change re-ran the
  effect: cleanup `void stopBgGeo()` + body `void startBgGeo()`, both UNAWAITED native-bridge calls,
  unordered. Battery Saver biased the captain's native scheduling so the `stop()` landed after the
  `start()` → `enabled:false`, no restart. Rider (Saver off) drained FIFO → survived. Confirmed
  end-to-end: native log + code trace (RideMapScreen.tsx:87 → useRideDetails.ts:119 → deps :548).
- FIX: decouple the engine lifecycle from threshold DATA. `thresholds` + the `SenderStateTracker`
  now live in refs; the engine effect deps are `[backgroundReady, rideId, myRiderId]` ONLY, so a
  tenant-thresholds update can never tear down the FGS. A separate effect rebuilds the tracker on
  `[thresholds]` (preserving the old "fresh tracker per thresholds" behavior) WITHOUT restarting it.
- SUPERSEDES the D86–D90 `changePace` cluster: they treated a non-existent "Saver throttles the
  engine" problem. Once D91 is validated, the nudges (and their resume-churn battery cost) should be
  re-evaluated/removed — a disabled engine can't be nudged, a healthy one doesn't need it. Left in
  place for now (idempotent no-ops on a healthy engine).
- STATUS: coded, tsc clean (deepLinkAuth only). NOT yet validated — needs a build + the same
  Saver-on walk; pass criterion = the captain produces CONTINUOUS gps_ping through the ride.

## 2026-07-18 — D83 Ad Hoc creation swallowed a failed captain self-RSVP (Lane B)

- ROOT CAUSE: `AdHocCreator.tsx` inserted the ride row FIRST, then self-RSVP'd the creator as
  `role='captain'` fire-and-forget — `if (partErr) console.warn(...)` and navigated on regardless. A
  failed self-RSVP left the ride ACTIVE with its own captain missing from `ride_participants`, which
  breaks the breadcrumb write RLS (`is_rail3_ride_captain`), the leader election, and §4.1 visibility.
- FIX (client-only): retry the self-RSVP up to 3× with short backoff; treat a duplicate (`23505` /
  "duplicate|unique") as success since the captain row is already present; on persistent failure
  DELETE the just-created ride (roll back the orphan) and throw so the existing catch surfaces the
  error and stays on the creator — never navigate into a captain-less ride. Atomic create+RSVP would
  need a server RPC (Lane A / bigger change); this client fix removes the silent-swallow and the
  orphan-active-ride without new schema.
- tsc clean (deepLinkAuth.ts only). Branch `d86-battery-saver-engine-start` (stacked with D86); rides
  the same batched EAS build + field session.

## 2026-07-18 — D86 Battery Saver at engine start leaves motion detection dead all ride (Lane B)

- ROOT CAUSE (proven in code; field-confirmed 2026-07-16 morning ride 06abdab3): the W177/D63
  Battery-Saver advisory fires AFTER `startBgGeo` — `useFleetPositions()` at RideMapScreen.tsx:81
  registers its engine effect before the join effect at :210-212 that calls
  `promptIfBatterySaverOn('join')`. So the Transistorsoft engine boots UNDER Saver, which throttles
  the native motion-activity API it relies on (W261). And `startBgGeo` is idempotent (`configured`
  flag), so complying with the advisory (Neil turned Saver off ~6s later) re-inits NOTHING. Result:
  captain emitted 2 `gps_ping` in 2h19m, `isMoving` never went true, invisible to the fleet — while
  his own OS-seeded self-view looked fine. Same handset logged 232 pings that evening (Saver off).
- FIX targets root cause #2 (compliance re-inits nothing), which makes #1 (ordering) moot: re-engage
  the engine when Saver is turned OFF mid-ride.
  - `bgGeo.ts`: new `nudgeBgGeo()` — one-shot `BG.changePace(true)` to kick the engine out of its
    dormant state; NOT a latched force (would regress W261's un-force). No-op if `!configured`;
    try/catch, never throws.
  - `batteryGuards.ts`: new `watchBatterySaverCleared(onCleared)` — fires on a true Saver ON→OFF edge
    via expo-battery `addLowPowerModeListener` (catches the in-foreground toggle, THE field case) with
    an AppState `'active'` backstop for a backgrounded toggle. Android-only; returns an unsubscribe.
  - `useFleetPositions.ts`: subscribe in the `startBgGeo` effect; on cleared → `nudgeBgGeo()` + log a
    `'bg_nudge'` measurement so the field session can confirm the fix fired and correlate with pings.
  - `measure.ts`: added `'bg_nudge'` to `MeasureKind`.
- EMPIRICAL ASSUMPTION: that `changePace(true)` fully revives a Saver-throttled engine — additive and
  strictly better than the dead state; validated by the batched D86 field session (which doubles as
  the cheap Saver-ON walk test). Status: CODED, not built/validated.
- tsc clean (only pre-existing deepLinkAuth.ts errors). APIs confirmed: expo-battery
  `addLowPowerModeListener`; `BG.changePace` typechecks. Branch `d86-battery-saver-engine-start` off
  field tip `d85-ride-lifecycle` (7ccaa3a). Rides one batched EAS build + field session with D83.

## 2026-07-06 — W261 un-force tracking + last-position-on-stop (G32)

- CONTEXT: under the "for the trial" forced-streaming scaffold (`disableStopDetection:true` +
  `changePace(true)` + `distanceFilter:0` @ 5s), W261 was INERT — a rider never went stationary,
  so there was no stop transition to persist and no quieting. This un-forces, which is the
  prerequisite that makes W261 meaningful. Ships via OTA (JS/config only, no native, no migration).
- bgGeo.ts (un-force): removed `disableStopDetection:true` and `changePace(true)`; `distanceFilter
  0→40` (DISTANCE-based cadence, speed-adaptive; ~40m is a STARTING point to tune on a real ride via
  OTA — NOT the SDK default 10m ≈ 1s at bike speed). Kept `disableElasticity:true` so 40m is a
  literal, predictable filter (elasticity would COARSEN at speed — the opposite of intent). Added
  `onMotionChange` plumbing (swappable `currentMotionHandler`, bound once alongside onLocation;
  cleared in stopBgGeo) exposing the moving↔stationary transition + the stop `location`.
- useFleetPositions.ts (W261 write): on `onMotionChange(isMoving:false)` send ONE 'stopped' broadcast
  at the stop position (fleet sees the stop immediately, not via Dark-staleness) AND persist
  last_lat/last_long/last_ping to the rider's OWN ride_participants row. Pillar II §2 — last-known at
  a MEANINGFUL EVENT, not a per-ping trail. RLS: `participant_update_policy` already allows
  `account_id = auth.uid()` → PURE CLIENT WRITE, no migration (ticket text overstated a new policy).
  SCOPED to `account_id = my uid` EXPLICITLY — the policy also lets a captain update anyone, so an
  unscoped update from a captain would clobber the whole fleet's last position. Both events land in
  the sink (`motion_change`, `last_position_write`) so a silent failure surfaces as data.
- measure.ts: added `motion_change` + `last_position_write` to MeasureKind.
- DEFERRED (noted, not built): keying SenderStateTracker off isMoving + deleting the MOVE_EPSILON_M
  distance heuristic. Under un-force the tracker's distance path is INERT (a stopped rider stops
  feeding it samples), so removing it now would churn tested code (riderState.test.mjs 8/8) for zero
  functional gain — cleaner as a fast-follow. Consequence for now: a stopped rider shows 'stopped'
  then decays to Dark on staleness, skipping the sender-side 'inactive' middle state (acceptable;
  receiver-side 'inactive' derivation is the deferred refinement).
- VALIDATION: MUST be on a BIKE incl. a slow seated climb (a walk is a bad proxy). THE risk to watch:
  the SDK false-judging a slow climber as stationary → a spurious 'stopped' + drop from the live
  fleet — exactly what the forced scaffold used to mask. stopTimeout (~5min default) governs
  stopped-latency and is the first knob to tune. Pairs with W262 (fetch-on-focus render) as the
  consumer of the persisted last-known.
- VERIFIED: tsc clean on all touched files (only the pre-existing deepLinkAuth ×2 remain);
  riderState.test.mjs 8/8. Pre-existing test failures unrelated (rlsIsolation needs creds;
  rideControlsLogic date-locale) — confirmed identical on the branch point.
- Reviewer (stride:task-reviewer): APPROVED, 0 issues (critical/important/minor). Verified the
  self-scoped participant write (no captain-clobber), D69 lazy-thenable avoided (awaited IIFE),
  one-per-stop privacy posture, valid 'stopped' payload, and once-bound motion-handler cleanup.

## 2026-07-06 — W262 fetch-on-focus render of stopped riders + live-supersedes (G32)

- CONSUMER of W261: a rider who STOPS goes quiet under the un-force (no more live pings), and
  on a focus-reconnect the receiver's `pings` map is cleared — so a stopped rider would simply
  DROP off the map. W262 renders them at their persisted last-known position instead.
- useFleetPositions.ts: new `lastKnown` state (Record<account_id,{lat,lng,ts}>) fetched from
  ride_participants(last_lat/last_long/last_ping) on OPEN and on every AppState→active. §4.1
  gated SERVER-SIDE by participant_tactical_select (the same policy the roster read uses — RLS
  returns only visible rows; same RP-16 affiliated-tenant breadth caveat noted on the roster).
  Fetch is at a meaningful event, never per-ping (Pillar II §2).
- FLEET MERGE rewritten from "iterate pings" to "iterate pings ∪ lastKnown, joined to roster."
  PRECEDENCE (the documented bug-that-bites): per rider, render the MORE RECENT of live-ping vs
  last-known — both are the SAME sender's clock (p.ts / last_ping both stamped Date.now() on
  that device), so directly comparable. `live && (!lk || live.ts >= lk.ts)` → live wins the
  instant it's fresher (no freeze at a rest stop after a rider rolls again); else last-known
  renders as 'stopped', greying to Dark on staleness. Moving riders render EXACTLY as before
  (fresh pings, no/older last-known) — existing behavior preserved. onUnknownRider fires ONLY
  for a live ping from an unrostered rider (mid-ride joiner), not for an RLS-hidden last-known.
- Keys align across all three sources (pings, roster, lastKnown ALL keyed by account_id;
  confirmed roster/useFleetPositions), so precedence matching is exact — the W261 write keyed
  by account_id was deliberately consistent with this.
- SCOPE NOTE: precedence merge kept INLINE (not extracted to a unit-tested pure fn) — the fleet
  loop was never unit-tested (hooks need RN test infra this repo lacks; tests are pure-logic
  node --test), and breaking the type import-cycle to extract it is disproportionate for a
  bike-validated PoC surface. Verified by review + on-device instead.
- VERIFIED: tsc clean on useFleetPositions (only pre-existing deepLinkAuth ×2); riderState 8/8 +
  mapLogic 11/11. Ships via OTA with the G32 chain (JS only, no migration). Validate on the same
  bike ride as W261/D73: stop a rider, background+refocus the SAG phone, confirm the stopped
  rider renders at their last spot and SNAPS to live the moment they roll again.

## 2026-06-27 — W234 breadcrumb → 4h-purged anchor-route TABLE (replaces the W233 window)

- DECISION (Sr PM): the table is the cleaner DESTINATION, not a fallback — complete route on
  every device, full course on a late open (hours-in), no tail/jump/divergence, and it's
  SIMPLER than the W233 seq-merge. Relaxes the no-server-coords posture under C1 (4h purge);
  the captain's route is ANONYMIZED (table keyed by ride_id, NO person-id). Live privacy
  policy updated to disclose it.
- SENDER (useFleetPositions): the captain accumulates its decimated route (`appendTrailPoint`,
  capped 1500) and UPSERTS it to `rail3_breadcrumb` on a ~60s throttle (BREADCRUMB_UPSERT_
  INTERVAL_MS). Route accumulated on EVERY device (so the captain's origin is caught from fix
  #1, pre-roster), upsert gated to captain via rosterRef. Broadcast reverted to a SINGLE point
  (no trail/trailBaseSeq) — the table carries history, not the broadcast. updated_at set every
  upsert so the 4h purge tracks LAST activity.
- RECEIVER (useBreadcrumb): FETCH the captain's full route from the table on mount + on
  AppState 'active' (resume) — one read restores the whole route after any absence; adopt only
  if `path.length >= current` (no truncation of a fresher live tail). Live single-point appends
  extend the tip between fetches. DELETED the W233 seq-merge/lastSeqRef/window + BREADCRUMB_
  WINDOW_POINTS.
- DB (live on staging xybgtbybdhxuwqjfcfkc): rail3_breadcrumb + RLS (read=participant,
  write=captain via SECURITY DEFINER helpers, no recursion) + role-matched GRANTs + pg_cron 4h
  purge. Migration reviewer-approved 0 issues; mobile reviewer-approved 0 crit/imp (3 minor
  comment/early-fix, applied). tsc clean (deepLinkAuth.ts only). Net -36 lines vs W233.
  Tomorrow's ride still runs the already-flashed transient W233; the table version is the next
  build.

## 2026-06-27 — W233 enhanced breadcrumb: lock-independent route via windowed broadcast-the-trail

- PROBLEM: the breadcrumb was reconstructed receiver-side from ephemeral broadcasts, so a rider
  locked for a stretch permanently lost that segment (straight line on unlock).
- APPROACH (Sr PM, transient/no-table; #1 late-joiner-from-join OK, #2 only-recent-portion OK): the
  captain (breadcrumb leader) keeps a BOUNDED recent window of its own decimated trail
  (`BREADCRUMB_WINDOW_POINTS=250` ≈ ~8KB, NOT the ~50KB full history — the perf knob) + a monotonic
  `trailSeq`, and attaches `{trail, trailBaseSeq}` to each broadcast. Receiver merges by seq: appends
  only points newer than `lastSeqRef`; a lock WITHIN the window bridges the gap, a lock LONGER than the
  window takes a single jump (accepted). Late joiner adopts the recent window.
- New `lib/breadcrumbTrail.ts` (shared decimation/cap + window const, extracted from useBreadcrumb).
  `useFleetPositions.ts`: captain-gated window broadcast (role via `rosterRef`, NOT an effect dep — no
  FGS churn); window snapshotted (`.slice()`) into the async-serialized payload to avoid mid-flight
  mutation desync. `useBreadcrumb.ts`: seq-merge + legacy single-point fallback for older captains.
- PERF: ~6× lighter than full-trail; only the captain's broadcast grows (~8KB), riders unchanged.
  Window size is the UAT tuning knob. Reviewer-approved (0 crit/imp; 1 minor .slice() applied).
  tsc clean (deepLinkAuth.ts only). Live-location R1 unaffected (fleet handler ignores `trail`).

## 2026-06-14 — D57 + D60 end-ride fixes (fieldbuild batch, cont.)

**D60 — misleading "check your permissions" on an already-saved ride:**
- `screens/RideControls.tsx` `confirmEndRide`: split the conflated guard. A real
  write/RLS failure (`updErr`) shows the error; 0 rows with NO error means the ride
  was ALREADY saved (idempotent `.eq('status','active')` guard) → success, leave the
  map, no scary message. `generate-ride-summary` is now invoked ONLY when a row was
  actually closed (`closedNow`), not on an already-saved no-op.

**D57 — ending a ride didn't propagate to other devices:**
- `hooks/useRideChannel.ts`: new `RIDE_ENDED_EVENT` broadcast event.
- `screens/RideControls.tsx`: captain emits `RIDE_ENDED_EVENT` on the shared channel
  after ending (awaited, ack:true, best-effort) — needs the channel, passed as a new
  prop from RideMapScreen.
- `screens/RideMapScreen.tsx`: non-captains react two ways — (a) live, the captain's
  broadcast → Alert + `goBack()`; (b) fresh open of an already-saved ride
  (`ride.status !== 'active'`) → same leave-the-map path (broadcast is ephemeral, so
  a late joiner relies on status). Both gated on `myRole !== 'captain'` AND ride
  loaded (so we don't bind during the pre-load 'member' phase or double-fire); the
  captain navigates itself in `confirmEndRide`. `leftEndedRef` guards double-firing.

**Validation:** `tsc --noEmit` clean except the pre-existing `deepLinkAuth.ts`
ParsedURL errors. Field-test blockers cleared — the end-ride lifecycle
(DoD-07 / R3-35 / V-008) is now exercisable on-device.


Low-level design decisions for the Rail 3 mobile app, recorded per the Product Trio
Hands/Tech-Lead convention. One entry per material decision.

## W178 — Tenant theming: custom React Context (not react-native-paper) — S0-008

**Decision:** Implement `ThemeProvider` as a custom React Context + `useTheme()` hook
(`mobile/src/theme/ThemeProvider.tsx`), rather than adopting `react-native-paper`'s
`PaperProvider`/`MD3Theme`.

**Why:**
- The app carries only three brand fields (`primary_color`, `accent_color`,
  `logo_url`) plus the club name. A full UI-kit theming system is dead weight for
  that surface area in a PoC.
- The screens already style with plain `StyleSheet`; Paper would mean either
  migrating components to Paper primitives or running two theming systems in
  parallel. Neither is justified.
- A Context + hook mirrors the web app's lightweight tenant-config fetch
  (`admin/src/pages/rider/AuthPage.tsx`) with **no new dependency**.

**Trade-off:** If Rail 3 later needs Material components (elevation, ripples,
themed inputs at scale), revisit Paper then. The `useTheme()` surface is small, so
swapping the provider implementation later is low-cost.

**Notes:**
- Brand columns are American spelling in the `tenants` table (`primary_color`,
  `accent_color`) — the W178 ticket text said `*_colour`; the table is the source
  of truth.
- Tenant resolved at runtime from `EXPO_PUBLIC_TENANT_SLUG` (env), never a
  hard-coded UUID. Anon can read `tenants` (`tenant_public_select_policy`), so
  branding loads pre-auth on the sign-in screen.

---

## 2026-06-14 — W194 hardening + D63 wiring + W195 identity hydration (fieldbuild batch)

Pre-build batch for the consolidated field APK. Three coordinated mobile-lane changes.

**W194 — background-GPS hardening (architecture validate-as-is; two fold-ins):**
- `lib/supabase.ts`: added `lock: processLock` to the auth client. The foreground
  app + headless FGS TaskManager task share one AsyncStorage session; a single-use
  refresh-token rotation racing across them is the prime suspect for a sender going
  Dark ~1h in. The lock re-loads the session from storage before each rotation.
  CAVEAT logged in-code: processLock is per-JS-context; the FGS task is a separate
  context, so this serializes WITHIN each context and leans on the AppState handoff
  to keep contexts from refreshing at once. Residual cross-context race = the #1
  thing the >60-min token-survival field test must watch.
- `hooks/useFleetPositions.ts`: AppState background handoff now gates start on
  `=== 'background'` (was the `else` branch of `!== 'active'`), and ignores the
  transient iOS `inactive` state, so control-centre / call / app-switcher flaps
  can't churn the foreground service.

**D63 — route background permission behind the W176/W177 flow (de-stages the inline shortcut):**
- Removed the inline `requestBackgroundPermissionsAsync` + AppState wiring from the
  publish effect (the staging-only shortcut flagged in the promotion checklist §5
  Part A #3). The publish effect now owns ONLY the foreground socket path.
- New `backgroundReady`-gated effect in `useFleetPositions` owns the AppState
  foreground↔background handoff.
- `screens/RideMapScreen.tsx`: mounts `<FirstRideExplainer>` (W176, self-gating);
  its `onDismiss` requests foreground→background location, fires W177
  `promptOemExclusionOnFirstJoin` + `watchBatterySaverOnScreenLock`, acquires the
  ride wakelock, and flips `backgroundReady` only on a background grant. Graceful
  denial (§5): background denied → foreground-only still tracks, handoff never wires.

**W195 — ride_participants identity hydration (Race Control shows real names):**
- New `lib/rideJoin.ts` `selfRsvpWithIdentity()`: reads `accounts.name`/`email`/`phone`
  (account_self_select RLS, id = auth.uid()) and inserts them as
  `ride_participants.display_name`/`email`/`phone`. `display_name = name ?? email` so
  the email fallback propagates to both the captain roster and web Race Control
  (read side keeps `?? 'Rider'` only for a fully-empty row). Best-effort. phone
  populated for captain contact-triage; who can READ it stays governed by the
  RP-16/D50 RLS fix (security lane).
- Wired into both self-RSVP sites: RideMapScreen (member self-enrol) + AdHocCreator
  (captain). NOT driven off the staging-only W191 auto-join, so it survives promotion.
- Schema note: `accounts` has NO `display_name` column — `name` is the source of
  truth (verified vs prod schema); the W195 ticket text said `display_name`.

**Validation:** `tsc --noEmit` clean except the pre-existing `deepLinkAuth.ts`
ParsedURL errors (identical on master/W188, non-gating — Metro/EAS don't run tsc).
Footprint: 4 edited + 1 new file, all under `mobile/`. No cross-lane touches.
Known minor UX nit for the field test: on a first-ever ride the OS foreground-perm
dialog can stack over the W176 modal (both permission paths fire) — grants still
resolve correctly; cosmetic ordering only.

---

## 2026-06-14 — D58 QR hidden for PoC (fieldbuild)

`buildRideJoinUrl` points at the PROD web host (`<slug>.vechelon.ca/ride/<id>`), which
404s on the staging field test. Decision 5 (Sr PM): test day uses in-app tap-to-join
(D54 + W191), so the QR is redundant. Hid the QR chip in `screens/RideMapScreen.tsx`
(commented; `qrOpen`/`FullScreenQR` left wired for easy restore) so no tester hits the
dead link. Real fix (QR → `rail3://ride/<id>` deep link + navigator route) deferred to
promotion — tracked as a W197 promotion-gate blocker. tsc clean.

---

## 2026-06-14 — W177 Battery-Saver prompt moved to JOIN (Sr PM feedback)

Sr PM: prompt at the moment the rider commits to a tracked ride (the "Start Workout"
convention), not reactively at screen-lock. `RideMapScreen.handleExplainerDismiss` now
calls `promptIfBatterySaverOn('join')`; removed the `watchBatterySaverOnScreenLock`
subscription (+ its unsub ref) — it fired on every backgrounding (spammy) and warned
late. OEM battery-exclusion + Battery-Saver advisories now both fire at join. tsc clean.

---

## 2026-06-14 — "Sleeping" (dormant) rider state (Sr PM request)

Distinguish an intentional background ("asleep", calm) from unexpected silence ("Dark",
concerning). Graceful-background only — an OEM kill can't signal, so it still derives Dark.

- `state/riderState.ts` + `lib/roleVisibility.ts`: add `dormant` to the tactical-state
  union. `deriveRenderState` treats `dormant` as STICKY — never escalates to Dark on
  staleness (the rider declared it); a later Active ping (reopen) clears it.
- `hooks/useFleetPositions.ts`: AppState handoff effect no longer gated on
  `backgroundReady`. On `=== 'background'`: if backgroundReady → start the FGS task
  (unchanged); else (foreground-only / bg denied) → fire ONE best-effort `dormant` ping
  with the last fix. `myCoordsRef` added for the last-known position.
- `components/RiderMarker.tsx`: `dormant` → calm violet (#8B5CF6), distinct from active
  green, Dark grey, SOS red, and the OS-blue self dot.

Sender tracker never emits `dormant` (movement-derived states only); it's injected on the
background transition. tsc clean; riderState + mapLogic tests pass.
**WEB FOLLOW-UP (separate Vercel deploy, no EAS cost):** admin Race Control's FleetMap
colours markers by a `stale` boolean only, and admin `TacticalState`/`deriveRenderState`
lack `dormant` — so web won't show Sleeping distinctly until ported.

---

## 2026-06-14 — Field-test fix: RiderBottomSheet contact message (D60-style)

gmail (captain) clicking rogers (member) showed "No contact available for your role" —
wrong: canSeePhone(captain, member) is true; the real cause was rogers had no phone on
file. Split the message (matches web Race Control): role allows but no data -> "No
contact on file"; role-denied -> "Contact hidden for this role". (Root data gap also
fixed: rogers' accounts/active-ride contact backfilled.) NOT rebuilt — batched for the
next consolidated field-test build. tsc clean.

---

## 2026-06-14 — Field-test UX: captain ride-list refetch on focus

End Ride persists fine (ride -> saved, actual_end set, other riders kicked via D57), but
the captain's HomeScreen only fetched active rides on mount / pull-to-refresh, so a
just-ended ride lingered as "active" until manual refresh. HomeScreen now uses
useFocusEffect -> loadRides() on every focus, so returning from an ended ride drops it
immediately. Decision: NO email on the mobile contact sheet (dial-only; emergencies are
calls, not emails) — RiderBottomSheet stays phone-only. Batched for the next build; tsc clean.

---

## 2026-06-14 — RS "78" app logo + square logo box

logo_url repointed (runtime, staging tenants row) to the RS "78" mark hosted in staging
Supabase storage (public bucket 'branding'/rs78.png, 475x475). SignInScreen styles.logo
220x56 -> 112x112 square so the square mark renders properly (resizeMode contain). PoC is
pinned to RS's square mark; adaptive sizing for wordmark tenants is a Rail 3a concern.
Batched for the next build; logo_url swap is live at runtime now (renders small on the
current wordmark-box build until this lands). tsc clean.

---

## 2026-06-14 — CORRECTION: RS78 is the APP LAUNCHER ICON, not the in-app logo

Earlier I mistakenly swapped the in-app sign-in logo to the 78 + squared its box. Sr PM
clarified: keep the WORDMARK in-app (liked); use the 78 to replace the generic Android
LAUNCHER icon. Reverted: tenants.logo_url -> wordmark (racer-sportif-logo.png, runtime,
live now); SignInScreen styles.logo -> 220x56. Set the app icon (build-time): app.json
icon + android.adaptiveIcon.foregroundImage = ./assets/rs78.png, backgroundColor #1A1A1A
(matches the dark disc; reads clean under any OEM icon mask). Asset: mobile/assets/rs78.png
(475x475 — works; 1024x1024 would be crisper, optional). Icon is baked into the APK ->
appears after the next build. (Unused RS78 left in staging storage 'branding' bucket; harmless.)
tsc clean.

---

## 2026-06-14 — RC1: Fit-all-riders (W201) + gps_ping instrumentation (W202)

**Fit-all (W201)** — Three Amigos passed + Sr PM ratified (Bedrock-neutral, not a Pillar
amendment). RideMapScreen: `fitAll` animates `mapRef.fitToCoordinates(coords,{edgePadding})`
(rides the D53 ref fix). Coords built from the role-gated `visible` set (NEVER raw `fleet` —
QA: a Rider's frame must only include Captain+SAG or the camera BOUNDS leak peer positions)
+ self (myCoords). 0 coords → button disabled; 1 coord → animateToRegion at START_ZOOM_DELTA
(avoids over-zoom). New 64dp button stacked above the Centre button (glyph ⛶). Role result:
Rider → leader+support+self; Captain/SAG → all riders+self.

**gps_ping (W202)** — PoC/staging-only sender-side send log (rides logMeasurement, already
staging-only). `useFleetPositions.publishSample` logs gps_ping{src:'fg'} per foreground send;
`backgroundLocation.ts` logs gps_ping{src:'bg'} per background send. Both the send and the
sink-write need a valid token, so a gap in gmail-authored gps_ping across the 5-min refreshes
pinpoints a token-refresh failure — makes the next walk's W194 token-survival check conclusive
(immune to flaky receivers; positions are broadcast-only with no DB row otherwise).

tsc clean (pre-existing deepLinkAuth only).

---

## 2026-06-14 — RC1: D56 follow-me (keep the dot in view)

RideMapScreen: replaced the D53 one-time auto-centre with a follow effect. `following`
(default on) re-centres on each new fix — street zoom (~25m) on the FIRST fix, preserving
the operator's current zoom after (read via regionRef so the effect doesn't re-run on every
camera move). A manual pan (MapView onPanDrag) disengages following; the Centre button
re-engages it (setFollowing(true)); fit-all (W201) disengages it so it can't yank back to
the dot after framing the fleet. tsc clean.

## RC2 — background-transmission fix + handoff instrumentation (2026-06-14)

Field walk on RC1 (build b244c3c5) proved, via the W202 gps_ping sink, that background
transmission never ran: 0 `bg` pings AND 0 `dormant` pings; the foreground stream froze
for up to ~5 min whenever the screen was locked (seq advancing only ~3 across a 298s gap =
JS engine suspended, not network loss). Controlled A/B: gmail (lock-screened) failed; rogers
(screen-on couch control) streamed fine — it was never backgrounded. Config was NOT the cause
(app.config.ts correctly layers expo-location with isAndroidBackgroundLocationEnabled +
isAndroidForegroundServiceEnabled). Failure is in the runtime handoff. Working hypothesis B:
Android 11+ never grants "Allow all the time" inline → backgroundReady stayed false → dormant
branch → which sent over the WEBSOCKET and lost the race against JS-freeze on lock.

- backgroundLocation.ts: extracted shared `restBroadcast()`; bg task now logs gps_ping with
  `{src:'bg', sent}` (sent:false = task ran but no token/POST failed — distinct from absence =
  task never ran). New `sendDormantPing()` sends the "pocketed" ping over REST (escapes before
  freeze). `startRail3BackgroundLocation` wrapped in try/catch + logs `app_state_change
  {event:'bg_start', ok/error}` so an Android 14+ FGS-type rejection is visible, not silent.
- useFleetPositions.ts: handoff logs `app_state_change {event:'handoff', branch, backgroundReady,
  hadCoords}` on every background transition; dormant branch now calls sendDormantPing (REST),
  not channel.send (websocket).
- RideMapScreen.tsx: handleExplainerDismiss logs `ux_explainer_shown {fg,bg}`; when bg!='granted'
  it now Alerts + offers Open Settings (Linking.openSettings) — the only place Android 11+ grants
  "Allow all the time". New AppState 'active' effect re-checks getBackgroundPermissionsAsync and
  flips backgroundReady when the rider returns from Settings having granted it.

Pure JS/TS (no native/config change) but needs a new APK (no EAS Update/OTA configured).
tsc clean except pre-existing deepLinkAuth.ts ParsedURL errors.

## RC2.1 — backgroundReady from OS ground truth on mount (2026-06-14)

Neil confirmed "Allow all the time" was set BEFORE the failed walk → during the walk the OS
grant existed, so backgroundReady SHOULD have been true and the FGS SHOULD have started — it
didn't (no notification). Shifts weight toward the FGS silently failing to start (H2), but a
live H1 variant remains: backgroundReady could be false despite the grant if
handleExplainerDismiss raced myRiderId (early-returns) or onDismiss didn't fire. RC2 v1
(build 383ad37f) only re-checked on AppState 'active' TRANSITIONS — listeners don't fire on
mount — so the first lock was still driven by the fragile explainer path.

- RideMapScreen: the bg-permission effect now runs an initial check() on mount AND on each
  'active', deriving backgroundReady from getBackgroundPermissionsAsync (OS truth), decoupled
  from the explainer. Makes the FGS branch deterministic whenever the grant exists → next walk
  is a CLEAN test of whether startLocationUpdatesAsync actually starts the FGS on Android 16
  (the bg_start instrumentation answers it).

tsc clean except pre-existing deepLinkAuth.ts ParsedURL errors.

## RC3 — FGS started in foreground, runs whole ride (Option A) (2026-06-14)

RC2.1 (build f8978857) instrumentation gave the definitive root cause: bg_start ok:false,
"ExpoLocation.startLocationUpdatesAsync rejected → Couldn't start the foreground service.
Foreground service cannot be started when the application is in [background]." Android 12+
forbids STARTING an FGS from the background, and the old code only tried to start it AT the
screen-lock (background) moment — so it could never succeed. backgroundReady was true, branch
was fgs, perms granted — all correct; the timing was illegal.

Sr PM ratified Option A (background tracking is the only option that meets the requirement):
- useFleetPositions: NEW effect starts the FGS while FOREGROUND (backgroundReady && SUBSCRIBED),
  runs the whole ride, stops on leave/channel-drop (idempotent, re-mount safe). Removed the
  start-on-background / stop-on-active toggling. The remaining AppState effect is now the
  dormant-only fallback for foreground-only riders (REST Sleeping ping). publishSample (socket
  path) guarded to AppState==='active' only.
- backgroundLocation: FGS task now returns early when AppState.currentState==='active' — it
  broadcasts ONLY while backgrounded, so it never doubles with the foreground socket path
  (both are alive the whole ride now). Persistent notification shows for the whole ride
  (mandatory on modern Android for background location; industry standard — Strava/RWGPS).

Real-world validation (Neil): Ride with GPS keeps recording the route while the screen is
locked (FGS running) but the live map "flies"/catches up on unlock (UI suspended) — exactly
the FGS behavior, and exactly our accepted design (sender stays live to the fleet; the locked
rider's OWN map view may be stale until reopen).

tsc clean except pre-existing deepLinkAuth.ts ParsedURL errors.

## RC4 — engine swap to Transistorsoft Background Geolocation (FREE debug trial) (2026-06-14)

RC3 proved the FGS could be started legally (bg_start ok:true) but Android Doze still BATCHED
expo-location's updates (saffron + 30ab walks: wake-time bursts, ~1 fix/min, not a live 5s
stream). Research confirmed this is a documented, unfixed expo-location limitation; Garmin /
Life360 / Strava-Beacon class apps use Transistorsoft's native SDK. Neil's RWGPS-vs-Garmin
observation reframed it: recording tolerates batching, live broadcast does not — and Garmin
(live) streams regardless of battery setting because its native engine resists Doze.

- Added react-native-background-geolocation@4.19.4 + react-native-background-fetch@4.2.8
  (the Expo SDK-52-compatible 4.x line; the latest 5.x targets SDK 53+ / config-plugins >=10).
- mobile/src/lib/bgGeo.ts: thin wrapper — onLocation (registered once, swappable handler ref) →
  caller broadcasts; ready() with HIGH accuracy, 5s interval, disableElasticity + disableStopDetection
  (steady cadence, no false stationary gaps), foregroundService, debug:true (audible chirp per fix
  for the trial). changePace(true) on start to force continuous streaming.
- useFleetPositions: when backgroundReady, the Transistorsoft engine replaces BOTH the expo
  foreground watch (early-returns) and the RC3 FGS handoff — onLocation → SenderStateTracker →
  OUR restBroadcast + gps_ping sink (src:'tsbg'). Transport + §4.1 + instrumentation unchanged.
- app.config.ts: bg-geo + bg-fetch config plugins (no license key — debug runs unlicensed).
  Inline withBundleInDebug plugin (gated to EAS_BUILD_PROFILE=trial) injects bundleInDebug=true
  so the DEBUG-variant APK embeds JS and runs standalone (no Metro tether) for a real walk.
- eas.json: new "trial" profile (buildType apk, gradleCommand :app:assembleDebug, dev-client off).

Verified: prebuild injects bundleInDebug=true; bg-geo manifest entries present; tsc clean
(only pre-existing deepLinkAuth.ts). The $399 Starter license is needed ONLY for a release build.

## RC4 — dual-engine A/B toggle + the real fix (2026-06-15)

Root cause of the field failures FOUND: the background-location effect in useFleetPositions was
gated on the realtime channel status==='SUBSCRIBED' (status in guard+deps). On any backgrounding
(lock OR app-switch) the websocket drops -> status leaves SUBSCRIBED ('channel denied') -> effect
cleanup ran stopBgGeo()/stopRail3BackgroundLocation() -> tore down the foreground service ->
notification vanished + all location stopped ~1-2 min after background; foreground re-subscribed ->
restarted it. NOT battery (Unrestricted was on), NOT motion, NOT token, NOT notification-permission
(all eliminated on-device). Confirmed both directions by Neil. Our own code was killing the FGS.

- FIX: removed `status` from the bg-engine effect's guard AND deps. The FGS now runs the whole ride
  on (backgroundReady && rideId && myRiderId), independent of websocket state — broadcasts go over
  REST and never needed the channel. (Same bug existed in the expo path; both now decoupled.)
- DUAL-ENGINE TRIAL toggle (debug only): bgEngine.ts (AsyncStorage pref + useBgEngine hook);
  HomeScreen debug toggle expo<->Transistorsoft; RideMapScreen reads + passes bgEngine to
  useFleetPositions. 'expo' = fg watch (src:'fg') + FGS task (src:'bg'); 'tsbg' = Transistorsoft
  unified (src:'tsbg'). Only the selected engine broadcasts (fg-watch yields only when tsbg+ready).
  Lets us A/B both engines on the same device/walk to answer "is the $399 Transistorsoft engine
  even required, or does free expo-location + the fix now sustain background?" Default 'expo'.

tsc clean (pre-existing deepLinkAuth.ts only). Validation construct — production ships ONE engine.

## 2026-06-27 — W231 audible tracking-ping toggle (closed-test field-QA)

- trackingPing.ts — off-by-default per-device AsyncStorage flag, cached in memory (the onLocation
  hot path never hits storage); `playTrackingPing(BG)` fires TS-native `playSound('LOCATION_RECORDED')`
  per recorded fix, fire-and-forget (.catch + try). Wired in bgGeo.ts onLocation; toggle Switch on
  HomeScreen (themed). LLD: TS `playSound`, NOT re-adding expo-av (W203 removed it) — TS-native audio
  rings under the FGS screen-locked, which expo-av can't reliably do backgrounded. Purpose: the same
  chirp as `debug:true` WITHOUT its diagnostic notification, so it survives the W208 debug strip.
  `PING_SOUND_ID` is the one first-build validation point. NOTE: validate on a build with
  `debug:false` — `debug:true` chirps every fix regardless of the toggle, masking the on/off
  behaviour. tsc clean (deepLinkAuth.ts only).

## 2026-06-27 — W232 field diagnostics: send-log button + debug:false + accuracy harness

- bgGeo.ts: `debug: true` → **`debug: false`** (the W231 toggle now owns the audible signal,
  without TS's developer notification). `logLevel: VERBOSE` KEPT on purpose — it's the fetchable
  on-device diagnostic log (coords + per-fix hAcc). W208 takes logLevel OFF for production.
- diagnostics.ts (new): `sendDiagnosticLog()` → `BackgroundGeolocation.logger.emailLog(<recipient>)`.
  MANUAL, consented pull. **Never `uploadLog`** (that would POST coord-bearing logs to a server,
  breaching the no-coords-on-the-server posture). Lazy require; never throws (returns a result).
- HomeScreen.tsx: themed "Send diagnostic log" button beside the W231 toggle; Alert on ok/fail.
- tools/rail3_ts_log_accuracy.py (new): zero-build GPS-accuracy harness. Parses the TS log
  (lat/lng/hAcc/ts) → hAcc distribution; with `--gpx` aligns vs a synchronous RWGPS track
  (`--tz-offset` reconstructs TS device-local → UTC) → positional/cross-track error. Smoke-tested
  3/3 fixes + GPX alignment; graceful on empty input. hAcc is SELF-REPORTED (real error needs the
  GPX diff); RWGPS is agreement, not survey truth. tsc clean (deepLinkAuth.ts only).

## W244 (Lane A) — Ride-start ≤2s: render-first, OTA-safe (2026-06-28)
- RideMapScreen.tsx: removed the full-screen "Loading ride…" gate (render-first); only a HARD
  error short-circuits the live map now. Ride name/role/QR/captain-controls null-guard on `ride`
  and hydrate async. Added a one-time start-frame effect (camera → ride.start until first fix) and
  a muted start-PIN fallback (`!myCoords && ride.start`) so a cold/no-permission rider still gets a
  position marker per AC. Widened START_ZOOM_DELTA 0.0006→0.0018 (~25m→~70m) — recenter read too
  tight (Neil). Dropped unused `loading` from the useRideDetails destructure.
- useRideDetails.ts: render-first restructure — publish the ride the instant the rides row resolves
  with myRole defaulted to 'member' + clear loading NOW; the participant-role read is OFF the
  critical path and patches myRole UP when it lands. Fail-closed (member → most-restrictive §4.1
  visibility, hides captain chrome). Added `start` (rides.start_coords) to RideDetails + select.
- useFleetPositions.ts: seed myCoords from getLastKnownPositionAsync on open (read-only, starts no
  tracking; `cur ?? …` so a live fix always wins) → instant centering + enabled Centre/Fit.
- measure.ts: added 'breadcrumb_upsert' to MeasureKind (D69 fired it; the kind was missing — tsc
  flagged it, Metro ran fine).
- Reviewer (stride:task-reviewer): approved w/ changes — all safety-critical checks pass (fail-closed
  myRole, stable hook order, D69 breadcrumb + FGS lock-survival untouched, read-only seed). 1
  important (start-pin fallback) + 3 minor all addressed. tsc clean on all touched files.
- JS-only / OTA-safe (lands via EAS Update once W243 OTA is un-parked). Lane B = W245 (GPS pre-warm
  + parallelize reads), gated on on-device lock-survival re-test.

## D88 (middle ground, layer 1) — heartbeat engine self-check / re-engage (2026-07-18)
- ROOT CAUSE (field, staging ride 3efe17fc): the SDK's native motion-detection can silently fail to
  wake tracking. Galaxy S20 FE (SM-G781W) walked ~12 min backgrounded → ZERO fixes, while the SAME
  person's S23 (SM-S911W) streamed ~20 on the identical walk; every permission + battery setting
  correct/identical on both. Native TS log: TerminateEvent + zero onLocation/motionchange/activitychange.
- bgGeo.ts: added the heartbeat self-check — `heartbeatInterval: 60` (Android floor; NO preventSuspend
  — Android fires onHeartbeat during stationary off the FGS without it, and preventSuspend would keep
  the device fully awake = heavy battery). New `BG.onHeartbeat`: while STATIONARY (engineMoving false),
  actively `getCurrentPosition({samples:1,timeout:30,persist:false})`, compare to last fix; if drift
  ≥ HEARTBEAT_MOVE_THRESHOLD_M (40m, ~=distanceFilter so standstill jitter can't false-trigger) →
  `changePace(true)` to flip isMoving on + route the triggering fix through the normal handler so the
  rider reappears live immediately. Track lastFixPos + engineMoving from onLocation/onMotionChange.
  New optional 3rd startBgGeo arg (onHeartbeatCheck) + HeartbeatCheckInfo type; cleared in stopBgGeo.
  Scenario built exactly: given isMoving off → heartbeat detects GPS movement → flip isMoving on.
- useFleetPositions.ts: pass the 3rd callback → logMeasurement app_state_change {event:'heartbeat_check',
  engineMoving, sampled, movedM, reengaged} so we can confirm ON-DEVICE that the heartbeat fires while
  backgrounded (open question on aggressive OEMs) and whether it re-engaged. reengaged:true = fix working.
- BOUNDARY (documented in code): only runs if the heartbeat fires (FGS alive). If the OS kills the FGS
  outright (the S20 FE's actual failure), no in-process check fires → captain-side silence detection
  (D88 layer 2, not built here) is the backstop.
- tsc clean on bgGeo.ts / useFleetPositions.ts / geo.ts (only pre-existing deepLinkAuth.ts errors remain).
- NOT YET BUILT/VALIDATED: needs an EAS build + on-device backgrounded-walk re-test on the S20 FE
  (watch sink for heartbeat_check rows + reengaged:true). Branch: d88-heartbeat-selfcheck (off d86).

## D87 — departed rider clears from the fleet (no more phantom marker) (2026-07-18)
- ROOT CAUSE: the fleet is additive — it renders (pings ∪ lastKnown) ∩ roster and staleness only
  GREYS a rider, never removes them. Sign-out/leave emitted no departure signal and didn't clear
  last-known, so a logged-out rider lingered as a greying phantom (field-confirmed twice on ride
  3efe17fc: rogers logged out, marker stayed; a new login added a 2nd marker beside it).
- Fix — a DELIBERATE departure signal, distinct from passive greying:
  - backgroundLocation.ts: broadcastDeparture(rideId, riderId) — (1) live `depart` broadcast
    (DEPARTED_EVENT) so subscribed receivers drop the marker now; (2) clears MY persisted
    last-known (ride_participants last_lat/long/ping = null, scoped account_id=auth.uid()) so a
    later resume-fetch doesn't re-materialise it. restBroadcast gained an optional `event` arg
    (default POSITION_EVENT); D77 identity check still applies (only depart AS yourself).
  - useFleetPositions.ts: receiver handler on DEPARTED_EVENT removes the rider from BOTH pings and
    lastKnown; export DEPARTED_EVENT; register the active ride (activeRide.ts) when tracking starts.
  - activeRide.ts (new): module-level holder of the last-tracked {rideId, riderId}, so sign-out
    (from Home, after the map unmounts) can still depart it. Not cleared on unmount; overwritten
    on next ride; cleared after a sign-out departure.
  - AuthContext.tsx: signOut() broadcasts the departure BEFORE supabase.auth.signOut() (needs the
    live JWT), best-effort, never blocks sign-out.
  - RideMapScreen.tsx: beforeRemove nav listener departs on leaving the ride map (back/gesture/D57
    auto-leave). A D77 account-swap REMOUNT tears down via React (not a nav pop) so it does NOT
    false-fire — the swap is covered by the sign-out/holder path.
- COLLISION-SAFE: if the same account is still live on a 2nd device, its live pings re-add the
  rider and repopulate last-known — so only a TRULY gone rider is removed. Passive signal-loss is
  untouched (no `depart` fires) → those still grey (W174/W261 safety fallback preserved).
- SAFETY BIAS: a false departure (live rider vanishes) is dangerous; a missed one just leaves the
  pre-existing greying phantom — so triggers are DELIBERATE actions only (sign-out, leave-map),
  never transient unmounts. Instrumented: app_state_change {event:'departed_sent'|'departed_recv'}.
- tsc clean on all touched files (only pre-existing deepLinkAuth.ts errors). JS-only → OTA-safe.
  CODED, not yet on-device-validated.

## D90 — force engine engagement at ride join (changePace(true) after start) (2026-07-19)
- ROOT CAUSE (TS Philosophy of Operation, confirmed by on-device native log): start() leaves the
  engine STATIONARY with location-services OFF; it only enters the moving/tracking state when the
  Motion-Activity API detects movement OR the device exits a ~200m stationary geofence. If the phone
  is locked during that warm-up (field: ride f51f7add, S23, locked ~4s after start → OS suspended the
  app before Activity-Recognition fired → engine never left stationary → ZERO fixes for the whole
  21-min ride, masked by the OS blue dot; ride 2 mins later worked because kept foreground briefly).
  TS explicitly recommends changePace(true) for 'start an activity' apps ('like a Jogging App') —
  joining a ride IS that moment. W261 removed changePace(true) ('let motion detection decide', for
  battery) — which diverges from TS guidance for this app class and is the direct cause.
- bgGeo.ts: after BG.start(), call BG.changePace(true) (wrapped, never throws). ONE-SHOT kick, NOT
  the W261 forced-streaming scaffold — no disableStopDetection, so stopTimeout still returns the
  engine to stationary (services off) when genuinely parked → deterministic engagement at the start
  that matters + battery preserved when stopped. Replaces the old 'W261: no changePace' comment.
- Prongs 2 (resume re-assert — ride 1's mid-ride unlock did NOT revive the engine; resume restores
  the channel/receive but not the tracking engine/send) and 3 (self-health signal, since the OS dot
  masks a dead engine) tracked in D90 as follow-ups (tie to D89/W277). This commit = prong 1 only.
- tsc clean (only pre-existing deepLinkAuth.ts). Ref: Transistorsoft Philosophy of Operation (wiki).

## D89 + D90 (prong 2) — unified resume-driven engine re-assert (2026-07-19)
- Done PROPERLY as ONE mechanism (first brick of W277), not two detectors. useFleetPositions.onResume
  now calls nudgeBgGeo() (changePace(true)) on EVERY resume. Idempotent — no-op on a healthy/moving
  engine and no-op if the engine was never configured — so an unconditional resume-nudge safely
  covers ALL causes without detecting WHY:
    • D90 warm-up strand / OS-suspend — a ride that started dark (engine stuck stationary; ride
      f51f7add: 21 min, zero fixes; mid-ride unlock didn't revive it because resume restored the
      channel but never re-asserted the engine). Now the unlock re-engages it.
    • D89 / D86 Saver-off — Battery Saver toggled off while backgrounded is caught on the next
      unlock. REPLACES D86's watchBatterySaverCleared (foreground-only listener that missed the
      backgrounded toggle; field-confirmed never fired — ride 82a08280, zero bg_nudge).
    • OEM background-suspend — foreground return re-engages a suspended engine.
- REMOVED watchBatterySaverCleared from batteryGuards.ts + its wiring/import in useFleetPositions
  (dead code; superseded). Kept nudgeBgGeo (now the shared re-assert action).
- Instrumented: logMeasurement bg_nudge {reason:'resume', source} on each resume re-assert.
- stopTimeout still returns a genuinely-parked engine to stationary → battery preserved.
- Combines with D90 prong 1 (changePace(true) at start): engage deterministically at join, AND
  re-assert on every resume. Prong 3 (self-health signal) remains a follow-up. tsc clean.

## W279 (= wTBD2) — Saver-at-start engine-start→first-fix instrumentation (2026-09-13)
- wTBDn SUBSTITUTION: wTBD2 (Rail 3 Ledger v1.1.3 §6, §14 item 9) = W279, goal G34. Recorded here
  and on the ticket so the Stride ticket traces back to the Brain proposal.
- NOTE on this log's drift: D91 (2026-07-20/21, the thresholds-dep engine teardown fix, field-validated)
  has no entry here even though bgGeo.ts/useFleetPositions.ts already carry it (deps =
  [backgroundReady, rideId, myRiderId]). Treat the code, not the last entries, as current.
- LLD: pure tracker in src/lib/engineFirstFix.ts (createFirstFixTracker: begin / markStarted / onFix /
  onStop, one report per engine run; withTimeout race helper). bgGeo.ts stays ride-agnostic and surfaces
  the report through a 4th optional startBgGeo callback (same shape as HeartbeatCheckInfo); the caller
  (useFleetPositions) owns the sink call. Rejected alternative: importing measure.ts into bgGeo.ts — that
  would make the location source depend on supabase and the ride id it deliberately does not know.
- Sampling: cold_start = !configured before ready() (first ready() in the process); saver_on read via
  expo-battery isLowPowerModeEnabledAsync bounded at 1500 ms (null on timeout / non-Android), sampled
  ONCE at start(); the run opens BEFORE BG.start() so a fix landing while start() resolves is never
  missed, and markStarted refines the start ts once start() resolves (unless a fix already arrived).
  A heartbeat re-engage sample counts as a fix. stopBgGeo reports a no_fix run with its duration.
- Sink: new MeasureKind 'engine_first_fix' — value = delta_ms; payload { outcome, saver_on, cold_start,
  engine_start_client_ts }. Rides the existing query_timeout carrier: NO migration, no RLS change,
  no coordinates. Measurement only — no tuning, no threshold selection, no Pillar edits (D4).
- Brief skeleton: docs/rail3/decision_briefs/wTBD2_saver_at_start_decision_brief.md (protocol,
  extraction SQL, two-value proposal table, Senior PM confirmation lines). Values PENDING field runs.
- Review (stride:task-reviewer, approved, 4 minor, all taken): Saver read now STARTS before ready() and is
  awaited only just before start(), so it overlaps existing work instead of fronting start(); withTimeout
  takes a thunk and swallows a sync throw (lifecycle.ts guard carried over); onLocation ignores a fix whose
  SDK timestamp predates the run (warm-restart carry-over from an un-awaited stop() would otherwise seed the
  warm population with near-zero deltas); test count corrected.
- Tests: tests/engineFirstFix.test.mjs (7 cases). npm test: 63 tests, 61 pass; the 2 failing files need
  the local Supabase stack (env vars), identical on the base branch. tsc clean (only pre-existing deepLinkAuth).

## W280 — Screen-lock Battery Saver advisory restored (B3), §5.1 collision gate, D3 dead-code removal (2026-09-30)
- Pre-flight vs code (rail3-integration 440f914): `watchBatterySaverOnScreenLock` had ZERO callers, so R3-06
  was silently unmet while R3-05 (join prompt) still fired — confirmed. `lastStatus` in useRideChannel.ts was
  assigned and read once (`setStatus(lastStatus)`), dead only as retained state — removed, D73 unconditional
  rebuild untouched, its comment reworded. NO `autoSync` / `url` / `batchSync` residue existed anywhere in
  mobile/src (ticket asked to confirm; nothing to delete) — B1 exclusion comment added at the `BG.ready()` call so
  nobody wires it later. RideMapScreen's "wakelock effect" is an unmount cleanup only (acquire lives in
  handleExplainerDismiss); the new subscription mirrors its cleanup discipline.
- LLD: pure policy module `src/lib/advisoryPolicy.ts` — `decideSaverAdvisory` / `shouldShowSaverAdvisory` is the
  §5.1 collision rule (self-health precedence; Saver advisory suppresses while it fires; stands alone when
  tracking is healthy; Saver off → never), `lockTransition` is the one-advisory-per-lock-cycle rule (only the
  transition OUT of 'active' is a lock, so Android's inactive → background flap can't double-fire). Erasable TS,
  no react-native imports, `tests/advisoryPolicy.test.mjs` (16 cases) per the beaconLogic pattern. Decisions are a
  closed show/suppress/none set with no join-gate input — the policy cannot block (R3-49).
- LLD: the LOCK event ARMS the check, the next UNLOCK reads Saver once and surfaces. R3-06's "on screen lock
  event" is the active → background/inactive transition; the advisory is surfaced on the next return to
  'active', where Battery Saver is read and the collision gate consults the self-health signal. Rationale: RN's
  Android DialogModule defers an Alert raised while the activity is paused and shows it on resume, so unlock is
  when the rider sees it regardless — evaluating the gate there uses the self-health state of the unlock the
  rider actually experiences, which is how §5.1 states the rule. Reading at unlock (review round 1 took the
  reviewer's suggestion over a lock-time read) means a Saver that switched ON while locked — Android's automatic
  low-battery onset — is surfaced at that same unlock, a rider who toggled it OFF from the lock screen (R3-47) is
  never nagged, and there is no lock-time promise that can resolve after the unlock handler ran.
- LLD (review round 1): the watcher is a dependency-injected, react-native-free state machine,
  `createScreenLockSaverWatcher` in advisoryPolicy.ts; `watchBatterySaverOnScreenLock` only binds AppState /
  expo-battery / Alert into it. That is what makes the ticket's integration test real: node tests drive fake
  AppState events and assert one subscription per call, `remove()` once on dispose, no show after dispose, one
  show per lock cycle across the inactive → background flap, a pending read discarded when a newer lock cycle
  starts, and Saver-on-while-locked surfaced at unlock.
- Self-health input: `isSelfHealthPromptActive` getter option on `watchBatterySaverOnScreenLock`, stubbed
  `() => false` at the RideMapScreen call site until the R3-40 overlay (W285) connects the real signal — the gate
  exists now, that ticket only plugs in a getter. The join-time prompt (R3-05, `promptIfBatterySaverOn('join')`)
  is unchanged and deliberately NOT gated (no self-health prompt exists at join); the Alert is factored into a
  shared `showBatterySaverAdvisory` so both paths show one copy.
- Wiring: RideMapScreen effect keyed on `backgroundReady` (tracking engaged); the effect cleanup IS the
  unsubscribe, so exactly one AppState listener per ride and none stacked across re-renders.
- D89 (Stride 5379, absorbed here; the Stride record was closed by the Senior PM as superseded by this ticket,
  its verification evidence lands with the field run recorded below): no OS Saver ON→OFF edge listener
  reintroduced (D86 removal comment kept in batteryGuards.ts); R3-47 remains served by
  `useFleetPositions.onResume` (bg_nudge, D89+D90 prong 2) and the D88 heartbeat. On-device evidence for
  R3-06 / R3-47 / R3-49 / D89 is collected on the next field build cut off rail3-integration (batched with the
  W279 Saver matrix) — per "fixed = built AND validated" this ticket is NOT done until that run is recorded
  here. FIELD RUN: _pending_.
- Tests: `npm test` 79 tests, 77 pass; the 2 failing files (beaconAudit, rlsIsolation) need the local Supabase
  stack and fail identically on the base branch. `tsc --noEmit`: only the 2 pre-existing deepLinkAuth errors.

## W281 — Sign-out ordering verified and pinned: departure → holder clear → signOut → cache clear (2026-09-30)
- Pre-flight vs code (rail3-integration 15692d3): the built order was departure → clearActiveRide → signOut,
  lazy-required, no scope arg (D33 ok), and a THROWN departure never blocked sign-out — but two ticket
  statements did not match. (A) The departure was fully AWAITED with no bound anywhere in backgroundLocation.ts,
  so a hung REST call blocked sign-out indefinitely: "fire-and-forget" was not true. (D) The onAuthStateChange
  user-id-delta path fired no departure for the old binding and did NOT clear the active-ride holder, so on a
  swap that bypassed signOut() account B inherited A's ride/rider binding (R3-57 gap; B's later sign-out then
  emitted a harmless identity_mismatch). Also: the `departed_sent` sink row was logged unconditionally, even when
  restBroadcast refused or failed — useless as SC-1 evidence.
- LLD: `src/lib/signOutSequence.ts` (pure, DI, node-tested) owns the order. `runSignOutSequence`: departure
  ISSUED under the still-valid JWT → bounded wait (Promise.race, 3 s; the call keeps running, only the WAIT is
  bounded) → clearActiveRide → supabase.auth.signOut(). "Fire-and-forget" is implemented as "never wait for
  acknowledgement", NOT as a bare `void` after signOut — that would race the token revoke and lose (D1). A
  rejected or hung departure never blocks sign-out; a rejected signOut still propagates.
  `runIdentityTransition`: resetMeasureIdentity on every auth event; on a user-id DELTA only, clearActiveRide
  then `clearRosterCache()` — the R3-58 last-clause hook point (`src/lib/rosterCache.ts`, no-op until W289),
  which sits AFTER the departure by construction (the SIGNED_OUT event is emitted by the revoke that follows
  the departure window). Never on TOKEN_REFRESHED (same id ⇒ userChanged=false ⇒ nothing clears).
- "Never fires after the identity is gone": broadcastDeparture now re-checks `uid === riderId` from the LIVE
  session before the last-known null-out (restBroadcast already refuses the broadcast on mismatch via
  isCurrentIdentity). A departure that outlives the bounded window therefore finds no session (no uid, no write)
  or the next account's session (uid ≠ riderId, no write) — it cannot null B's row.
- Evidence: `departed_sent` payload now carries `sent` (restBroadcast's verdict: false = no token / identity
  refused / fetch threw) and `cleared` (row null-out succeeded under own uid), so the sink row says what
  happened. SC-1 field evidence = `departed_sent{sent:true,cleared:true}` before the SIGNED_OUT lifecycle row.
- Residue (recorded, not fixed here): restBroadcast never checks `res.ok`, so a non-2xx (e.g. 401 on an expired
  JWT) still reads as `sent:true` — hot-path change, out of this ticket's scope; a rider who declined
  background permission never sets the holder (engine never starts) so no departure fires at sign-out — the
  no-FGS path's roster state is W288/W292 territory. On a swap that bypasses signOut() A's roster row stays
  un-departed until the server-side staleness detector (deferred to a later sprint).
- Tests: tests/signOutSequence.test.mjs (9 cases: order, no-ride, rejected departure, hung departure bounded by
  the 3 s window, issued-before-signOut, timer cleared, signOut rejection propagates, transition on delta,
  refresh clears nothing). `npm test` 88 tests, 86 pass (same 2 Supabase-stack files as base). tsc: only the 2
  pre-existing deepLinkAuth errors.
- Field validation (R3-58 / R3-57 / R3-56; verification steps 0–2) pending on the next field build, batched
  with W279/W280. Ticket stays open until recorded here. FIELD RUN: _pending_ — record the ride id, the sender's
  `departed_sent{sent,cleared}` row (+ timestamp), the SIGNED_OUT lifecycle row that follows it, and the second
  device's `departed_recv` row (corroborates the broadcast half: `sent:true` only means the POST went out).

## W282 — Beacon current state on ride_participants.beacon_active + raise-time last-known (slate 7, A4) (2026-09-30)
- Pre-flight vs code (rail3-integration 35e54bf): `beacon_active` existed (initial schema, default false) and NOTHING
  read or wrote it; the seed read `beacon_alerts WHERE beacon_cancelled_at IS NULL` (history) and merged
  `{...seed, ...prev}`, which kept a beacon cancelled-while-blind alive until the next seed; `persistLastKnown` was
  module-private in useFleetPositions (60 s throttle + stop only), so a beacon could be raised on a null/stale
  last-known; FleetParticipant had no `source`; RiderMarker had no stale styling. Staging drift noted (not this
  ticket): `schema_migrations` lists only 20260610000000 of the Rail 3 set although the objects from
  0610010000/0714/0718 all exist (applied out of band); `participant_update_policy` on staging carries an extra
  `OR is_tenant_admin(…)` clause the repo lacks.
- MIGRATION: NONE. `participant_update_policy` USING = `account_id = auth.uid() OR is_captain_or_support(ride_id)`
  (20260410000001:91-96, no WITH CHECK) already permits the own-row raise and a Captain/SAG clear on another
  rider's row; no new policy ⇒ no recursion surface. `participant_tactical_select` shapes the seed server-side to
  own + Captain/SAG rows — exactly canSeeBeacon's §4.1 shape.
- LLD: `src/lib/lastKnown.ts` = the ONE write path for MY row (`persistMyParticipantPatch` / `persistLastKnown`,
  `.eq ride_id` AND `.eq account_id = live uid`, optional retries, sink row `last_position_write{ok,trigger,fields}`
  — no coordinates). Trigger `'beacon'` added; useFleetPositions imports it (throttle/stop call sites unchanged).
- LLD: raise = `buildRaisePatch(coords, at)` → `{beacon_active:true, last_lat, last_long, last_ping}` in ONE update
  (flag only when there is no fix yet — D79, last_* untouched), issued BEFORE `channel.send`, never awaited by it,
  one retry, failure = sink row + console.error only (never composed into the alert's error message).
- LLD: cancel = audit UPDATE on beacon_alerts FIRST (keyed by `ride_id` + `rider_id` + `cancelled_at IS NULL`,
  not by id — a flag-adopted beacon has no audit id, and one account on two devices leaves two open rows), THEN
  `{beacon_active:false}` on the rider's row (double-scoped, flag only) concurrently with the fan-out; on
  `updErr` nothing else runs (flag change never precedes a successful audit write, SD-011 intact); the 0-rows
  branch still clears the flag (raise-time flag write is independent of the audit insert). `settledAtRef` records
  the cancel time so a seed that started earlier cannot re-add it.
- LLD: seed = `ride_participants(account_id, beacon_active, last_lat, last_long, last_ping) WHERE beacon_active`
  on mount, every resume (D75) and channel activation (SUBSCRIBED), 3 s debounce, `fetch_result{target:'beacon'}`
  row. `mergeSeededBeacons` (pure) makes the seed AUTHORITATIVE for absence (no history replay; a beacon settled
  while blind is dropped and never re-raised) with two race exceptions: a live record newer than the read start
  minus 10 s grace is kept; a seed row for a rider cancelled locally after the read started is not re-added. Live
  beaconId wins; the seed supplies the R3-55 anchor (raise-time last-known). `ActiveBeacon` moved to
  beaconLogic.ts (`beaconId: string|null`, `anchor`), re-exported from useBeacons.
- §5.3 overlay: `FleetParticipant.source: 'live'|'lastKnown'` set in the fleet compose (precedence unchanged:
  live wins iff live.ts ≥ lk.ts); `isStaleUnderBeacon(source, beaconActive, viewerRole)` true ONLY for
  lastKnown + active beacon + Captain/SAG viewer; RiderMarker `staleUnderBeacon` prop renders a DASHED pulse ring
  (fill stays SOS red — red is distress-only) and joins the tracksViewChanges deps (Android bitmap gotcha). Not a
  TacticalState (A3). Own marker never gets it. Exact dp/colour = design pass.
- D81 (Stride 5154, server-side cancel of open beacons at ride end; semantics undecided) — RELATED, not built.
  W282 fixes the client contract so D81 can land server-side with no client change: (1) the client treats
  beacon_active=false or an absent seed row as SETTLED and never re-raises from beacon_alerts history; (2) D81's
  job must clear in the client's order — beacon_alerts.beacon_cancelled_by = a NAMED actor (the ending Captain's
  uuid or a defined system actor, never null: SD-011 reserves null for system error), beacon_cancelled_at = now(),
  THEN ride_participants.beacon_active=false; (3) devices learn of it on their next seed (focus/resume/channel
  activation) — no broadcast, no replay; (4) cancel-vs-preserve at ride end stays D81's decision. R3-36 note:
  hard-purge-location nulls last_lat/last_long/phone only — extend the purge scope to `beacon_active=false,
  last_ping=null` (note only, not built here).
- Review round 1 (stride:task-reviewer, 4 important + 2 minor, all taken): (1) R3-55 reconnect half — the
  raise-time `anchor` was carried but never RENDERED (the fleet's last-known fetch runs on mount/resume, not on
  channel activation) → `anchorBeaconedFleet` (pure) runs before the §4.1 filter in RideMapScreen: a beaconed
  rider is placed at the anchor whenever it is newer than the fleet's position, and a beaconed rider the fleet
  does not list is surfaced from the roster as last-known; a LIVE fix at least as fresh as the anchor always
  wins, so the overlay clears when live supersedes; riders RLS hid (not in roster) are skipped. (2) A FAILED
  raise-time flag write could let the now-authoritative seed drop a live beacon (own device loses myBeacon, other
  devices lose it on their next seed) → `pendingRaiseRef`: the seed re-asserts the raise patch before every read
  and `mergeSeededBeacons` takes `protectedRiderIds` so my own beacon is never dropped on the row's say-so until
  the write lands; the rider is told ("status flag not saved") without overwriting a sterner alert-path message;
  cancelling my beacon clears the pending raise. (3)+(4) DB-backed tests WRITTEN (they skip without the local
  stack and run on the staging/CI pass): beaconAudit.test.mjs +3 (own-row raise seen by the flag seed and not
  resurrected by cancelled audit history; Captain clears another rider's flag under participant_update_policy;
  rider-keyed cancel settles every open audit row) and rlsIsolation.test.mjs +4 with a second tenant-A
  participant (member cannot update another's beacon_active → 0 rows; tenant-B user cannot touch a tenant-A
  row → 0 rows; own row → 1; Captain on a rider's row → 1 via is_captain_or_support). (5) `isStaleUnderBeacon`
  now REQUIRES the viewer role and fails closed. (6) `ActiveBeacon.triggeredAt` documented as a lower bound for
  flag-adopted records.
- Review round 2 (1 important + 1 minor, both on the fix-2 reconciliation path; FIXED after the two-round cap
  without a third agent round — stated here and on the PR): a remote (Captain/SAG) cancel of my beacon did not
  clear `pendingRaiseRef`, so after a failed raise write the next seed re-asserted the flag and resurrected a
  cancelled beacon → the broadcast cancel branch now clears it, and the seed's re-assert is gated on my beacon
  still being live locally (`beaconsRef`), which also covers a cancel broadcast missed while pocketed; the
  re-assert replayed the raise-time `last_*`, moving my last-known back in time → it now writes the FLAG ONLY
  (the throttle/stop path owns last_*).
- Known residue: a beacon whose rider has NO last-known at all (no fix ever) still cannot be placed on the
  Captain/SAG map (RiderMarker needs a position) — pre-existing, list surface later; a Captain-cancelled own
  beacon learned via seed (broadcast missed while pocketed) gives no R3-24 haptic.
- Tests: tests/beaconState.test.mjs (16 cases: raise patch with/without coords, clear patch + SD-011 throw,
  stale predicate incl. viewer role + fail-closed, merge semantics × 7 incl. protected own beacon,
  anchorBeaconedFleet × 4); beaconAudit +3 and rlsIsolation +4 DB-backed (skip here — Docker not running; run on
  the staging/CI pass). `npm test` 104 tests, 102 pass (same 2 stack files as base). tsc: only the 2 pre-existing
  deepLinkAuth errors.
- Field validation (R3-55 pocketed-Captain recovery; R3-20/21/22 cancel paths; D81 end-ride-with-beacon;
  Management API `SELECT account_id, beacon_active, last_ping FROM ride_participants WHERE ride_id = …`) pending on
  the next field build, batched with W279/W280/W281. FIELD RUN: _pending_.

## W283 — A4 periodic last-known cadence stated, declared once, Decision Brief delivered (2026-09-30)
- Pre-flight vs code (rail3-integration cb996be): `LAST_KNOWN_WRITE_INTERVAL_MS = 60000` was a non-exported
  const in useFleetPositions with one caller (the onLocation throttle); the stop transition resets the clock;
  the W282 beacon raise writes the same row without resetting it; departure nulls last_lat/last_long/last_ping
  (the ticket's "nulls it (D87)" is accurate for those three fields). Every write is an UPDATE on ONE row scoped
  by ride_id + live uid through lib/lastKnown.ts — single-row overwrite confirmed, never accumulated.
- Done: constant moved to `src/lib/lastKnown.ts` (exported, with the bound and rationale in its comment),
  imported by useFleetPositions; brief at `docs/rail3/decision_briefs/a4_last_known_cadence_decision_brief.md`
  proposing 60 s within [30 s, 120 s] — ceiling = the committed 30 s Stopped/Inactive ping interval (the
  persisted row must never be a denser channel than the ephemeral one it backs up), floor = the 2-min Stopped
  threshold (a quiet rider is rendered where they were within one ladder rung, R3-62). No Pillar edited; the
  number lands in §12.2 by the TPM after Senior PM confirmation (brief §6).
- Surfaced, not fixed: hard-purge-location nulls last_lat/last_long/phone but NOT last_ping (nor beacon_active)
  while R3-36 lists all three — recorded in the brief §5 for the R3-36 purge extension (W259 sequencing).
- Tests: no new node test — lastKnown.ts imports the supabase client (react-native-url-polyfill) and cannot load
  under node; verification is `grep -rn LAST_KNOWN_WRITE_INTERVAL_MS mobile/src` (one declaration, one import,
  one use) + tsc. `npm test` 104 tests, 102 pass (same 2 stack files); tsc only the 2 pre-existing deepLinkAuth.
- CONFIRMED by the Senior PM 2026-10-03: 60 s within [30 s, 120 s] (brief §6 ticked). Remaining for the TPM: the §12.2
  row (text proposed in the brief). Management API single-row check rides along with the next field ride.

## W284 — Always-on telemetry tier + operator-level config (slate 6, §8.5, items 20/22, F-7) (2026-09-30)
- Pre-flight vs code (rail3-integration 2963104): no `rail3_telemetry*` / `rail3_operator_config` object existed in
  the repo or on staging; bgGeo bound onLocation/onMotionChange/onHeartbeat ONLY (the ticket's onEnabledChange /
  onProviderChange were not bound); bgGeo is ride-agnostic (no rideId/tenant); our own `stopBgGeo()` disables the
  plugin, so a naive onEnabledChange(false) would have counted every clean ride end as an engine death; the purge
  function selects `status='saved' AND actual_end < now-4h` and re-selects those rides on every run, so its new
  steps must be idempotent. Staging drift noted: `rail3_sag_allowlist` exists on staging in no migration.
- Migration `supabase/migrations/20260915000000_rail3_telemetry.sql` (HELD off the prod push with the rest of the
  Rail 3 set): `rail3_telemetry_events` (tenant_id, ride_id, account_id NULLABLE for the T+4h strip, platform,
  device_class, kind, tier, client_ts, payload jsonb, created_at) with named inline CHECKs — platform ∈
  {android, ios}, tier ∈ {always_on, full_capture}, always_on kind ∈ exactly the three counters (full_capture may
  carry other lifecycle names), payload must be an object, and a schema-level scope boundary
  `NOT (payload ?| ARRAY['lat','lng','long','latitude','longitude','coords','path'])`; RLS: ONE policy, INSERT for
  authenticated `WITH CHECK (tenant_id = get_my_tenant_id() AND account_id = auth.uid())` (identity pinned — the
  D77 lesson from analytics_events); NO select/update/delete for authenticated (reads are service_role only, no
  rider-facing surface); grants INSERT→authenticated, full CRUD→service_role. `rail3_operator_config` keyed by
  platform with `full_capture_ride_id` (FK rides, ON DELETE SET NULL) and the reserved nullable slate 4 clocks
  (`startup_ceiling_s`, `steady_state_threshold_s`, populated by W285); SELECT USING(true) + SELECT grant for
  authenticated, writes service_role only; android + ios rows seeded (ios empty). supabase-patterns: Pattern 1 —
  the only predicate is the SECURITY DEFINER `get_my_tenant_id()` over account_tenants, no policy reads its own
  table or ride_participants (no recursion surface); Pattern 5 — IF NOT EXISTS / DROP POLICY IF EXISTS /
  ON CONFLICT DO NOTHING; Pattern 7 — explicit role-matched grants.
- LLD: pure/IO split so the guard is node-tested — `src/lib/telemetryPure.ts` (COORDINATE_KEYS, recursive
  `hasCoordinateKeys` / `sanitizePayload` (never throws; non-objects → {}), `isFullCaptureEnabled` (per ride,
  never fleet-wide), `classifyEngineRun`, `deviceClass` = "<manufacturer>/<model>" lowercased, whitespace → '-',
  never a device id) and `src/lib/telemetry.ts` (`loadOperatorConfig()` once per ride open, cached, offline keeps
  the previous cache; `recordCounter(rideId, kind, payload?)` always_on; `fullCaptureEvent(rideId, event,
  payload?)` no-op unless the flag names THIS ride; `resetTelemetryIdentity` on a user-id delta, wired beside
  resetMeasureIdentity in AuthContext). Bare `.insert()` (return=minimal) because authenticated has no SELECT.
  NOT the analytics_events 'query_timeout' carrier (staging-only, stripped for prod).
- LLD: bgGeo gains a 5th optional `onEngineEvent` callback (W279 precedent; bgGeo stays ride-agnostic — the
  caller useFleetPositions owns rideId and records the counter). `engine_started` reported after `BG.start()`
  resolves (detail: cold_start, saver_on). `onEnabledChange(false)` / `onProviderChange(!enabled)` bound ONCE in
  the listenerBound block → `engine_died` with `reason` = enabled_false | provider_disabled (F-7 split), guarded by
  `stopping` (set before our own stop(), cleared in finally), `engineRunning` (ignores a stale enabledchange from a
  not-awaited previous stop on warm restart) and `diedReported` (one-shot per run). Never awaited, never gates
  start/beacon/teardown. `warning_fired` is W285's via `recordCounter`; API only here.
- hard-purge-location: after the participant purge, DELETE full_capture rows and `account_id = NULL` on
  always_on rows for the selected rides (both filtered so re-runs are no-ops), and clear
  `rail3_operator_config.full_capture_ride_id` for purged rides; errors logged, not thrown (a 42P01 before the
  migration is pushed must never revert the participant purge). Response carries a `telemetry` block. No pg_cron
  (deferred D2 set). NOT type-checked locally — deno is not installed on this machine; review by reading.
- F-7 outcome (RECORDED, no fourth counter): the three counters distinguish never_engaged ({}), torn_down
  ({started, died}; reason splits plugin-disabled from location-services-off) and {started} without died. The
  last bucket is `suspended_or_healthy`: an OEM-killed process runs no JS (nothing is emitted), so an OEM
  suspension, a healthy run and a started-but-no-fix run are INDISTINGUISHABLE from the floor alone — the fix
  signal lives only in the staging-only sink (engine_first_fix). R3-45's third clause is therefore NOT satisfied
  by the always-on floor by itself → returns to the Brain per F-7. Observation for the Brain (not built): W285's
  `warning_fired` payload could carry `fixes_seen` (a count, never coords) to split never-engaged (0) from
  suspended (>0) without a new counter.
- Tests: tests/telemetry.test.mjs (8: guard top-level/case-insensitive/nested/arrays/non-objects/cyclic, classifier
  incl. the F-7 equivalence, gating, device class); tests/rlsIsolation.test.mjs +9 schema-guarded (same-tenant
  insert ok; cross-tenant insert 42501; foreign account_id 42501; foreign-tenant ride 42501; authenticated read
  42501 by design; coordinate payload 23514; config readable by authenticated; config write 42501; purge
  retention replica incl. no-op second run); supabase/tests/rail3_rls_isolation.test.sql
  gate lists both tables. `npm test` 112 tests, 110 pass (same 2 stack files — Docker down; the W284 DB cases run
  on the staging/CI pass). tsc: only the 2 pre-existing deepLinkAuth errors.
- Review round 1 (stride:task-reviewer, 3 important + 4 minor; recursion check passed): the two important
  acceptance findings are the F-7 return (R3-45 third clause, R3-54 last clause) and the pending field run — no
  code change, recorded. Taken: (a) INSERT policy is now ride-scoped too — new SECURITY DEFINER
  `rail3_ride_tenant_id(uuid)` over rides (STABLE, search_path pinned, EXECUTE to authenticated/service_role) and
  `AND tenant_id = rail3_ride_tenant_id(ride_id)` in WITH CHECK, so a tenant-A member cannot file rows against a
  tenant-B ride uuid (+1 RLS case); (b) the purge retention step now has a skip-guarded integration test that
  replicates the function's three statements as service_role and asserts delete / strip / config clear and a
  no-op second run; (c) `fullCaptureEvent` now has call sites — engine lifecycle, engine_first_fix (ids/deltas)
  and heartbeat_check (movedM is a distance) are mirrored into the full-capture tier when the flag names the ride,
  so the toggle is observable; (d) the purge's config-clear statement surfaces its error into the same
  logged-not-thrown catch; (e) the stray `supabase/.temp/cli-latest` CLI marker dropped from the diff (consider
  gitignoring `supabase/.temp/` in housekeeping).
- Review round 2 (2 important = the F-7 / field-run acceptance items, unchanged by design; 2 minor FIXED after the
  two-round cap without a third agent round — stated here and on the PR): the purge replica's status flip fires
  `trg_ride_closed`, whose analytics_events row (tenant FK) blocked the fixture's tenants delete → after() now
  removes those rows first; `fullCaptureEvent` awaited nothing, so the first mirror on a flagged ride raced the
  config REST round-trip → the full-capture path now awaits the in-flight `loadOperatorConfig` promise before
  gating (counters and the engine still never wait).
- Residue: the config read exposes the full-capture ride uuid to any signed-in rider (no position data; noted);
  `get_my_tenant_id()` is LIMIT 1 without ORDER BY (pre-existing single-tenant assumption, same as
  analytics_events). Field validation (counters on a healthy ride; engine_died on a force-stopped FGS while the
  app lives; full-capture toggle per ride) pending on the next field build, batched with W279–W282 — this also
  needs the migration pushed to staging first. FIELD RUN: _pending_.

## W286 — Device-side recovery chain: heartbeat engine re-assert + Android headless re-assert (B1 device-side) (2026-10-03)
- Pre-flight vs code (rail3-integration 2ecfc6b): onHeartbeat never read `getState().enabled` and its `engineMoving`
  early-return (stale-true after a death) preceded any place a check could go; readyConfig had no `enableHeadless`
  and nothing registered a headless task (index.ts was just registerRootComponent); R3-67 HOLE — nothing cleared
  the active-ride holder on Leave Ride (RideMapScreen beforeRemove only broadcast the departure; clears existed only
  at sign-out and on a user-id delta), so a durable holder would have re-engaged a departed session; fullCaptureEvent
  is a no-op on a cold config cache (a headless JS context starts cold). SDK v5.2.0: `registerHeadlessTask` is typed
  in @transistorsoft/background-geolocation-types; `enableHeadless` defaults false; Android heartbeat floor 60 s.
- LLD: `src/lib/headlessLogic.ts` (pure, node-tested) — durable-holder (de)serialisation that fails CLOSED,
  `decideHeadlessAction` (no ride → noop = R3-67 "de-registered", since AppRegistry registration is permanent; Saved
  or purged ride → noop; terminate → A4 last-known write (+ re-assert if disabled); heartbeat/providerchange →
  re-assert only when disabled), `decideForegroundHeartbeat` (stopping wins), `buildWakeAttemptPayload` (device
  state only, err truncated, never a coordinate key).
- LLD: durable holder in AsyncStorage `rail3:active-ride` written by `setActiveRide` beside the in-memory one;
  `clearActiveRide` clears both (sign-out / identity delta, unchanged call sites); NEW `clearPersistedActiveRide` on
  the Leave path (RideMapScreen beforeRemove, issued before the departure broadcast — covers back chip, D57
  auto-leave, End Ride goBack); `readPersistedActiveRide` for non-React callers. The engine effect's cleanup does
  NOT clear it (a D77 remount / backgroundReady flip is not a departure); the in-memory holder still survives
  unmount for the D87 sign-out departure. D91 deps `[backgroundReady, rideId, myRiderId]` untouched; R3-39 onResume
  nudge untouched (the fallback).
- LLD: bgGeo `reassertEngine` — start() + changePace(true) DIRECTLY (not startBgGeo, which would overwrite handler
  refs and re-open the first-fix run); sets engineRunning/engineMoving, resets diedReported so a later second death
  reports; `stopping` wins; reports `engine_started{reason:'heartbeat_reassert'}` (an always-on counter) and
  `wake_attempt` (full-capture only — `useFleetPositions` never counts it). onHeartbeat now reads `getState()` FIRST
  and re-asserts on enabled:false, else runs the D88 self-check as before. `enableHeadless: true` added to
  readyConfig (requires stopOnTerminate:false, already set; JS-only, OTA-able).
- LLD: `src/lib/headlessTask.ts` is import-light (react-native + types at bundle eval; the SDK required ONCE at
  registration in try/catch — the one eager addition to the launch path, unavoidable for registerHeadlessTask;
  supabase / telemetry / lastKnown / activeRide / headlessLogic `require`d inside the task — the D87 OTA-rollback
  launch-safety rule), registered from index.ts BEFORE registerRootComponent, Android only. Per event:
  `isRecoveryEvent` gate FIRST (heartbeat / terminate / providerchange only — every other SDK event exits before
  any read or write) → durable ride (none → silent return) → session gate (`getSession()`; none or a different uid
  than the holder's rider → return, no write — D77; the headless context is the only live refresher while it runs
  and the writers' further getSession calls are lock-serialised in-context) → `rides.status` via
  REST (unknown → accept) → `getState()` → decide → `loadOperatorConfig()` (cold cache) → re-assert
  (start + changePace + awaited `engine_started{headless_reassert}` counter) and/or A4 last-known via
  `getCurrentPosition({samples:1, persist:false, timeout:30})` + `persistLastKnown(..., 'headless')` → awaited
  `wake_attempt` row (incl. `skipped_saved` / `noop` evidence). Every write AWAITED because the SDK finishes the task
  when our promise resolves → `telemetry.ts` gained awaitable `writeCounter` / `writeFullCaptureEvent` (the
  fire-and-forget wrappers delegate to them). No Alert/notification: a completed self-heal is silent (R3-48).
- Mechanism facts (NOT a ratified recovery window — R3-42's source note is "UNTRACED — Brain-session item" and §12.2
  carries no value): Android heartbeat floor 60 s → effective device-side window ≈ heartbeat interval + start()
  latency; the headless task fires only while the FGS lives (heartbeat / terminate / providerchange under
  stopOnTerminate:false + enableHeadless:true); in-process `enabled:false` heartbeats are rare (heartbeats ride the
  FGS), so the headless path is the primary R3-42 mechanism and the foreground one is the cheap guard; an OEM that
  kills the FGS outright runs no JS → NON-RECOVERABLE device-side (captain-side silence detection now; server-side
  staleness detector + FCM wake explicitly deferred behind B2's scheduler, Ledger B1). autoSync stays excluded.
- Review round 1 (stride:task-reviewer, 1 important + 3 minor, all taken): non-recovery events reached the
  decision only after the whole I/O prelude and then wrote a `noop` wake_attempt row per fix → `isRecoveryEvent`
  gate before any I/O; `reassertEngine` set engineRunning/diedReported only after BOTH start() and changePace()
  → set right after start() resolves (a pace failure is now its own outcome `ok_no_pace`, the engine state is
  never mis-stated); a heartbeat whose getState() was in flight during our own stop() could re-assert the engine
  we just stopped once `stopping` reset in finally → new `engineSession` flag (set after start(), cleared at the top
  of stopBgGeo, never reset) is a required input of `decideForegroundHeartbeat`; launch-safety and session
  narratives corrected (the SDK IS required once at registration; the headless context is the only live refresher
  and in-context getSession calls are lock-serialised).
- Review round 2 (approved; 1 minor taken): the headless re-assert now mirrors the foreground split — start() alone
  decides success, the `engine_started{headless_reassert}` counter is written as soon as it resolves, and
  changePace(true) is its own step reported as `ok` / `ok_no_pace` — so both paths agree on the same condition.
- Residue / notes: `enableHeadless` also delivers `location` events headless — they exit before any read or write
  (noted as a future A4 carrier, not built); a stale durable holder after a crash is mitigated by the `rides.status` check (Saved → noop);
  REST failure → accept the re-assert. supabase.ts:33's comment still mentions a TaskManager path that no longer
  exists (left as is).
- Tests: tests/headlessTask.test.mjs (10: holder round-trip + fail-closed parsing, recovery-event predicate, decision
  matrix incl. Saved/purged and unknown events, foreground decision incl. the engine-session guard, wake payload
  w/o coordinates). `npm test` 122 tests, 120 pass (same 2
  stack files); tsc: only the 2 pre-existing deepLinkAuth errors.
- Field validation (active ride → swipe-away → expect `wake_attempt` / `engine_started{headless_reassert}` rows and a
  `last_position_write{trigger:headless}`; Leave Ride → swipe-away → ZERO rows; service disabled while the process
  lives; FGS killed by OEM = documented non-recoverable) pending on the next field build (needs the W284 migration on
  staging). FIELD RUN: _pending_.

## W287 — Device-side convergent ride-end teardown (slate 13, A2, item 14; R3-69/35/67/70) (2026-10-03)
- Pre-flight vs code (rail3-integration c63869d): only two ride-end paths existed, both foreground + Alert — the D57
  RIDE_ENDED broadcast handler and a ONE-SHOT `ride.status` read on open (useRideDetails never re-reads, so it could
  not converge); NO connectivity signal exists (no NetInfo dependency — none added, a native module means a new
  build) so "connectivity resumption" is approximated by the W269 resume sources clockgap + stale (+ appstate);
  `rides.status` enum is created|active|saved — 'purged' is a PARTICIPANT status, so the headless 'purged' branch
  was dead; useRideChannel has no remove API (teardown = unmount) and its resume rebuild is unconditional; the
  headless task already read rides.status but returned noop on Saved; `nudgeBgGeo` guarded only on `configured`,
  so a resume would have poked a torn-down engine back; R3-70 HOLE: today's ride-ended goBack fired beforeRemove →
  broadcastDeparture → NULLED last_lat/last_long/last_ping, wiping a last-known that must persist to T+4h.
- LLD: `src/lib/rideEndCheck.ts` (pure, node-tested) — `shouldTearDown` = 'saved' ONLY (A2: affirmative read; null /
  unknown never); bounded jittered retry (3 attempts, 1 s base, 4 s cap, [base/2, base), injectable rand/sleep) —
  a failed read yields null and the NEXT signal retries, never strands, never tears down;
  `decideRideEndAction` (saved + foreground → notify with the existing Alert, the A2 foreground-only notification;
  backgrounded or Captain → silent); `shouldReadStatusOnBeat` (every beat when the engine is disabled — the read
  replaces a blind re-assert on a Saved ride; every 3rd beat when enabled, ≈3 min worst-case background convergence
  on the 60 s heartbeat floor, bounded by the inactivity backstop). `src/lib/rideStatus.ts` = the one shared REST
  read (throws on error so retry engages; missing row → null).
- LLD: `src/hooks/useRideEndWatch.ts` — on mount, on every resume signal (`useResume`, consumer 'ride_end'), and on
  the D57 RIDE_ENDED broadcast (now a TRIGGER for the read, never the decision): read with retry → decide → on
  Saved: `endedRef` (idempotent), `clearLocalBeacons()` (NEW on useBeacons; local only — D81, R3-70),
  `clearPersistedActiveRide()` (R3-67), evidence row `ride_end_teardown{trigger, action}`, Alert only when
  foregrounded, `navigation.goBack()` → unmount removes the channel (useRideChannel cleanup) and stops the engine
  (useFleetPositions cleanup → stopBgGeo). Single-flight guard. RideMapScreen's one-shot effect removed.
- R3-70 fix: `broadcastDeparture(rideId, riderId, { clearLastKnown })` — on a ride-END teardown (`endedRef`, incl.
  the Captain's own End Ride via a new `onRideEnded` prop on RideControls) the 'departed' broadcast still goes out
  but last_* are NOT nulled; a mid-ride Leave clears them as before. Fixes the pre-existing D57 behaviour too.
- Heartbeat / headless: bgGeo's beat reads `getState()` then, per `shouldReadStatusOnBeat` and single-flight,
  the durable holder → session gate (uid === holder.riderId) → `readStatusWithRetry(fetchRideStatus)`; on Saved
  (and not `stopping`): evidence `wake_attempt{outcome:'torn_down_saved', reason:'saved'}` BEFORE stopBgGeo drops
  the refs → `clearPersistedActiveRide()` → `stopBgGeo()` (engineSession=false → no re-assert) → return; null →
  the W286 re-assert / D88 path unchanged. `beatIndex` reset per run so the first beat reads. Headless:
  `decideHeadlessAction` returns 'teardown' on 'saved' (any recovery event, enabled or not): `BG.stop()` FIRST,
  holder cleared on success only (a failed stop keeps the holder so the next beat retries rather than going inert
  with the engine streaming) → `wake_attempt{torn_down_saved}` / `teardown_failed`; no re-assert, no last-known
  write, no rider-facing surface. R3-39 nudge gated on new `isEngineSessionActive()` (bg_nudge payload records
  `skipped`).
- Explicitly OUT (slate 13 / B2): the server-initiated wake fast path (FCM) and the staleness detector. Accepted
  limit recorded: a device with neither connectivity nor focus continues until one changes, bounded by the
  inactivity backstop. BG.stop() dismissing the Android FGS notification is NOT documented in the SDK types on disk
  → device validation item (R3-35).
- Tests: tests/rideEndCheck.test.mjs (6: saved-only matrix, jitter bounds + cap, retry then answer with bounded
  sleeps, exhausted → null / null row = answer, foreground action matrix, beat cadence); headlessTask.test.mjs
  Saved case rewritten for 'teardown' (every recovery event × enabled, 'purged' no longer special, no holder / non-
  recovery event → noop). `npm test` 128 tests, 126 pass (same 2 stack files); tsc: only the 2 pre-existing
  deepLinkAuth errors.
- Review round 1 (stride:task-reviewer, approved; 4 minor, all taken): the in-process heartbeat teardown now mirrors
  the headless order — `stopBgGeo()` returns a boolean and the durable holder is cleared only on success (a failed
  stop keeps it so the next beat retries; evidence `teardown_failed`); `fetchRideStatus` carries an 8 s deadline
  (`withTimeout`) so a hung request counts as a failed attempt and the single-flight guards are always released, and
  `statusReadInFlight` resets per run; bgGeo imports supabase / rideStatus / clearPersistedActiveRide statically
  (bgGeo is itself lazily required, so this is launch-safe — the lazy-require rule is the headless task's); the
  watch's mount read waits for the ride row (`ready`), so a Captain opening an already-Saved ride is never shown the
  non-captain Alert because the role was still a pre-load default.
- Field validation (pocketed + airplane → connectivity resumes; backgrounded → focus; Captain Leave does NOT tear
  down; SOS cleared on end; inactivity auto-close converges without RIDE_ENDED; FGS notification clears silently)
  pending on the next field build (W284 migration on staging first). FIELD RUN: _pending_.

## W288 — Roster participation state, non-app mark, leaders-to-all phone rule, ride-scoped roster (slate 17 / items 15+23) (2026-10-03)
- Pre-flight vs code (rail3-integration 5eb4261): RosterScreen runs its OWN query (not useRideRoster) and hid every
  non-command row from riders at a client filter; no participation state existed; `rail3_joined_at` did not exist on
  staging (15 columns); the existing NOT NULL `joined_at` is stamped by every insert path incl. web and is NOT an app
  signal; selfRsvpWithIdentity never UPDATEs and RideMapScreen skips the insert when a row exists, so admin-added /
  web-RSVP / rejoin rows needed a separate stamp; web-linked guests (D42 auto-link) carry account_id with role
  'member' → correctly roster-only until they open the app; the engine-start holder (setActiveRide) sits in a
  background-permission-gated effect and would mis-read a permission-denier as roster-only → not the signal.
- Migration `supabase/migrations/20260916000000_rail3_participant_joined_at.sql`: additive nullable
  `ride_participants.rail3_joined_at timestamptz` + COMMENT; no backfill (no historical signal separates app openers
  from web rows — a backfill would invert slate 17); no policy/grant change (participant_update_policy's own-row
  branch covers the write; supabase-patterns Pattern 5 only, no recursion surface). **DEPLOY ORDER: the self-RSVP
  INSERT now names this column — the migration must be on staging BEFORE the next field build or every in-app join
  fails (PGRST204, the D83 class).**
- LLD: `src/lib/rosterLogic.ts` (pure, node-tested): `participationState` = account_id null OR rail3_joined_at null ⇒
  roster_only (the input type carries NO ping field — slate 17's "never from current ping state" is enforced by
  construction); `participationLabel` = 'App tracked' / 'Roster only' (item 23: the mark's wording is the Hands' —
  neutral, never a failure framing, R3-74); `rowVisibleTo` always true (§4.1: complete record for every role; kept
  as a function so the envelope has one home); `phoneVisibleTo` = command sees everyone (CO-CAPTAINS INCLUDED — a
  call sheet; a deliberate divergence from the map's canSeePhone which hides captain↔captain on the bottom sheet),
  everyone sees leaders' (slate 8, non-negotiable), rider↔rider parked (O-07); `rosterOpenFor` = participant AND
  status ∈ {created, active} ('created' is open to participants — the pre-start roster IS the call sheet; 'saved' =
  closed, slate 11).
- Join signal: `selfRsvpWithIdentity` stamps `rail3_joined_at` on the in-app insert; new `markRail3Joined(rideId,
  accountId)` UPDATE (own row, `.is('rail3_joined_at', null)` — idempotent, first-open timestamp never moves) called
  from RideMapScreen's existing-row branch and AdHocCreator's duplicate-as-success branch. Web / edge-function
  inserts leave it NULL by construction.
- RosterScreen: selects `rail3_joined_at`; the rider filter is GONE (every returned row renders for every role); the
  SELF row is now shown (decision: slate 17's point is seeing your own state; §4.1 says complete record) with a
  YOU chip and no phone line / Call button; per-row state chip (neutral grey, never red); phone per phoneVisibleTo;
  re-reads `rides.status` on every load (useRideDetails reads once) and renders a plain CLOSED state on Saved or
  when the viewer is not on the ride — not a silent pop, because popping the map from under this screen leaves it
  mounted (native-stack POP with source removes only the map). Header comment rewritten to the §4.1 rule.
- RLS honesty (recorded, not papered over): participant_tactical_select returns ALL rows incl. phone to affiliated
  riders (D50 / RP-16 — the UI gate is the only gate there; the server-side column fix remains the security lane),
  and only command rows + own row to NON-affiliated riders — so "all rows for every role" holds to the extent the
  server hands rows over; the client no longer filters rows by role. A rider-wide read for non-affiliated tenants is
  a server change → TPM.
- **R3-66 residue for the TPM (flagged, NOT absorbed):** R3-66's parenthetical — "a rider cannot see other riders on
  the roster page any more than on the map" — contradicts Pillar II §4.1 ROSTER v1.1.1 and R3-74; Ledger F-12 ruled
  for the committed §4.1 text. Built to §4.1 / R3-74; the R3-66 wording awaits the TPM's reconciliation. R3-74's "a
  rider does not [see contact]" vs slate 8's leaders-to-all is moot: a roster-only leader does not occur.
- Pre-existing, out of scope (noted): selfRsvpWithIdentity does not lowercase email although the dedupe index
  comment assumes joinRide does.
- Tests: tests/rosterLogic.test.mjs (6: state matrix incl. no-ping-input by construction, neutral labels, rowVisibleTo
  4×4, phone 4×4, open rule). `npm test` 134 tests, 132 pass (same 2 stack files); tsc: only the 2 pre-existing
  deepLinkAuth errors.
- Review round 1 (stride:task-reviewer, approved; 3 minor, all taken; recursion check: column + COMMENT only, no policy):
  stack-backed test added to rlsIsolation.test.mjs (own-row stamp once; second mark matches 0 rows and the first-open
  timestamp stands; another rider's row untouchable) — skip-guarded on the column, runs on the staging/CI pass;
  AdHocCreator's markRail3Joined now logs a failure like RideMapScreen; RosterScreen re-reads roster + status on
  every focus (useFocusEffect) and every resume signal, so a roster left open across ride end closes without a manual
  refresh. The listed integration test "rejoin refreshes it" is read as first-open semantics (the timestamp never moves)
  — accepted by the reviewer, recorded here.
- Field validation (rider view: all rows, leaders' numbers only, own YOU row; Captain/SAG view: all numbers; closed
  at ride end; a web-RSVP'd member flips to App tracked on first open) pending on the next field build — needs THIS
  migration on staging first. FIELD RUN: _pending_.

## W289 — Single-slot encrypted offline roster cache (slate 11, D1, §9.2 #2, item 13; R3-57/58) (2026-10-03)
- Pre-flight vs code (rail3-integration bda0d55): the W281 hook was a sync no-op `clearRosterCache(): void` called from
  `runIdentityTransition` AFTER the departure (signature kept; the real clear is fire-and-forget inside); expo-secure-store
  was NOT installed (nor mmkv); expo-crypto offers digest/random only; Hermes has no Web Crypto (D52) and does not
  guarantee TextDecoder; no AES helper existed; "the most recent ride this device joined" is NOT the durable active-ride
  holder (engine-start-set, cleared on Leave/sign-out) — the cache has its own lifetime; offline the live status is
  null and `myRole` defaults to 'member'; A3 commits no roster-specific last-known copy.
- STORAGE LLD (cost stated to the Senior PM 2026-10-03): AES-256-GCM via `@noble/ciphers` 2.4.0 (pure JS, Hermes-safe,
  never its webcrypto wrapper) with a per-install 256-bit key held in `expo-secure-store` ~14.0.1 (Android Keystore-backed)
  under `rail3.roster-cache-key` — the KEY, not the roster, lives there because SecureStore values are limited to ~2 KB;
  the ciphertext envelope base64(nonce‖ct), fresh 12-byte nonce per write, lives in AsyncStorage `rail3:roster-cache`.
  expo-secure-store is a NEW NATIVE MODULE: a binary that lacks it (the current field build — `runtimeVersion` is fixed,
  so an OTA carrying this code reaches it) runs the cache INERT — fail closed, nothing persisted, one console note,
  the roster behaves exactly as before; it activates in the next build that includes the module. No extra EAS build is
  spent; the Senior PM decides whether the imminent build waits for W289 (default: no — W289 rides the sprint-end build).
  Android needs no config-plugin entry (the plugin only sets iOS faceIDPermission). Rejected: a pure-JS key in
  AsyncStorage beside the ciphertext (not "encrypted device storage" in any honest sense); mmkv (native too, and a
  second storage API).
- LLD: `src/lib/rosterCachePure.ts` = the whole core with every side effect INJECTED (storage, keystore, AEAD, random
  bytes, the coordinate guard, clock, log) so node tests cover write/read/clear/status end to end — `hasCoordinateKeys`
  is injected rather than imported because node's strip-types needs full specifiers for runtime imports between pure
  modules; hand-rolled base64 / UTF-8 helpers (no Buffer, btoa, TextDecoder). Slot `{v:1, rideId, userId, savedAt,
  lastStatus, myRole, rows[7 fields]}`; `parseSlot` fails closed; `slotReadableBy` requires BOTH the writing user and
  the ride being viewed (R3-57 belt-and-braces); a corrupt / tampered / foreign slot is removed on read; position data
  (any coordinate key at any depth) refuses the write. `src/lib/rosterCache.ts` binds AsyncStorage / expo-crypto /
  @noble statically (launch-safe JS — AuthContext imports it at launch) and `expo-secure-store` LAZILY in try/catch
  (`isAvailableAsync` guarded); `clearRosterCache(reason = 'auth_transition')` stays sync by contract with a bounded
  retry (0 / 500 ms / 2 s); reads are tombstoned until an auth-transition clear lands.
- Clear contract: 'supersession' (the write-through for another ride simply overwrites the slot — the single trigger;
  no join-time clear added) and 'auth_transition' (AuthContext → runIdentityTransition on a user-id delta, after the
  departure by construction, R3-58 — ALSO rotates the key, so even a failed removeItem leaves rider A's ciphertext
  unreadable to rider B). Nothing else: departure does NOT clear (§9.2 #2) — `grep -rn clearRosterCache mobile/src`
  lists only AuthContext.tsx and rosterCache.ts; no TTL, no sweep.
- RosterScreen: write-through on every successful load (rows → 7 cached fields, `lastStatus`, live `myRole`); on a
  failed load the slot for THIS ride and THIS user renders with a "Last-known roster — saved N min ago. Not live; pull
  down to retry." banner (A3 honesty; copy is the Hands' — none is committed), `rideStatus` falls back to the slot's
  `lastStatus` so an ended ride CLOSES offline (slate 11: bytes persist, surface closes), and `myRole` falls back to the
  slot's role ONLY when the ride row is unavailable (live always wins) so a Captain keeps non-leader numbers offline;
  the §4.1 gates (rowVisibleTo / phoneVisibleTo) apply to cached rows at render exactly as to live ones.
- Tests: tests/rosterCache.test.mjs (14: round-trip + ciphertext opacity, supersession, no departure API, auth-transition
  clear + key rotation, user/ride mismatch unreadable, corrupt/tampered/mis-shaped → null + removed, position refused,
  saved/role round-trip, inert without keystore, REAL AES-GCM round-trip + tamper detection, base64/utf8 incl. 4-byte
  code points). W281's signOutSequence tests unchanged (injected mocks). `npm test` 148 tests, 146 pass (same 2 stack
  files); tsc: only the 2 pre-existing deepLinkAuth errors.
- Review round 1 (stride:task-reviewer, 1 important + 2 minor, all taken): `load` had gained `rideStatus` / `ride?.myRole`
  deps, so every status or role change re-created it, re-fired the mount effect (spinner flash) and re-registered the
  focus effect — a 2–3-fetch cascade per open → both now read through refs and `load` is back to `[rideId, myUserId]`;
  `clear('auth_transition')` treated an UNRESOLVABLE keystore (the current build) as a clear failure and would have
  logged `FAILED` three times per sign-out → resolution failure now marks inert ("nothing to rotate", ok), only a
  resolved keystore whose delete rejects fails; `getKey` did not memoise its in-flight promise, so two first-install
  writes on one tick could mint two keys and lose the first cached roster → in-flight promise memoised (+2 tests).
- Review round 2 (approved; 1 minor taken): a write whose key resolution was in flight across an auth-transition clear
  could land rider A's roster after rider B's transition → a `generation` counter bumped by every auth-transition clear
  fences the write (checked after the key resolves and again before setItem); +1 test.
- Field validation (on a build that includes expo-secure-store: open the roster online, then airplane mode → re-open →
  last-known banner with the rows; Leave Ride and re-open → still cached; sign-out → sign in as another rider → no
  cached roster; ride ended while offline → closed state) pending; on the CURRENT field build expect the inert console
  note and unchanged behaviour. FIELD RUN: _pending_.

## W291 — End Ride for any Captain + captainless-degraded command model (B2, slate 9, item 3; R3-71/25/26) (2026-10-03)
- Pre-flight vs code (rail3-integration 8808f2a): the ONLY UPDATE-capable rides policy was `ride_admin_modify` (ALL;
  is_tenant_admin OR created_by), so a co-Captain who neither created the ride nor is a tenant admin could not End Ride;
  no RESTRICTIVE policies exist (permissive policies OR); `is_rail3_ride_captain` (SECURITY DEFINER, STABLE, search_path
  pinned, nothing else uses it) reads ride_participants with RLS bypassed — which matters because ride_participants'
  own policies read `rides`, so an inline subquery would have formed a rides→ride_participants→rides chain;
  `is_captain_or_support` covers SAG and must NOT gate End Ride. TWO defects beyond the ticket: a denied rides UPDATE
  is 0 rows with NO error and RideControls only errored on `updErr`, so a non-permitted co-Captain got a SILENT FALSE
  SUCCESS (RIDE_ENDED broadcast, map left, ride still active); and RideMapScreen bound the RIDE_ENDED listener for
  non-captains only, so a second Captain's map never reacted to the first Captain's End. D83 (Stride 5167): the fix
  13c1f96 IS on the base but the defect is still in_progress in Stride — referenced, not claimed closed.
- Migration `supabase/migrations/20260917000000_rail3_any_captain_end_ride.sql`: ONE narrow additive policy
  `rides_rail3_captain_end FOR UPDATE TO authenticated USING (is_rail3_ride_captain(id) AND status = 'active')
  WITH CHECK (status = 'saved')`; `ride_admin_modify` untouched. NARROWER than the ticket text on purpose: the
  `status = 'active'` clause means a Captain can close an active ride only — never flip a 'created' ride straight to
  saved, never edit a saved ride. supabase-patterns 1 (SECURITY DEFINER predicate cuts the chain) and 5 (DROP POLICY
  IF EXISTS); no new table, grants unchanged. Must reach staging before a field build exercises a co-Captain End Ride.
- LLD: `rideControlsLogic.canEndRide(myRole)` = captain only; `commandState(rows, departedIds = ∅)` → 'captained' |
  'captainless' from PRESENT, NON-DEPARTED captain-roled roster rows WITH an account (an account-less captain row
  cannot hold command) — never from started_by/created_by (that is the
  breadcrumb owner, `rideLeaderId`, untouched). W292 will feed `departedIds` from departed_at. No transfer, no
  promotion, no ceremony anywhere (slate 9: degraded = nobody holds Captain powers, surfaces do not vanish).
- RideControls: the End Ride chip mounts via `canEndRide(myRole)`; after the UPDATE, 0 rows now RE-READS
  `rides.status` (fetchRideStatus): 'saved' → the existing already-saved path; anything else → a clear message
  ("End Ride wasn't accepted for your account — another Captain or the organiser can end it", or a connection
  message on a failed read) and NO RIDE_ENDED broadcast, no onRideEnded, no goBack — the ride is still live.
  RideMapScreen binds the RIDE_ENDED listener for EVERY role (the ending Captain's own echo is a no-op through the
  W287 watch's endedRef). The watch is now called with `iAmCaptain: false`: the ending Captain never reaches the
  decision (markEnded first), so the captain mute only ever silenced CO-Captains — they are told like anyone else;
  a Captain opening an already-Saved ride sees the same "already ended" notice as a rider (acceptable).
- Captainless verification (no code): no surface hides, throws or returns early without a captain row — the fleet,
  beacon, roster and SAG map have no captain-presence logic; breadcrumb leadership is `rideLeaderId` (started_by,
  else created_by) and a departed leader simply stops capturing per C1 (resume-on-return and the departure cue are
  W290's). The only gap was the RIDE_ENDED gate above.
- Tests: tests/rideControlsLogic.test.mjs +3 (canEndRide matrix; commandState 0/1/2 captains + departed exclusion;
  roster-only derivation); tests/rlsIsolation.test.mjs +3 stack-backed (co-Captain neither creator nor admin ends an
  ACTIVE ride → 1 row + status saved; member / tenant-B user / Captain-on-a-CREATED-ride → 0 rows, status unchanged;
  fixtures restored). `npm test` 151 tests, 149 pass (same 2 stack files; the 2 new RLS cases live in the stack-only file); tsc: only the 2 pre-existing deepLinkAuth.
- Review round 1 (stride:task-reviewer, 1 important security + 2 minor, all taken; recursion check passed): a policy's
  WITH CHECK cannot see OLD, so `rides_rail3_captain_end` pinned the status transition but not the PAYLOAD — a hostile
  Captain issuing a crafted PostgREST UPDATE could set `created_by = auth.uid()` (or `tenant_id`) while closing and
  inherit `ride_admin_modify` afterwards → new BEFORE UPDATE trigger `trg_rail3_guard_ride_ownership`
  (SECURITY DEFINER, search_path pinned) rejects any change to tenant_id / created_by unless the caller is a tenant
  admin, the creator, or the service role (auth.uid() IS NULL); started_by is deliberately not guarded (set by
  trg_set_ride_started_by on → active; alphabetical trigger order would race it); +1 stack test (42501, creator
  unchanged, status unchanged). The stack tests now capture and restore rideA's ORIGINAL status (the fixture's
  default is 'created', not 'active'). The account-less-captain rule (cannot hold command) was already taken from the
  planner before this round.
- Review round 2: APPROVED (25/25 criteria met; recursion check passed on the policy AND the guard trigger). One minor
  RECORDED, not fixed (round cap reached): with `broadcast: { self: true }` and the RIDE_ENDED listener now bound for
  every role, the ending Captain's own echo reaches useRideEndWatch.checkNow before `onRideEnded()` flips endedRef, so
  the no-op depends on the status read resolving after the send ack. Manifestation = "two Captains end simultaneously":
  the watch tears down B's map (Alert + goBack) while B's confirmEndRide is still running, then B's goBack is a second,
  unhandled GO_BACK on the root stack (dev warning) — a redundant Alert on B's device, idempotent on the server. Follow-up
  if the field build shows it: call `onRideEnded()` BEFORE the RIDE_ENDED send (or ignore self-echoes in the listener).
- Field validation (co-Captain who did not create the ride ends it from the chip; the creator's map reacts in real
  time; a member sees no chip; a SAG sees no chip) pending on a build + staging push that include this migration.
  FIELD RUN: _pending_.

## W292 — Durable departed mark: departure beats seed, never deletion, clean rejoin (C3 item 7; R3-65/67/68/70) (2026-10-03)

- Pre-flight vs code (rail3-integration ea4b0e1): no composeFleet / mapLogic.ts existed — the fleet join was INLINE in
  useFleetPositions (~l.645-703) and tests/mapLogic.test.mjs covers geo + roleVisibility only; markRail3Joined() is
  NULL-only, so a rejoin needed its own statement; the join effect lives in RideMapScreen, not rideJoin.ts; no trigger
  acts on ride_participants and participant_update_policy has no column list → additive column, no policy change.
- Migration `20260918000000_rail3_participant_departed_at.sql`: `ride_participants.departed_at timestamptz NULL`
  (Pattern 5 IF NOT EXISTS; comment states the write/clear contract and "a timestamp, never a coordinate"); re-issues the
  rail3_joined_at comment (W292 widens it: refreshed by a rejoin AFTER a departure). **DEPLOY ORDER — stronger than
  W288: three paths name the column (fetchLastKnown SELECT, RosterScreen SELECT, broadcastDeparture UPDATE). Without
  it on staging the whole last-known fleet fallback errors, the roster falls to the W289 cache, and the departure UPDATE
  fails atomically (PGRST204) so last_* is NOT nulled either → the D87 phantom returns. Push to staging before the field
  build.** Held off the prod `db push --linked` pipeline (W259).
- LLD — the mark is written ONLY by a TRUE departure: `broadcastDeparture` adds `departed_at: now` to the SAME own-row
  UPDATE that nulls last_* (one statement → land or fail together); the W287 ride-end teardown (`clearLastKnown:false`)
  skips the branch, so a Saved ride never marks anyone departed (R3-70). `departed_sent` evidence carries `departedAt`.
- LLD — rejoin = fresh join (R3-68): new `markRail3Rejoined()` clears `departed_at` and refreshes `rail3_joined_at` in
  one statement guarded on `departed_at IS NOT NULL` (a plain re-open still never moves the W288 first-open stamp; a
  second call matches 0 rows). The join effect selects `departed_at` and routes: departed → rejoin; else NULL stamp →
  markRail3Joined; else nothing. `markRail3Joined` is unchanged (AdHocCreator + the W288 RLS test depend on its shape).
- LLD — pure `lib/fleetCompose.ts` (erasable TS, `import type` only, deriveRenderState INJECTED like beaconLogic's
  stateFor): `composeFleet({pings,lastKnown,roster,departed,nowMs,deriveState}) → {fleet, unknownLiveRiderIds,
  departedSuppressed}` is the W262/W270 inline join lifted verbatim + ONE rule; `pingBeatsDeparture(ts, mark) =
  !mark || ts > mark.atMs`; `lastKnownFromRows(rows, seenAtMs)` splits a fetch into seeds vs marks (a departed row is
  NEVER a seed even if a late persistLastKnown write left coordinates on it — the whole point of the durable mark);
  `mergeDepartedMarks(fetched, local, fetchStartedAtMs)` = fetch authoritative EXCEPT a broadcast mark learned after the
  fetch started (closes the pre-existing D87 race where a slow fetch re-materialised a just-departed rider; also lets a
  rejoin drop a stale local mark).
- **THE RULE, precisely:** departure beats SEED unconditionally; it beats a LIVE ping only when the ping's `ts` ≤ the
  mark; it never beats a REJOIN (whose first ping is newer by construction). Both instants are the SAME sender device's
  clock — `ts` is that device's Date.now()/fix.ts, `departed_at` was written by it as `new Date().toISOString()`, the
  depart broadcast carries its `Date.now()` as `payload.ts` (the receiver stores it as `atMs`). Receiver clock is used
  only for `seenAtMs` vs `fetchStartedAtMs` (receiver vs receiver). Clock caveat: the same-account-on-two-devices
  collision has two clocks — skew suppresses the second device for at most |skew| + one ping interval, then monotonic
  `ts` wins; the rejoin clears the server mark on the next fetch anyway. Documented, not engineered around.
- useFleetPositions wiring: `departed` state beside `lastKnown`; fetch selects `departed_at`, logs `departed` count
  beside `usable` (W271 meaning kept: rows that CAN render); `departed_recv` records `{atMs: payload.ts, seenAtMs}`
  (+ `hadTs` evidence) and still drops pings/lastKnown; the render AND the `fleet_compose` log both run `composeFleet`
  (one rule, one place — the log used to hand-mirror the loop and would have disagreed with the map once the departed
  rule existed); payload gains `departed` + `suppressed` id lists (ids only, never coordinates). `onUnknownRider` fires
  once per render when any unknown live id exists (was once per id; debounced 10 s downstream → equivalent).
  'departed' is NOT a TacticalState (A3); deriveRenderState untouched; FleetParticipant gains no field.
- Roster: `ParticipationState` gains `'departed'`; precedence no-account → roster_only (a guest can never depart —
  broadcastDeparture writes only under `uid === riderId`), then departedAt → departed, then the W288 rule; label
  **'Left ride'** (a deliberate act — not the Dark/stale/lost vocabulary; R3-65 "left ≠ lost at a glance"). RosterScreen
  selects `departed_at`, chip gets its own muted slate-blue (not roster-only grey, not tracked light, not the map's
  dark/dormant palette); `rowVisibleTo`/phone/Call untouched → departed rows are RETAINED with details available to
  Captain/SAG (R3-70: never a deletion). W289 cache `CachedRow` gains `departed_at` coerced to null when missing, **no
  `v` bump**: a pre-W292 slot coerces to "nobody departed" (exactly what its writer could see), whereas a bump would read
  every existing slot as empty and strand an offline rider who upgraded between loads (§9.2 correction #2);
  `hasCoordinateKeys` unaffected (not a coordinate key).
- Navigation-away audit (item 6): beforeRemove fires on back chip, hardware back/gesture, the W287 auto-leave
  (useRideEndWatch) and End Ride (RideControls); on both ride-end paths `endedRef.current = true` is set in the SAME
  synchronous continuation as the goBack() that fires the listener (no await between) → `clearLastKnown:false` by
  construction. The D77 account-swap remount is a React unmount, not a nav pop → no false fire; sign-out departs via the
  AuthContext holder (a true departure → gets the mark for free). ONE change: on a ride-end teardown beforeRemove now
  also clears the IN-MEMORY holder (`clearActiveRide()`), so a later sign-out cannot "depart" a Saved ride (which would
  null last_* — a pre-existing W287 residue — and, from W292, stamp departed_at on it). Mid-ride the in-memory holder
  still survives the unmount (D87: sign-out from Home departs the live ride).
- Writer-side guard decision: NONE added — viewer-side exclusion is sufficient. persistLastKnown's writers die with the
  engine effect cleanup microseconds after beforeRemove (one in-flight request at most); the headless path is gated on the
  durable holder, which is cleared BEFORE the departure is issued; `ParticipantSelfPatch` has no `departed_at` key so a
  late write can never clear the mark; `lastKnownFromRows` ignores coordinates on a departed row by construction. The
  residue (a stale coordinate on a departed row until the T+4h purge) is one overwritten row, within A4. A writer-side
  guard would need cross-module "I have departed" state reset on rejoin — the mount-time-snapshot class D77 fixed.
- D87 (Stride id 5376) residue closed BY CODE: durable mark (a later viewer tells departed from never-pinged), the roster
  marks departed, the fetch race, the late-write re-seed. "Fixed means built AND validated" → **FIELD RUN: pending** on
  the batched staging build (rider leaves while the Captain is pocketed; Dark rider side by side; rejoin → one entry, no
  ghost). D87 is closed in Stride only on that evidence.
- Review round 1 (stride:task-reviewer, 2 important + 1 minor; both code findings taken, recursion check nil/passed):
  (a) IMPORTANT — leave-then-quick-rejoin ordering gap: the beforeRemove departure is fire-and-forget and lands
  `departed_at` only after broadcast + getSession + UPDATE, while a quick re-open's join effect SELECTs on mount; a NULL
  read there would skip the rejoin branch and the mark would then land on a PRESENT rider with nothing to clear it
  (roster 'Left ride' for a live rider; peers drop them instead of rendering Dark — exactly the left-vs-lost confusion
  R3-65 targets). Fix: `broadcastDeparture` registers its in-flight promise per ride (module-level, outlives the screen,
  like the D77 caches); the join effect `await awaitPendingDeparture(rideId)` (bounded 3 s, never rejects, resolves
  immediately when nothing is pending) before its SELECT. (b) MINOR — `mergeDepartedMarks` now keeps a broadcast mark
  seen within `DEPARTED_MERGE_GRACE_MS` (5 s) BEFORE the fetch started too: the depart broadcast precedes the departing
  device's UPDATE, so a mark that arrived just before our fetch can still precede the row write our SELECT read; a rejoin
  is unaffected (fetch says present + pingBeatsDeparture renders newer pings). (c) IMPORTANT, acceptance — criterion 32
  "closed by on-device evidence" is NOT met until the field run; recorded, not a code defect; the ticket stays
  in_progress (this is the sprint's "Fixed means built AND validated" gate).
- Residue: W291's `commandState(rows, departedIds)` still has no caller (W290/B2 consumer); `useRideRoster` does not
  select `departed_at` (not needed: departed riders are not in the fleet, so RiderBottomSheet is unaffected).
- Tests: NEW tests/fleetCompose.test.mjs (10: regression with no marks, >= tie, seed suppressed, rejoin renders live,
  older/equal ping suppressed, rule table, no ladder entry, fetch split incl. late-write + garbage date, merge);
  rosterLogic +1 (precedence; label 'Left ride' in the neutral loop); rosterCache +1 (legacy slot → null marks, marked row
  round-trips, v:2 rejected); rlsIsolation +1 stack test (own-row departure shape 1 row; another member's row 0 rows;
  rejoin clears once, second call 0 rows). `npm test` 163 / 161 (the 2 "fails" = the stack-gated files, no local Docker —
  identical on base); `npm run typecheck` = 2 pre-existing deepLinkAuth errors.

## W290 — Breadcrumb honesty: Captain-departure cue, stopped trace, visible capture gaps (slate 9 / slate 10 / item 17 / C1; R3-72) (2026-10-03)

- Pre-flight vs code (rail3-integration b87de6f): breadcrumbTrail.ts had only capTrail + appendTrailPoint over a flat
  LatLng[], NO test imported it, and it cannot be imported under node (bare './geo'); rail3_breadcrumb.path is a flat
  unconstrained jsonb LatLng[] and the leader's 60 s upsert wrote the WHOLE session path → rejoin truncation confirmed;
  the reader adopted on element count and ignored ping ts; one Polyline. No admin/web consumer of `path`. The only
  route source is `rides.gpx_path` (a storage file consumed by admin only).
- **jsonb shape decision: FLAT array + break sentinel `{brk:1}`** (no migration — column unconstrained). Not an array of
  segments: a sentinel appears only on a ride where a gap was actually captured, so pre-W290 installs are exposed only
  on those rides, whereas a segments shape changes the top-level type on EVERY write. The sentinel carries nothing else
  (no identity, no timestamp — club artifact, purge-exempt). Old-build exposure: a pre-W290 reader maps a sentinel to
  `{latitude: undefined}` on one Polyline, on rides whose leader runs W290 AND rejoined / had a ≥ Dark-threshold gap —
  the field app is the staging preview APK: **update all handsets before the field run**. The new reader's
  `normalisePath` is defensive, so the exposure is one-directional.
- **Pure `lib/breadcrumbSegments.ts`** (erasable TS, `import type { LatLng }` only, distance INJECTED like fleetCompose /
  beaconLogic; `capTrail` + `BREADCRUMB_MAX_POINTS` MOVED here, re-exported by breadcrumbTrail.ts — no `.ts`-extension
  imports, tsconfig has no allowImportingTsExtensions): `normalisePath` (garbage/old shapes tolerated; consecutive breaks
  collapse; no leading/trailing break), `pointCount` (sentinels excluded), `splitSegments` (never joins across a break),
  `appendBreak` (idempotent — same ref on empty or after a break), `capSegments` (per segment, breaks preserved),
  `appendTipPoint` (decimated; appends unconditionally right after a break; never reads the sentinel as a point),
  `mergePriorAndSession` (prior ++ [break] ++ session; prior never removed/reordered; empties pass by reference),
  `adoptIfLonger` (W234 rule on POINT count; ties adopt — the table is authoritative on segmentation), `isGapBreak`,
  `deriveBreadcrumbLiveness` ('departed' | 'stale' | 'live' — a LIVENESS, not a TacticalState, A3).
- **Writer rule (honest, cause-agnostic):** the table path is the concatenation of capture SESSIONS separated by breaks;
  a break is appended on engine-effect (re)start iff the fetched prior path is non-empty — regardless of cause (Leave
  Ride, D77 remount, backgroundReady flip: a remount without a real gap yields a zero-length break that renders as a
  continuous line); a within-session fix gap ≥ `thresholds.darkMinutes` (fix.ts vs fix.ts) is also a break; consecutive
  breaks collapse; the path never starts/ends with a break; prior elements are never removed or reordered. The seed fetch
  starts lazily on the first fix where the leader gate passes (ref, not dep — D80/D91); **writes are HELD until the seed
  resolves** (`prior === null`), FAIL CLOSED on a fetch error with a 10 s retry, and a late seed after the effect re-ran
  is discarded (`cancelled`). `session` keeps accumulating while held, so nothing is lost; a leader who departs before
  the first upsert gets no leading break. `breadcrumb_upsert` gains `segs` + `priorPts`; new `fetch_result` target
  `breadcrumb_seed`. Accepted: per-segment cap of 1500 means N segments can exceed 1500 points total (bounded by
  segment count, a few per ride).
- **Reader rule:** second `channel.on(DEPARTED_EVENT)` filtered to the LEADER (a non-leader Captain leaving — W291
  allows any Captain to end a ride — is not Captain-departure news) and ignoring `rideEnd` payloads (W287's ride-end
  teardown still broadcasts 'depart'; `broadcastDeparture` now flags it `rideEnd: true` when `clearLastKnown === false`
  — useFleetPositions ignores the key, the marker drop is unchanged; sign-out = a true departure → cue). Resume: a leader
  `pos` ping extends the trail only if `pingBeatsDeparture(p.ts, mark)` (a pre-departure echo never extends a frozen
  trail — the handler used to ignore `p.ts`); on resume the reader inserts a LOCAL break so the returned tip is not
  joined to the frozen tail before the writer's next table shape lands (the next fetch replaces local on point count ≥);
  a passive gap ≥ Dark threshold between leader pings is also a local break. Catch-up: `fetchLeaderDeparture` reads the
  leader's W292 `departed_at` beside `fetchRoute` (open, leader change, resume), merged with the live mark via
  `mergeDepartedMarks` (fleetCompose) — a viewer who missed the broadcast still gets the cue; a rejoin's cleared column
  drops a stale local mark. New `fetch_result` target `leaderDeparture`; `app_state_change` events `breadcrumb_stopped`
  {source: broadcast | departed_at} / `breadcrumb_resumed` (ids/counts only).
- **Passive-loss rule (acceptance line 3, "the Captain's device stops producing the trace"):** liveness = 'stale' when
  no leader ping within `thresholds.darkMinutes` (or never heard from) — the SAME constant that turns the Captain's
  MARKER Dark (`deriveRenderState`), so the breadcrumb is exactly as live as the marker; re-derived on a 15 s tick.
  Styled stopped, NO cue (the cue is Captain-departure news only).
- **Renderer:** one `Polyline` per segment (`bc-${i}` keys — segments only append or are replaced whole; per-segment
  memoised coords); stopped = `lineDashPattern [14,10]` + dimmed `#4F46E580` — the dash prop exists in react-native-maps
  1.18.0 for Android but its rendering is DEVICE-UNVERIFIED, the dim is the fallback that cannot fail. Cue banner
  "Captain has left the ride / Their trail is frozen where they left it." (**placeholder copy — Voice & Tone pending**),
  shown while `leaderDeparted` and the ride is not 'saved', dismissable per departure instant (a later departure
  re-shows it), auto-clears when the Captain's pings resume. The W278 toggle (`showBreadcrumb`) is untouched.
- **Feature 6 dependency limit (route overlay NOT built):** `rides.gpx_path` is a storage file with no mobile consumer,
  no GPX/XML parser on Hermes (no DOMParser) and unverified storage RLS for riders — a "minimal fallback" is three
  unverified subsystems. Deliverable = cue + frozen stopped breadcrumb, which the ticket names as the no-route behaviour.
  Recorded as a Feature 6 dependency, not a Pillar change.
- Review round 1 (stride:task-reviewer: APPROVED 11/11, 1 minor — taken): the throttled upsert was never FLUSHED on
  the engine-effect cleanup, so Leave Ride could lose up to one 60 s window of the leader's tail (the stored gap
  started earlier than the real departure) and a D77/backgroundReady remount could seed from a path an in-flight
  upsert was about to replace (the next write momentarily shorter than the table). Fix: breadcrumb writes are
  serialised PER RIDE at module level (`inFlightBreadcrumbWrites`, the awaitPendingDeparture precedent); `upsertPath`
  is the one writer (queued behind the previous write, never rejects); the cleanup flushes the dirty tail ignoring the
  throttle (`reason: 'flush'` in the sink); `seedPrior` waits for any in-flight write before its SELECT. Throttle writes
  are skipped when nothing new was captured (`dirty`).
- Residue: W291's `commandState(rows, departedIds)` still has no caller; useBreadcrumb's channel effect still binds
  without cleanup (pre-existing; a second handler keeps parity, not fixed in scope).
- Tests: NEW tests/breadcrumbSegments.test.mjs (11: sentinel shape, normalise, split/count, idempotent break, cap moved
  unchanged, per-segment cap keeps breaks, tip append after a break with no synthesised point, merge never truncates +
  empties by reference + one break, adopt on point count, gap boundary, liveness table incl. tenant override).
  `npm test` 174 / 172 (the 2 "fails" = the stack-gated files, no local Docker — identical on base); `npm run typecheck`
  = 2 pre-existing deepLinkAuth errors.
- "Fixed means built AND validated" → **FIELD RUN: pending** (leader Leave Ride mid-ride → viewers see the cue + dashed
  frozen trace; rejoin after 300 m → ONE breadcrumb, visible gap, no straight line; leader pocketed > Dark → dashed, no
  cue; non-leader Captain leaves → no cue; End Ride → no cue; Management API: one row, earlier segments preserved,
  `{brk:1}` present, coordinates only).

## W293 — 'dormant' naming collision: UI state → 'sleeping', engine idle → 'stationary' (item 2) (2026-10-04)

- Pre-flight vs code (rail3-integration 3e1cb05): UI 'dormant' lived in riderState.ts (union + sticky branch), roleVisibility.ts
  (TacticalState), RiderMarker STATE_STYLE, backgroundLocation sendDormantPing (wire `state: 'dormant'`, sink event
  'dormant_sent'), useFleetPositions (import, handoff `branch: 'dormant'`, comments); ENGINE 'dormant' was comments only
  (bgGeo.ts nudge rationale, measure.ts bg_nudge). tests/riderState.test.mjs had NO Sleeping case (the ticket's "update
  sticky-Sleeping tests" = ADD them). admin/src, supabase/ and tools/ have zero hits → web Race Control does not consume
  the state and rail3_sidecar_correlate.py does not filter on it (noted, no change).
- Rename, no behaviour change: `RiderTacticalState` / `TacticalState` member 'dormant' → **'sleeping'**; the sticky branch
  in deriveRenderState; STATE_STYLE key (SLEEP_VIOLET #8B5CF6, opacity 0.85 UNCHANGED); `sendDormantPing` →
  `sendSleepingPing`, wire value 'sleeping', sink event 'sleeping_sent' (historical sink rows keep 'dormant_sent');
  handoff `branch: 'sleeping'`; engine comments now say "stationary (motion detection idle)". Thresholds, colours and the
  ladder are untouched (tested). UX label copy untouched (SD-013 deferred).
- **One-release wire compatibility (recorded here per AC 3):** `normaliseReportedState()` in riderState.ts maps the legacy
  wire value to 'sleeping' at the ONE inbound ping-state entry (the POSITION handler in useFleetPositions; PositionPayload
  is typed as the normalised state, the raw payload is widened to `unknown` for the cast). The legacy literal lives in
  exactly one constant (`LEGACY_SLEEPING_WIRE_VALUE`) beside a deprecation comment — REMOVE both in the release after this
  one ships. Exposure the shim does NOT cover: a receiver on the PREVIOUS build has no STATE_STYLE for 'sleeping'; RiderMarker
  now falls back to the active style for an unknown wire state (`?? STATE_STYLE.active`) so the NEW build never crashes on
  a newer sender, but an OLD receiver would have thrown on `style.fill` — bounded by the same rule W290 already imposes:
  all handsets on the new build before the field run.
- Review round 1 (stride:task-reviewer: APPROVED 4/4; 1 minor pattern — taken): the sender's wire literal went through
  restBroadcast's `Record<string, unknown>` payload, so tsc did not link it to the receiver's union; it is now
  `'sleeping' satisfies RiderTacticalState` (type-only import, no runtime cycle) with a keep-in-sync note on both sides.
- `grep -rn dormant mobile/src` after the change: only `LEGACY_SLEEPING_WIRE_VALUE = 'dormant'`, its deprecation comment, and
  "was 'dormant'" rename notes remain (no identifier, type member, wire value or log string).
- Tests: riderState +3 (Sleeping sticky through staleness / null still Dark / reopen clears; legacy mapping table + mapped
  value behaves as Sleeping; Dark non-regression). `npm test` 177 / 175 (the 2 "fails" = stack-gated files, no local
  Docker — identical on base); `npm run typecheck` = 2 pre-existing deepLinkAuth errors.
- "Fixed means built AND validated" → FIELD RUN: pending (two devices, one on the previous build: rider without background
  permission pockets the phone → both viewers render the calm violet Sleeping, no Dark escalation; old build interoperates
  via the receive shim on the new one).

## W285 — R3-40 self-health overlay: binary badge, two operator clocks, unlock-and-focus prompt (A3, slate 4, item 22) (2026-10-04)

- Pre-flight vs code (rail3-integration 76b13e8): the config plumbing was already most of the way there — `rail3_operator_config`
  carries nullable `startup_ceiling_s` / `steady_state_threshold_s` (W284 reserved them; both platform rows are seeded NULL)
  and telemetry.ts `loadOperatorConfig()` selects them into `OperatorConfig` with `getCachedOperatorConfig()`;
  `'warning_fired'` was already a TelemetryCounterKind with no dedupe; advisoryPolicy already takes
  `selfHealthPromptActive` and RideMapScreen passed the W280 stub `() => false`; the engine effect in useFleetPositions
  already has the five startBgGeo callbacks (fix / motion / heartbeat / first-fix / engine-event) but exported no fix or
  engine-start getter; the own position is the OS blue dot (no child), suppressed during an own SOS by the beacon marker;
  react-native-map-clustering counts every Marker child whose `cluster` prop !== false as a point.
- **LLD — four pieces, no engine dep change (D91):** (1) pure module-level store `lib/selfHealthSignals.ts`
  ({engineStartedAtMs, lastFixAtMs, lastEngineSignalAtMs, engineMoving, engineDied, fixesSinceStart}; activeRide /
  useResume-singleton pattern) fed by one-line `note*()` calls at the head of each startBgGeo callback and reset in the
  effect cleanup — `git diff` of useFleetPositions is insertions only, deps line byte-identical; (2) pure clocks
  `lib/selfHealth.ts` (`evaluateSelfHealth`, `nextEpisode`, `STARTUP_MARGIN_S`); (3) `hooks/useSelfHealth.ts` — 5 s tick +
  store subscription, React state only on a verdict change, `warning_fired` once per episode, the unlock prompt via its own
  `useResume` consumer `'self_health'` (lifecycle.ts union); plus the MODULE-LEVEL `isSelfHealthPromptActiveNow()` for the
  Saver watcher; (4) `components/SelfHealthBadge.tsx` rendered in RideMapScreen only while not reaching.
- **The rules (first match wins):** no usable config (either value null / ≤ 0; the iOS row by ruling; Android until W279's
  values are populated) → INERT, never not-reaching · engine never started → INERT (see deviation) · `engine_died` →
  NOT reaching at once in either phase ("service termination detectable while the process lives" IS the failure; cleared
  only by the next engine_started) · no fix since engine start → STARTUP: reaching inside `ceiling + margin`, not reaching
  at/after (R3-43 window silence; no stationary exemption — D90 forces moving at start, a stationary engine in startup IS
  the Saver-at-start failure) · STEADY: reaching while the last fix is fresher than the threshold; else the stationary
  exemption applies ONLY while the engine is ALIVE (reported stationary AND any engine signal — fix, motion change,
  heartbeat — within the threshold; a stationary engine heartbeats every 60 s, so one silent for a whole threshold is dead,
  not parked — closes the R3-48 hole where a dead FGS whose last word was "stationary" would be exempt forever) · else
  not reaching. Boundaries inclusive on the failing side. **No tenant threshold is reachable from this path (item 22).**
- **The stated margin:** `STARTUP_MARGIN_S = 30` is OURS — it covers the 5 s evaluation tick, the start()-resolve →
  engine_started receipt gap and Activity-Recognition latency after `changePace(true)`; small against a multi-minute
  ceiling. The ceiling and the steady threshold come ONLY from `rail3_operator_config`, populated from the Ledger-confirmed
  wTBD2 brief (W279) — never hardcoded. Assumption for W279's value pick: steady threshold > the 60 s heartbeat interval,
  or the liveness check flaps.
- **Startup clock restarts on EVERY engine_started** (a heartbeat_reassert is a fresh BG.start(), same acquisition window;
  and it is what clears `engineDied` after a successful self-heal so the badge cannot stick — silence follows repair).
  The W287 heartbeat ride-end teardown calls stopBgGeo() directly (not via the effect cleanup), so the hook treats
  `isEngineSessionActive() === false` as inert.
- **Badge (D-G33-A3-01, chosen values):** `HEALTH_INK #111111` + `HEALTH_RING #FFFFFF` 2 dp, **16 dp** (half the 26 dp dot
  rounded UP to the legibility floor), centre offset **(+12, −12) dp = 1:30 o'clock**, 17 dp radial → non-concentric with
  the dot (r 13) and the 44 dp beacon ring; `zIndex 10` (above the own-beacon marker, which sets none); non-flat Marker →
  screen-anchored; no animation; no useTheme (SOS_RED pattern). Colour rationale: distinct from rider green / SOS red /
  sleep violet / beacon amber / Dark grey / cluster red / OS blue, highest sunlight contrast, and no ladder swatch is black so
  it cannot read as a fifth state. `cluster={false}` is LOAD-BEARING (the own-beacon marker sits at the identical
  coordinate — without it a Captain/SAG viewer's clustering would collapse the two into a red "2"). The badge carries NO
  position of its own: `coordinate = myCoords`, the same value feeding the OS dot / own-beacon marker (D79 one-self-dot);
  rendered during an own SOS too. "Suppressed while clustered" is vacuous on the normal path (the OS dot is SDK-drawn and
  never clusters); residual edge: during an own SOS the beacon marker may cluster with a neighbour while the badge stays.
- **Prompt:** `Alert` at resume (after the 1.2 s debounce — i.e. after useFleetPositions' resume nudge has had its chance,
  so a self-heal inside that window is silent by construction), only while the condition persists AND the app is active;
  re-issued on each unlock while it persists (R3-48 "no unrepaired failure stays silent" — a persistence gate, not a once
  gate); never stacked (`promptOpenRef`); never on repair; not on the 'stale' source (a channel-liveness sweep, not a
  focus event). Copy is a **placeholder — Voice & Tone pending**: "Your position isn't reaching the group / Vechelon hasn't
  had a GPS fix for a while, so your Captain can't see where you are. Keep Vechelon open and on screen for a moment so
  tracking can recover. If this keeps happening, check that Location is on and Battery Saver is off." [OK | Open settings].
  Advisory only: nothing here calls start/stop/nudge, gates join or blocks recovery (R3-49).
- **§5.1 collision:** RideMapScreen passes `isSelfHealthPromptActiveNow` (module function, synchronous: store + config cache
  + engine-session flag + clock, no React state) to the Saver watcher — its `[backgroundReady]` deps are untouched (one
  subscription per ride). The Saver watcher reads it at the AppState 'active' edge, ~1.2 s BEFORE our debounced prompt, so
  the gate gets the right answer; a self-heal inside those 1.2 s costs one missed Saver advisory (re-arms next lock).
- **Deviation (recorded): permission-denied / never-started is INERT**, not "not-reaching after the ceiling with a Settings
  prompt" as the ticket's edge case suggested. With `backgroundReady = false` the engine effect never runs, no engine
  exists, and the app never claimed background tracking — R3-40 is gated on "the app's state says tracking should be
  active", which is false; that rider is already told at join with a Settings link and the fleet sees them Sleeping
  (violet), not Dark. A `'no_background_permission'` reason would fire for a rider who deliberately declined, every ride,
  with no clock to bound it.
- `warning_fired` payload `{phase, reason, threshold_s, since_s, fixes_seen}` — durations/counts only; `fixes_seen` is the
  F-7 observation W284 asked for (engine produced then stopped vs never produced). Exactly one per episode by construction
  (`nextEpisode`); repair emits nothing.
- Residues: a carry-over fix after a warm restart counts by receipt clock (BgFix has no SDK timestamp) — bounded by the
  steady threshold instead of the ceiling; the badge can appear up to 5 s after the exact boundary (`since_s` records the
  real value); a start() rejection emits no engine_started → inert (F-7 `never_engaged` territory, not a clock).
- Tests: NEW tests/selfHealth.test.mjs (7: inert matrix across 0/1 h/24 h, startup boundaries + margin override + no
  stationary exemption, predating fix, steady boundary, stationary alive/dead/unknown, engine_died both phases, episode
  table), NEW tests/selfHealthSignals.test.mjs (5), advisoryPolicy +1 (the LIVE verdict drives the §5.1 gate). `npm test`
  190 / 188 (the 2 "fails" = stack-gated files, no local Docker — identical on base); `npm run typecheck` = 2 pre-existing
  deepLinkAuth errors.
- **Review round 1** (stride:task-reviewer: 1 critical + 2 important + 1 minor; the run was cut off by a usage limit
  after writing its block/report files, which are complete — 28 criteria):
  (a) CRITICAL, fixed — "one position, ever": the badge was anchored to `myCoords`, which is frozen at the last ENGINE fix
  exactly while the badge shows, but the OS blue dot is drawn LIVE by the Maps SDK — a moving rider would have seen a frozen
  '!' beside their moving dot (a second self position, D79). The earlier note above that myCoords "feeds the OS dot" was
  WRONG (the OS dot is SDK-drawn). Fix: MapView `onUserLocationChange` → the OS dot's own coordinate, memory-only (never
  stored, broadcast or logged), held in a ref and copied into state ONLY while the badge shows (no re-render on every OS
  tick for a healthy ride); the badge rides that coordinate, and the red beacon marker's myCoords during an own SOS (OS dot
  suppressed then); if the OS has no location either, myCoords is the only self glyph. Verification step 2 must be run
  WHILE MOVING, or it cannot see this class of defect.
  (b) IMPORTANT, fixed — criterion 6: a `start()` rejection (BG.ready/start throwing inside the voided startBgGeo) emitted
  no engine_started and read as "never started" → inert forever, though backgroundReady was true and the rider expected
  tracking. Fix: `noteEngineIntent()` at the head of the engine effect (after its early return, insertion only, deps
  untouched); with intent but no engine_started the startup clock runs from the intent and fails as `'never_engaged'`.
  Permission-denied stays inert (the effect never runs, no intent). A session that started and then ended (W287 direct
  teardown) still reads inert.
  (c) IMPORTANT (criterion 24) — same root cause as (a), fixed with it.
  (d) MINOR, recorded — security consideration 3 ("fail closed to committed defaults, never to no warning") cannot hold
  while pitfall 1 does: there ARE no committed defaults (wTBD2 pending; unmeasured numbers never enter the app), so a NULL
  row / first-load failure is inert. What holds now: telemetry.ts keeps the previous cache on a later fetch failure, so a
  transient error after a successful load never regresses to inert. Once W279's values are Ledger-confirmed, whether they
  ALSO ship as committed first-load fallbacks is a Decision Brief question for the Brain, not a Hands change.
- **Review round 2** (1 important + 1 minor; both r1 code fixes verified): the badge still fell back to `myCoords` when no OS
  location had arrived yet (e.g. a remount mid-episode) — a stale self display, since myCoords is frozen while the badge
  shows — and rendered nothing during an own SOS with myCoords null while the OS dot WAS shown. Fixed AFTER the two-round
  cap without a third round (a mechanical change): the anchor now mirrors `showsUserLocation` exactly — `myBeacon &&
  myCoords ? myCoords : osCoords`, no fallback; no OS location → no badge (the prompt still covers the rider). The minor
  (security consideration 3 vs pitfall 1) stays recorded above for the Brain.
- **STATUS: built, INERT until populated.** This ticket is NOT done until the Android row carries W279's confirmed values and
  the overlay is validated on-device. Operator SQL (service_role, after the wTBD2 brief is Ledger-confirmed):
  `UPDATE public.rail3_operator_config SET startup_ceiling_s = <wTBD2 ceiling>, steady_state_threshold_s = <wTBD2 steady>,
  updated_at = now() WHERE platform = 'android';` (iOS row stays NULL by ruling). **FIELD RUN: _pending_** — badge appears
  after ceiling + margin with the FGS force-stopped from Settings while the app stays open; next unlock shows the prompt;
  recovery clears the badge silently with no message; join with Saver ON → no badge/prompt inside the window, Saver advisory
  alone while healthy, suppressed when self-health fires; 6+ min stationary → no warning; exactly one `warning_fired` row per
  episode in rail3_telemetry_events.

## [2026-11-14 13:15] — Pillar V Amendment: SD-011 beacon ride-end close (D81)
Action: Initiated and approved Amendment for Pillar IV Ledger §1 SD-011
Files Modified: productdocuments/rail3/pillar_v_amendment_sd011-beacon-ride-end-close_2026-11-14.md (uncommitted, main checkout), productdocuments/rail3/vechelon_rail3_pillar_4_ledger_v1_1_3.md (PROPOSED amendment row), supabase/migrations/20261114000000_d81_close_beacons_on_ride_end.sql
Libraries Installed: None
Deviation from HLD: See pillar_v_amendment_sd011-beacon-ride-end-close_2026-11-14.md
Notes: Strategic Re-engagement with The Brain required to enshrine the amended SD-011 text. Known deferred side effect: W299 deletion NULLs beacon_cancelled_by on a deleted user's cancels.

## [2026-11-15 17:40] — Pillar V Amendment: D100 retention purge (retroactive)
Action: Initiated and approved a retroactive Amendment for D100, owed under Ledger v1.2.0 §14 item 24 (process finding F-17)
Files Modified: productdocuments/rail3/pillar_v_amendment_d100-retention-purge_2026-11-15.md
Libraries Installed: None
Deviation from HLD: See pillar_v_amendment_d100-retention-purge_2026-11-15.md. D100 (20261109010000) shipped four departures with no amendment: the 24-hour ride sweep, 30-day beacon retention, breadcrumb deletion, and clearing the per-ride phone copy.
Notes: No code change and no Ledger row (item 24 already records it). The first three departures were ruled at the Brain session of 2026-11-14/15 (Ledger §16.2); the rework stays out of Sprint 2 (§14 items 27, 28, 35). Open for the Brain: write the per-ride phone rule into Pillar II §2 and reconcile R3-36 (§16.12 U-7).

## [2026-11-15 18:00] — W307: merge master into rail3-integration (Sprint 2 item 1)
Action: Merged origin/master (115 commits) into rail3-integration so one branch holds all 77 migrations in a single order (Ledger v1.2.0 §16.1 Gate A). Code only; nothing applied to any database.
Files Modified: merge commit. Conflicts resolved by hand in three files: `.github/workflows/rail3-ci.yml` (PR base filter is `[master, rail3-integration]`; the `W*` hold-stack filter is retired with the stack), `.github/workflows/web-build.yml` (master's Cloudflare version taken whole), `supabase/seed.sql` (both grant re-apply blocks kept: W284 telemetry tables and D97 `tenant_ai_secrets`).
Libraries Installed: None
Deviation from HLD: None
Notes: The merge changes no file under `mobile/`, so the mobile type-check result is unchanged by construction. Web production build passes on the merged tree; admin unit tests 67/67. No Docker on the workstation, so the "builds from empty" proof is the Rail 3 CI job on the pull request (local Supabase stack, all migrations).
Found, not fixed (Gate A work, W259 pitfall 2): migration `20260917000000_rail3_any_captain_end_ride.sql` says no RESTRICTIVE policy exists on `rides`. The D96 fix on master added `rides_tenant_scope_update` (RESTRICTIVE), now on this branch too. The Captain end-ride policy is AND-ed with it: a Captain who is neither an approved member nor an admin of the ride's club cannot end an active Rail 3 ride.
W307 review r1 follow-up (2026-11-15):
- From-empty proof: PR #161 check "Local Supabase + RLS isolation gate" (run 43771274909) PASSED on merge commit 4e1b609. It starts a local Supabase stack, applies all 77 migrations from empty, and runs the Rail 3 RLS isolation SQL, the W299 and D97 tests and the mobile DoD-12 isolation matrix. "Build admin/web portal + verify artifact" (run 43771274892) also PASSED.
- Manual portal exploration: NOT performed. This workstation has no browser that can render the built portal. Evidence is limited to the production build, the CI artifact check and the unit tests; a page-level check of the merged admin portal is still owed and belongs with the first staging deploy of this branch.
- Second cross-trunk contradiction, found, not fixed: `mobile/src/screens/RosterScreen.tsx:127` still embeds `accounts(name, phone)`, while D96 step B (`20261106000100`, now on this branch) drops `account_member_names_select`, the policy that made that embed readable to co-members. Non-admin crew get an empty embed and fall back to the participant row's own name and phone. The switch to the roster contacts functions is W313 (Sprint 2 item 8); staging already has the policy dropped.

## [2026-11-15 23:30] — W308: reconcile staging to the merged trunk, prove no drift (Sprint 2 items 1 and 2)
Action: Brought staging (`xybgtbybdhxuwqjfcfkc`) level with `rail3-integration` in place. No reset, no data change. Production (`drktcxggaizkbvqccfhp`) was not addressed by any command; the repo's CLI link stayed on production and was never used. Every staging command ran from a scratch copy of `supabase/` linked to staging with the access token (CLI 2.89.1, no database password), dry run first.
Files Modified: `supabase/migrations/20261115000000_w308_drop_rail3_sag_allowlist.sql`, `20261115010000_w308_participant_update_admin_branch.sql`, `20261115020000_w308_drop_profile_sync_trigger.sql`, `20261115030000_w308_rail3_breadcrumb_grants.sql` (new); `supabase/tests/schema_fingerprint.sql`, `supabase/tests/w308_app_data_paths.sql` (new); `supabase/tests/security/d96_role_simulation.sql`; `supabase/seed.sql`; `.github/workflows/rail3-ci.yml`; `supabase/staging/w214_sag_allowlist.sql` (removed).
Libraries Installed: None
Deviation from HLD: None. No Pillar text is departed from. One correction of fact for the Brain: Ledger v1.2.0 lists three staging-only objects; the schema comparison found three more differences (below).
Notes:
- **Applied to staging, in order:** (1) ledger repair only, nothing executed: `20260704000000_w251_pending_members` and `20260706000000_phone_normalization` marked applied (their objects were verified present first; re-running w251 would have dropped `pending_members` and its 9 rows). (2) `db push --include-all`: `20260625000000_w230_admin_member_contact` (adds one admin function), `20260702000000_participant_self_cancel_rsvp` (a rider may delete their own RSVP row), `20261115000000` (drops `rail3_sag_allowlist`, its trigger and function; the table held 0 rows), `20261115010000` (`ALTER POLICY`: same text staging already had), `20261115020000` and `20261115030000` (both change nothing on staging). (3) One statement batch outside a migration: `CREATE OR REPLACE` of `is_rail3_ride_captain`, `is_rail3_ride_participant`, `is_rail3_ride_leader`, copied verbatim from `20260718000000`. Staging held the same logic typed on one line by hand; this makes the stored text equal.
- **Found by the comparison, beyond the three known objects:** (a) the trunk created `trg_sync_account_to_participants`, which compares `rides.status` to enum values that do not exist and so fails every profile edit; staging had dropped it by hand on 2026-06-14 (Senior PM ruling). Now a migration. (b) `rail3_breadcrumb` on a trunk-built database granted ALL to anon and authenticated; staging had the intended SELECT/INSERT/UPDATE for authenticated only. Now a migration (REVOKE then GRANT). (c) the three helper bodies above.
- **Schema comparison result (final).** Trunk side: Rail 3 CI run 43773494183 on commit 746ef8b, a stack rebuilt from the 81 migrations with no seed, `supabase db dump` plus `schema_fingerprint.sql`. Staging side: the CLI's own `db dump --dry-run` script run with the workstation's pg_dump 17.11 (the CLI's dump needs Docker), plus the same fingerprint query through the Management API. Differences left: `rail3_hydrate_participant_identity()` and `rail3_hydrate_participant_identity_trg` with the function's three default grants (the recorded exception, dropped by W313 at the W317 cutover); extensions `pg_net` and `pg_graphql`, which the local stack enables by default and no migration creates; storage bucket `branding` (one object, `rs78.png`), which exists on staging only and is a data row, not schema. Everything else is identical: tables, columns, constraints, indexes, functions, triggers, policies, grants, default privileges, the 11 policies on `storage.objects` and `realtime.messages`, the cron job, and the 81 ledger versions.
- **Checks on staging after the apply:** row counts unchanged (46 auth users, 45 accounts, 3 clubs, 108 rides, 13 memberships, 547 participant rows, 9 pending members) and checksums of accounts and memberships unchanged. `supabase/tests/security/d96_role_simulation.sql`: 30/30 (rolled back), including new cases 10a to 10c for the club-admin branch. `supabase/tests/w308_app_data_paths.sql`: 10/10 (rolled back): a member reads their club and account, lists rides, joins a ride, stamps their row, reads the roster and cancels their RSVP.
- **Not verified:** nothing was run on a handset. The OTP sign-in email and the installed versionCode 4 app were not exercised; no object the sign-in path uses was changed (the auth schema is not touched by any of the six migrations). The merged admin portal pages were not rendered: the portal builds against staging's configuration, but the only browser on the workstation (Playwright's headless Chromium) cannot start without `libnspr4`, which needs a system package install. The page check owed from W307 is still owed. The W299 deletion function was not executed on staging; its text is identical to the trunk's and CI runs its test on a database with no allowlist table.
- **Also found, not fixed:** (1) `supabase/seed.sql` re-grants EXECUTE on every public function to anon and authenticated and re-revokes only a listed few; `get_completion_token_secret()`, `rail3_retention_purge()` and the D81 trigger functions are not on the list, so the CI gates run with looser grants than any hosted database. (2) The `gpx-routes` storage bucket that the D96 suite's case 25 reads exists on production only; no migration creates it, so a trunk-built database and staging have none. Both belong to Gate A.
- **Stride hooks:** claim and complete were sent from python urllib, because the repo's `.stride.md` hooks branch off `master` and open a pull request against `master`. Worktree `../vechelon-w308` and PR #163 (base `rail3-integration`) were made by hand.
- **Review:** two rounds of `stride:task-reviewer` with an explicit RLS recursion check (no recursion path: every helper in `participant_update_policy` is SECURITY DEFINER and no `rides` policy reads `ride_participants` under RLS). Round 1: 0 critical, 7 important (five were "staging apply still pending", one the seed-contaminated CI dump, fixed), 2 minor (both fixed). Round 2: all 7 acceptance criteria met; 1 important recorded, not fixable here: the handset check of the Play-installed versionCode 4 app (sign-in, ride list, join, roster) is owed to the Senior PM; 1 minor fixed after the round (a test comment in `w308_app_data_paths.sql`).
- **Handset check by the Senior PM (2026-11-15, evening, Play-installed versionCode 4 on staging, reviewer account):** signed in as `play-review@vechelon.ca`; opened ride "Ad Hoc Ride — Heron" in the Bikes and Beers Reviewer club; roster showed "Play Reviewer" as Captain, "you", "app tracked"; map rendered with the own-position dot at the right street; Captain ended the ride and it left the list. Staging confirms: joined stamp and position written by the app, ride `saved` with `actual_end` set, `auto_closed` false, no active ride left in the club. The ride itself was inserted by SQL at the Senior PM's request (reviewer as creator and Captain, empty QR code), so **creating a ride from the app and joining as a second rider were not exercised on a handset**.

## 2026-11-18 — W309 Denial suite T1 to T16 and the baseline before enforcement

- SCOPE: test code and CI only. No migration, no app code, no staging change in the build of
  the suite. New: `mobile/tests/denial/` (harness, layout seam, rules, runner, baseline, README),
  `qa_log.md` at the repo root (did not exist), two npm scripts, one Rail 3 CI step.
- LLD: a plain Node runner, not `node:test`. The suite has to report red rules without failing
  the build, and fail the build when a result differs from the recorded baseline in either
  direction. `baseline.json` is that record; each enforcement ticket flips its own cases.
- LLD: the channel layout and the rider roster path sit behind `layout.mjs`. Pillar II §2
  leaves the layout to the Hands, so the rules ask the seam which topics a role sends and
  receives on. W193, D94 and W313 edit that one file. The pre-W193 topic stays in the "every
  channel" list for good.
- LLD: users are created without a password and signed in with an admin-generated link token,
  so no password ever exists on a staging user. One sign-in per user; every subscription opens
  a fresh client because Realtime caches authorization per connection.
- LLD: a denial counts only when a control in the same case shows the message reached someone
  allowed, or the same write worked for someone allowed.
- FOUND while building: `createClient({ accessToken })` alone does not authenticate the realtime
  socket for a private channel in supabase-js 2.108; `realtime.setAuth(token)` is needed before
  the join. Without it every private join is refused and every denial passes for the wrong reason.
- CI: the suite runs after the seed-free rebuild, on the database the migrations alone produce.
  A diagnostic run on the seeded database gave the same results and was removed.
- FOUND while building: Realtime is unreachable for a short while after `supabase db reset`. The
  runner waits until a permitted user can join and receive, and a join that fails on transport
  makes its case an `error`, so an unreachable Realtime can never read as a denial.
- REVIEW r1 (`stride:task-reviewer`, 0 critical, 7 important, 5 minor), all addressed: cleanup
  no longer treats a failed read as "nothing left" and runs on Ctrl-C; every refused join has a
  permitted join beside it and a timeout is an error; non-receipt needs an accepted send and a
  live listener; T4.3 and T4.4 use a connection opened while the beacon was active; departed and
  never-opened participants added as senders and readers; a guest row added; T16 now restates
  the DoD-12 checks the local-only matrix makes (rides, rider_states, telemetry, unknown ride,
  cross-tenant send) with in-club controls.
- REVIEW r2 (0 critical, 2 important, 5 minor), all addressed: an interrupt now only raises a
  flag so the one verified cleanup runs (no sweep racing fixture creation); the Realtime
  readiness check takes its topics from `layout.mjs`; only the server's authorization refusal
  counts as a refused join; reads that fail for any reason but permission are errors.
- RESULT: 6 rules pass, 10 fail (18 cases green, 20 red). Per-rule table and findings: `qa_log.md`.
- CI: Realtime sometimes never answers again after `supabase db reset`; the step restarts the
  Realtime container before the suite, and the suite waits until a message is delivered.
- STAGING RUN (2026-11-18, approved by the Senior PM in session): `npm run denial:staging`
  against `xybgtbybdhxuwqjfcfkc`. Same 38 results as CI, zero test rows left (checked twice).
  No migration, policy or function was changed on staging.
- STRIDE HOOKS: claim and complete sent from python urllib, because the repo's `.stride.md`
  hooks branch off `master` and open a pull request against `master`. Worktree and PR #164
  (base `rail3-integration`) made by hand.
- NOT A PILLAR DEPARTURE: nothing here changes behaviour.

## 2026-11-18 — W310 Public web `ride:<id>` channel: found unused, removed

- EVERY SENDER AND SUBSCRIBER of the public `ride:<id>` channel (searched admin/src, mobile/src,
  worker, supabase/functions, and the unmerged W192 and w273-web-lastknown branches):
  - Subscriber: `admin/src/hooks/useRideRealtime.ts`, `supabase.channel('ride:<id>', { broadcast: { self: true } })`,
    no `private`. Listened for `beacon_fired` `{ participantId }`, `beacon_cancelled`
    `{ participantId }`, `location_update` `{ id, displayName, lastLat, lastLong, beaconActive }`.
  - Sender: `admin/src/lib/simulation.ts`, `location_update` with those five fields for mock riders.
  - Importers of either file: none, on any branch. Mobile, Worker and edge functions: no use.
- CHANGE: both files deleted. The store actions they called (`processLocationUpdate`,
  `runHeartbeat`, `addActiveBeacon`, `removeActiveBeacon`) are left in `useAppStore.ts`: the
  Dashboard reads `activeBeacons`, and trimming the store is not this ticket.
- PRODUCTION: the same files are on `master`, equally unused. Nothing was exposed. The deletion
  reaches production web when the trunk is promoted; it changes no behaviour there.
- T15: `T15.1` is now a source check (every `.channel(` call carries `private: true`; no `ride:`
  topic literal), proven to fail with the old hook restored. The wire probe became `T15.2`,
  advisory: it shows Realtime still relays public channels at the project level
  (`private_only` unset on staging and production). The runner reports advisory cases and
  never gates on them, including under `--strict`.
- REVIEW r1 (`stride:task-reviewer`: 0 critical, 2 important, 3 minor; all 5 criteria met), all
  addressed: the scan strips comments before looking for `private: true` (both call sites carry
  that phrase in a comment); it also checks the REST broadcast sender; a missing source
  directory is an error; Rail 3 CI now runs when `admin/src`, `worker` or `supabase/functions`
  change, so T15.1 guards a later Race Control merge; W190 named as a third Race Control branch.
- REVIEW r2: approved, all 5 criteria met, 2 latent minors in the scanner (block-comment strip
  not string-aware; REST check per file, not per message), both fixed after the verdict.
- NOT DONE HERE: setting `private_only` on either project (a project setting, the Senior PM's
  call). Web Race Control is not on the trunk, so the manual Race Control check has no target.
- BRIEF §8 ITEM 3: answered in `docs/rail3/sprint2/brief_section8_answers.md`.
- STRIDE HOOKS: claim and complete from python urllib; worktree and PR made by hand (hooks
  branch off `master`).

## 2026-11-18 — W314: Sprint 2 Voice & Tone copy list, handed to the Senior PM

- NEW `docs/rail3/sprint2/voice_tone_copy_list.md`, beside the Sprint 1 list (which is left
  untouched: the main checkout has uncommitted edits to it). Five parts: the in-app disclosure
  (row 1.3 blocks brief item 10), the reduced beacon bottom sheet a rider gets for another
  rider, messages a rider can now see when the server refuses, the Play-facing sentences that
  need new wording when the widened build ships, and the items carried from Sprint 1.
- Every row: current text, where it appears (file:line), and a proposed placeholder. Proposals
  are the Hands' wording; Voice & Tone decides. No app string, Play listing or Play form changed.
- FOUND WHILE LISTING: (1) the app prints raw server error text to riders in three places
  (`useBeacons.ts:338`, `:385`/`:450`, `RosterScreen.tsx:164`); after W311 that can include the
  guard's `permission_denied: ...` messages. Proposed rule: never show server text. (2)
  `docs/play/data_safety.md:29` says the beacon alert record stays after 30 days; Pillar II
  v1.2.0 §2 says the whole row is deleted 30 days after raise. Flagged in row 4.6, not changed.
- REVIEW r1 (`stride:task-reviewer`: 0 critical, 2 important, 2 minor; all 4 criteria met; every
  quoted text and file:line verified): added the two who-sees strings in `bgGeo.ts` (permission
  rationale and tracking notification); row 2.3's proposal no longer promises that a leader was
  alerted; the W311 insert refusal added (four messages, not three); the app-only limit of
  "everyone on the ride" stated and put to Voice & Tone.
- REVIEW r2 approved; r3 assessed the ticket's security consideration (wording must not promise
  narrower visibility than the server enforces) and failed rows 4.2 to 4.4 for leaving out club
  admins, who see beacons in Race Control. Those proposals now name the club's organisers, and
  question 1 puts the same point for the in-app rows.
- HANDOVER: given to the Senior PM in the session of 2026-11-18 with PR and file path; seven
  questions for the pass are at the foot of the list.

## 2026-11-18 — W311: beacon write guard (T10 to T12)

- MIGRATION `20261118000000_w311_beacon_write_guard.sql`:
  - `beacon_alerts_tenant_insert`: `rider_id = auth.uid()`, affiliated with `tenant_id`, and the
    ride belongs to `tenant_id` (new helper `rail3_ride_in_tenant`, SECURITY DEFINER, yes/no).
    The last clause closes the W309 finding that a member of another club could attach a row
    to this club's ride under their own club.
  - `beacon_alerts_tenant_update`: the beacon's own rider or the ride's Captain or SAG
    (`is_captain_or_support`), on both the old and the new row.
  - Trigger `trg_rail3_beacon_audit_guard` (API roles only): a beacon is inserted open; an
    update may change only `beacon_cancelled_at` and `beacon_cancelled_by`, from empty to set,
    both together, with the caller as the actor. Server writers (D81 ride-end close, late-beacon
    close, account deletion, retention purge) pass through.
- LLD: column comparison uses `to_jsonb(NEW) - cancel fields` against the same of OLD, so a
  column added later is guarded without touching the function. `ALTER POLICY`, not drop and
  create, so the table is never without a policy mid-migration.
- APP: no change. The app's raise and cancel already have the permitted shape
  (`useBeacons.ts`, `buildCancelPatch`), so versionCode 4 is unaffected.
- NOT CHANGED: who may read beacon rows (W193). A member not on the ride can still raise their
  own beacon on a club ride; the ticket and brief item 6 do not ask for a participant check.
- TESTS: baseline flips T10.1, T11.1 to T11.4 and T16.2 to green; T10.2 added.
- STAGING SETTING (W310 follow-up): Realtime `private_only` set on staging (Senior PM approved
  2026-11-18); `baseline.json` records T15.2 green for the staging target only.
- REVIEW r1 (`stride:task-reviewer`: 0 critical, 1 important, 2 minor; all 8 criteria met; no
  finding in the migration, recursion traced clean): a `mobile/node_modules` symlink had been
  committed by mistake (removed; `.gitignore` now also matches a link); T14.2 added for the one
  client path that depends on trigger order (a rider's raise after ride end); qa_log records CI
  results, not expectations.
- STAGING 2026-11-22 (Senior PM approved): applied to `xybgtbybdhxuwqjfcfkc` as a single file through
  the Management API, inside one transaction with its `schema_migrations` row, after a
  rolled-back trial. Not a bulk push: later Sprint 2 migrations are held off staging. The
  W311 cases pass on staging (see `qa_log.md`).

## 2026-11-18 — W312: `actor_deleted` reason on account deletion (T13)

- MIGRATION `20261118010000_w312_beacon_actor_deleted.sql`: the reason check constraint now
  allows `actor_deleted`; trigger `trg_rail3_beacon_actor_deleted` (BEFORE UPDATE OF
  `beacon_cancelled_by`) sets it when the server removes the actor from a closed beacon that has
  no reason. `ride_ended` rows are untouched.
- LLD: a trigger, not an edit to `delete_account_data`. The rule holds in the statement that
  blanks the actor, and the 280-line W299 function is not forked for one line. Consequence,
  accepted: any server update that removes an actor from a closed, reasonless row is marked
  `actor_deleted`, not only account deletion. The deletion function is the only such writer.
- TICKET CORRECTION: the ticket says the foreign key on `beacon_cancelled_by` is ON DELETE SET
  NULL. It is ON DELETE RESTRICT (schema migration and staging both); W299's function blanks
  the actor itself before deleting the account.
- SERVER-ONLY: the trigger returns at once for API roles. `delete_account_data` is SECURITY
  DEFINER and unchanged, caller check included.
- NO BACKFILL: staging has 0 closed rows with a blank actor and a blank reason (2026-11-18).
- TESTS: baseline flips T13.1 to green; T13.2 added (no client can have the reason written).
- REVIEW r1 (`stride:task-reviewer`): approved, all 6 criteria met, recursion and trigger order
  traced clean (actor_deleted < W311 audit guard < reason guard); 1 minor (QA log wording), fixed.
- MERGE NOTE: W311 and W312 both edit `baseline.json`, `qa_log.md` and this log. On the second
  merge keep T13.1 green, T13.2, T10.2, T14.2 and `targets.staging` in the baseline.
- STAGING 2026-11-22 (Senior PM approved): applied to `xybgtbybdhxuwqjfcfkc` as a single file through
  the Management API, inside one transaction with its `schema_migrations` row, after a
  rolled-back trial. Not a bulk push: later Sprint 2 migrations are held off staging. The
  W312 cases pass on staging (see `qa_log.md`).

## 2026-11-22 — W313: mobile roster on a server function (T5 to T7)

- MIGRATION `20261118020000_w313_ride_roster_function.sql`: `get_ride_roster(p_ride_id)`,
  SECURITY DEFINER, one function for every role. Standing: the caller has a participant row on
  the ride. Returns every roster row (guests included) with name, role, participation and the
  two durable timestamps. Phone: every phone to the ride's Captain and SAG; to anyone else the
  leaders' phones and their own. Never position, ping or email.
- LLD decisions:
  - One function, not a rider one plus the existing leader one: the phone rule is a single
    expression, and two functions would have to agree on names and row sets.
    `get_ride_roster_contacts` is untouched (the web admin uses it).
  - Name and phone: account first, participant row second (guests; per-ride copy). After ride
    end the phone comes from the per-ride copy only, which retention clears: an ended-ride
    roster shows no phone, as the ticket requires.
  - `participation` is text computed on the server (`roster_only`, `app_tracked`, `departed`).
    The fourth value (tracks only while the app is open, Captain and SAG only) is another text
    value behind the same leader test; the app maps a value it does not know back to the
    timestamps (`rowParticipation`), so adding it breaks no build.
  - A departed rider and a member who never opened the ride keep roster access (they have a
    row); they read it as riders do. A club admin who is not on the ride gets nothing from this
    function and keeps `get_ride_roster_contacts`.
- APP: `RosterScreen.tsx` calls the function; the `accounts(name, phone)` embed is gone. Mapping
  lives in `rosterLogic.ts` (`rosterRowFromRpc`, `rowParticipation`). The UI phone gate stays as
  a second check.
- ROSTER CACHE (ticket pitfall): the slot stores what the roster returns, so from this build a
  rider's slot holds only the phones the server allowed. A slot written by an older build can
  still hold other riders' phones (encrypted, never shown: the UI gate applies); it is
  overwritten on the next load. Cache version unchanged, so an offline rider keeps the roster.
- HELD MIGRATION `20261118030000_w313_drop_identity_hydration_trigger.sql`: drops the
  staging-only trigger `rail3_hydrate_participant_identity_trg` and its function. No-op on a
  database built from migrations. NOT for staging before the cutover (W317): the Play build's
  roster depends on it. CONSEQUENCE: once this is on the trunk, staging must not be bulk-pushed;
  earlier Sprint 2 migrations (W311, W312, the function above) go to staging one file at a time.
- TESTS: denial suite roster readers moved to the function (`layout.mjs`); T5.4 and T6.3 added.
  T5.1 to T5.3 stay red until D50.
- REVIEW r1 (`stride:task-reviewer`: 0 critical, 3 important, 1 minor; all 7 criteria met;
  recursion traced clean), all addressed:
  - An email could reach riders as a name: the app's join writes `display_name = name ?? email`.
    The function no longer uses a display_name containing `@`; T6.3 proves it.
  - The test fixture copied every member's name and phone onto the participant row, as the
    trigger would, so T6 and T7 could pass without the account read. Two rows (co-Captain,
    never-opened member) are now written as the web writes them, with neither.
  - The hold on the trigger drop was a comment only. The file now refuses to run while the
    trigger exists unless the session sets `rail3.w317_cutover = 'yes'`, so a bulk push to
    staging stops there with an error.
  - Comment corrected: nothing calls `get_ride_roster_contacts` today.
- REVIEW r2: approved, all 7 criteria met, both failed sections closed; 1 minor (T6.3's restore
  was unchecked), fixed.
- KNOWN, OUTSIDE THIS TICKET: `mobile/src/hooks/useFleetPositions.ts:118-128` reads name and phone
  off participant rows for the map. After the trigger is dropped, rows the app did not write
  itself show "Rider" and no phone on the map. Raised on D50, which owns those reads.
- STRIDE HOOKS: claim and complete from python urllib; worktree and PR made by hand.

## 2026-11-22 — D94: ride scoping on broadcast subscribe and send (T1)

- MIGRATION `20261122000000_d94_ride_scoped_broadcast.sql`: the two `realtime.messages`
  policies for `rail3:ride:<id>` now ask "is the caller on this ride" instead of "is the caller
  in this club". Receive: on the ride, or an admin of the ride's club (Race Control). Send: on
  the ride. New helpers `rail3_topic_ride_id(topic)` and `rail3_on_ride(ride)` (SECURITY DEFINER,
  one lookup: participant row, `rail3_joined_at` set, `departed_at` null, still affiliated).
  `rail3_topic_ride_id` reads no table and is SECURITY INVOKER.
- REVIEW r1: the admin branch uses a new helper `rail3_ride_admin` (admin role AND affiliated
  status), not `is_ride_tenant_admin`, which tests the role alone and would have re-admitted
  suspended admins. Added index `idx_ride_participants_ride_account` (the existing unique
  indexes are partial). `useBeacons.triggerBeacon` shows an error when tapped before the
  channel is open (placeholder copy, for the Voice & Tone list) instead of doing nothing.
  Denial case T8.3 added; `supabase/tests/rail3_rls_isolation.test.sql` now evaluates the
  expression the receive policy uses.
- LLD: admins receive but do not send (nothing in Race Control sends). Policy names are kept
  (`rail3_broadcast_tenant_receive` / `_send`) and altered in place; W193 replaces the layout.
  After a ride ends its participants are still admitted (no departure mark is written at ride
  end), which the ride-end `depart` message needs; stopping delivery after ride end is T4.4, W193.
- APP: `RideMapScreen` opens the channel once its join attempt has settled (or after 5 s), since
  the server now refuses a subscribe that arrives before the participant row or mark.
- PLAY BUILD (vc4): keeps working, with one visible change: on a first open of a ride, or a
  rejoin, the first subscribe is refused and the app's retry connects about 2 s later, showing
  "CHANNEL DENIED" for that moment. Departure is unaffected (broadcast first, mark second).
  APPLIED TO STAGING 2026-11-22 on the Senior PM's approval (version 20261122000000 recorded;
  rolled-back trial first; evidence `~/vechelon-backups/d94-staging/`). Device check done by
  the Senior PM the same evening (qa_log.md); baseline no longer records T1 red for staging.
- TESTS: baseline flips T1.1 to T1.3 to green locally and records them red for the staging
  target until D94 is applied there. `rlsIsolation.test.mjs` updated to the new rule.

## 2026-11-22 — D50: participant rows readable to Pillar II §4.1 (T5, T6, T7)

- MIGRATION `20261122010000_d50_participant_rows_section_4_1.sql`: `participant_tactical_select`
  loses its "any affiliated member of the club" branch. A row is readable by its own account,
  the ride's Captain and SAG, and an affiliated admin of the ride's club (new explicit branch;
  admins used to read through the member branch). `rail3_ride_admin` is repeated from D94's
  migration with the same body so either order works.
- NEW FUNCTIONS (SECURITY DEFINER, authenticated only): `get_ride_fleet_seed` (map catch-up:
  status, beacon flag, departure mark for all; position only for leaders, active beacons and the
  caller's own row, unless the caller is Captain, SAG or club admin), `get_ride_attendees` and
  `get_ride_attendee_count` (web RP-16 names-only list; standing = affiliated club member or a
  row on the ride; an email-looking display name is never returned).
- LLD: "on the ride" for the fleet seed = first-open mark set, no departure mark, still
  affiliated (same definition as D94's channel rule).
- APP: `useFleetPositions` (roster seed via `get_ride_roster` + status from the fleet seed; last
  known via the fleet seed), `useBeacons` (beacon seed), `useBreadcrumb` (leader departure mark)
  no longer read the table for other people's rows. This also closes the gap noted on W313
  (roster seed showing "Rider" once the hydration trigger is dropped).
- WEB: `RideDetailSideSheet` uses `get_ride_attendees` for non-admins; `RideLanding` head count
  uses `get_ride_attendee_count`. Both fall back to the table read if the function is absent,
  so the same web code runs against a database without D50.
- WEB READ SITES LEFT AS THEY ARE: admin-only pages (Dashboard incl. its
  `ride_participants(role)` embed, RideBuilder, ParticipantDetailSheet, Members) are covered by
  the admin branch; own-row reads (AdminRideFeed, RiderHome, RideLanding RSVP check) by the
  own-row branch.
- REVIEW r1 (same PR):
  - `CalendarGrid` (member-facing, missed at first): its `ride_participants(count)` embed would
    have shown 0 or 1 to a member. New `get_ride_attendee_counts(ride_ids[])`; the page shows the
    larger of the embed and the function.
  - STACKED ON D94: D94's branch is merged into this one. The seed functions admit a rider only
    once their first-open mark is written, and D94's join-settled gate is what orders that.
    The roster hook now waits for the join; the last-known and beacon seeds treat a zero-row
    answer as "not on the ride yet" (the function always returns the caller's own row to anyone
    it admits), skip it and read again on the next trigger. Merge PR #170 before #171.
  - Web fallbacks also apply when a function returns nothing (platform admin of another club).
  - The read policy is now `TO authenticated`; a signed-out read returns no rows, no error.
- RULED BY THE SENIOR PM 2026-11-22 ("option 1 is approved": accept and record): the club-admin branch gives an admin whole
  participant rows of their club's rides, position and ping columns included, because RLS is
  per row and the web admin pages need the rows (email, phone, role changes, removal). The
  brief says nobody but Captain and SAG reads another rider's last position or ping. Before
  D50 every member could read these columns; after D50 only admins, Captains and SAG can.
- REVIEW r2: the last-known fetch also runs when the channel appears (the first moment a rider
  is admitted); before this a rider in the foreground kept an empty seed until a lock/unlock.
- KNOWN, NOT CHANGED: `rail3_ride_admin` requires affiliated status; the web's admin flag and
  `is_tenant_admin` test the role only. A suspended admin keeps the admin menu but now reads
  only their own participant rows.
- NOT ON STAGING (breaks the Play build's direct reads; W317). Not on production.
- TESTS: T5.5, T5.6 added; T5.2 and T5.3 probe the new functions too.
- STRIDE HOOKS: claim and complete from python urllib; worktree and PR made by hand.

## 2026-11-22 — W193: role-scoped broadcast channels (T2, T3, T4, T8, T9)

- LLD, CHANNEL LAYOUT (recorded before the app half was built). Four private topics per ride:

  | Topic | Carries | Receive | Send |
  |---|---|---|---|
  | `rail3:crew:<ride>` | riders' positions | Captain, SAG | anyone on the ride |
  | `rail3:lead:<ride>` | Captain and SAG positions | anyone on the ride | Captain, SAG |
  | `rail3:all:<ride>` | beacon raise and cancel, depart, ride ended | anyone on the ride, the club's admins | anyone on the ride |
  | `rail3:sos:<ride>` | a beaconing rider's live position | anyone on the ride, the club's admins | a rider on the ride whose own beacon is active, on a ride that has not ended |

  "On the ride" = D94's `rail3_on_ride`. "Captain, SAG" = on the ride AND `is_captain_or_support`.
  "The club's admins" = `rail3_ride_admin`.
- WHY FOUR. Realtime decides RECEIVE once, at join, and caches it for the connection; it checks
  every REST broadcast when sent. So what a role may receive is decided by which topics it can
  join, and anything that must stop at a moment in time (a beaconing rider's position on cancel
  and on ride end, T4) is a SEND rule on a topic of its own (`sos`). The app sends positions by
  REST, so every ping is checked.
- SCALE: a rider's ping is delivered to the Captain and SAG, not to every rider. Rider-side
  delivery is leaders + beaconing riders, no longer the square of the ride size.
- MIGRATION `20261123000000_w193_role_scoped_channels.sql`: `rail3_channel_can(topic, action)`
  (SECURITY DEFINER; fails closed on any topic that is not exactly `rail3:<kind>:<uuid>`), two
  policies on `realtime.messages`, and `beacon_alerts_tenant_select` narrowed to on the ride /
  Captain and SAG / club admins (T9).
- LEGACY CHANNEL `rail3:ride:<id>`: untouched (the Play build uses only it). Its removal is
  written at `supabase/cutover/w193_drop_legacy_ride_channel.sql`, OUTSIDE the migrations folder
  so no push or reset can run it early; W317 copies it in under a new timestamp.
- APP: `lib/channelLayout.ts` (pure: topics, who joins what, where each event is sent, and the
  send context), `lib/rideMux.ts` (one object the hooks treat as "the channel"; routes `.on` and
  `.send` to the right topic and keeps one real listener per underlying channel and event),
  `useRideChannel(rideId, kind)`, `restBroadcast` routes by role and beacon state (one request
  per topic), `RideMapScreen` joins `all` + `lead` + (`crew` for a leader, `sos` for a rider).
  The hooks themselves are unchanged. With no send context a position is routed as an ordinary
  rider's (crew only): fail closed.
- BREAKS THE PLAY BUILD ONLY IN THE APP: a new build and versionCode 4 cannot see each other
  (different topics). The migration itself leaves versionCode 4 working.
- KNOWN LIMITS: (1) a socket's SEND permission is cached at join, so a modified client that
  joined `sos` during its beacon could keep sending its own position there over the socket
  after a cancel until it reconnects; (2) `all` accepts any event name from anyone on the ride,
  so a modified client can put its own position on it. Both leak only the sender's own data.
  (3) The rider's role is read when the ride opens; a mid-ride promotion takes effect on the
  channels at the next open of the ride. (4) Race Control web is not built (Senior PM,
  2026-11-22: later); the admin rules exist on the server and are proved by T8.
- TESTS: `tests/denial/layout.mjs` carries the layout; `tests/channelLayout.test.mjs` (9) pins
  the app's side and fails if the app's layout drifts from the one the denial suite proves.
- STRIDE HOOKS: claim and complete from python urllib; worktree and PR made by hand.
- STAGING: the migration was APPLIED TO STAGING 2026-11-23 on the Senior PM's approval, to
  settle whether the hosted Realtime delivers a send from someone who may not receive on the
  topic. It does. Version 20261123000000 recorded; evidence `~/vechelon-backups/w193-staging/`.
- CI: test stack moved from CLI 2.89.1 to 2.122.1. Observed, cause not isolated: the 2.89.1
  stack does not deliver such a send, staging and the 2.122.1 stack do (qa_log.md 2026-11-23).
  The pin is the test stack's only; deploy commands keep their own.
- TEST HARNESS: a join that times out after another topic's refusal is retried on its own
  connection. `tests/beaconAudit.test.mjs` fixture riders carry the first-open mark.
- REVIEW r1 (2026-11-23), migration `20261123010000_w193_r1_beacon_rows_and_null_action.sql`:
  beacon rows no longer open to the Captain / SAG ROLE alone (a suspended or never-opened
  leader read them; T9.3 now covers both); `rail3_channel_can(topic, NULL)` returns false.
  APPLIED TO STAGING 2026-11-23 on the Senior PM's approval (migration count 86).
- REVIEW r1, APP: the mux now lives as long as the `all` channel and re-binds its handlers
  when `lead` / `crew` / `sos` is replaced, so one topic reconnecting no longer resets the
  map (`tests/rideMux.test.mjs`, 8). The screen's joins come from `receiveKinds`, the table
  the tests pin. The role read retries for about three minutes and is repeated on every
  resume, because the role now decides the wire routing. `channel_status` rows name the topic.
- KNOWN LIMITS added by review r1: (5) a Captain or SAG who raises a beacon sends position on
  `lead` only; a club admin (Race Control, not built) joins `all` and `sos`, so would get that
  beacon without a moving position. To settle when Race Control is built. (6) The `sos` send
  rule reads the rider's beacon flag, which the app writes beside the alert; if that write
  fails, riders see the beacon without live position (leaders still get it on `crew`) until
  the flag is re-asserted. (7) A demoted leader keeps the old routing until the next resume or
  re-open; the server refuses what the new role may not do. (8) A REST send refused by policy
  is answered 202, so the app cannot tell refusal from delivery. Limit (3) is now "at the next
  resume" rather than "at the next open".
- REVIEW r2 (2026-11-23). Fixed: the first-open mark is re-written on every resume (a failed
  write at open no longer lasts the ride); the mux can be re-activated after a cleanup;
  `useResume` ignores a null ride id from one caller while others hold the ride.
  Corrections to the limits above: (7) a demoted leader's SENDS are refused at once, but a
  `crew` subscription already joined keeps delivering riders' positions until that socket
  rejoins, at the latest the next resume. (9) A refused topic keeps retrying on purpose (a
  refusal can be transient: stale token, join before the first-open mark), capped at 15 s
  with jitter; `channel_status` rows name the topic. (10) Until the first-open mark lands, a
  Captain or SAG cannot read beacon rows, so a cancel they attempt matches no row: the flag
  clears, no cancel is broadcast and the row stays open until ride end closes it.
- ACCEPTED FOR NOW BY THE SENIOR PM, 2026-11-23 (known limit 11, not changed here): D50's participant-row policy and fleet seed
  admit a Captain or SAG by ROLE alone, so one who is suspended or never opened the ride in
  the app still reads beacon flags and last positions from `ride_participants`, though
  refused on every channel and on beacon rows. T9.3 proves rows and channels for a leader,
  not flags.

## 2026-11-23 — W315: riders see every beacon on the ride, with a reduced sheet; disclosure wording

- RULE (Pillar II v1.2.0 §4.1, Features 1 and 2): every app participant on the ride sees every
  active beacon on it, at that rider's live position, until cancel or ride end. The server
  decides what a rider's device receives (W193: the `sos` topic and the fleet seed); this
  ticket only renders it.
- `lib/beaconLogic.ts`: `canSeeBeacon` is now true for every viewer (signature kept);
  `beaconPositionLine` gives the reduced sheet's position line.
- `lib/roleVisibility.ts`: `visibleParticipants` takes the set of beaconing rider ids: a Rider
  sees Captain + SAG + any beaconing rider, and that rider is gone the moment the beacon is no
  longer active. `sheetMode` = full | reduced | none.
- `RideMapScreen`: the beaconing set comes from `useBeacons`; a tapped beaconing rider opens
  the reduced sheet for a Rider; a sheet closes when its marker leaves the map (cancel, ride
  end). `RiderBottomSheet`: the reduced branch returns before any contact row and never reads
  the phone. The phone is not fetched either: `get_ride_roster` (W313) sends a Rider only the
  leaders' numbers.
- BEACON OUTRANKS SLEEPING: unchanged code, now reachable for riders. `RiderMarker` paints the
  beacon over any tactical state, and a Sleeping rider with an active beacon still sends their
  sleeping ping on `sos`.
- COPY (Voice & Tone list, passed whole by the Senior PM 2026-11-23): disclosure who-sees
  sentence (1.3, now the exported `WHO_SEES_TEXT`), background-permission rationale (1.5),
  tracking notification (1.6), reduced sheet strings (2.2 to 2.4), connection chip (3.1,
  3.2), cancel failed (3.3), record not saved (3.5). The policy sentence `DISCLOSURE_TEXT`
  (1.2) is unchanged, so the Play declaration video still matches. Server messages that used
  to be shown raw (3.3, 3.5) now go to the log only.
- NOT APPLIED: section 5 of the list (carried from Sprint 1) and the Play-facing sentences in
  section 4, which are Play Console edits made when the build ships.
- NEEDS A NEW BUILD. Not built: an EAS build is metered (15 Android builds a month) and is the
  Senior PM's call. Not run on a device.
- HANDOFF, to change when this build ships: Play store listing sentences 4.2 to 4.4, the
  background-location declaration text 4.4, the retention sentence 4.6; Data Safety form
  answers stay as they are (4.5). List: docs/rail3/sprint2/voice_tone_copy_list.md section 4.
- STRIDE HOOKS: claim and complete from python urllib; worktree and PR made by hand.
- REVIEW r1 (2026-11-23): the sheet is now drawn from the live participant
  (`resolveSheetParticipant`), so the reduced sheet's position line cannot go stale while it
  is open; a leader's sheet is no longer closed when the rider leaves the map; row 2.5
  (`Cancel Beacon`) applied; "Needs help" is sentence case; four comments brought up to the
  v1.2.0 rule. NOT CHANGED: the two iOS permission strings in `app.config.ts` (old "Captain
  and SAG" wording): they were not on the passed list, so they are added to it as row 1.7
  for a decision before any iOS build. Android does not show them.

## 2026-11-23 — W316: the five readings for the Decision Brief (read-only)

- `docs/rail3/sprint2/decision_brief.md` written: readings 1 to 4 answered with evidence;
  reading 5 (production membership count) answered from a read-only count the Senior PM ran
  himself on 2026-11-23: THREE production accounts hold two or more memberships. That
  contradicts Ledger §16.7 item 4; flagged for the Brain, nothing changed.
- No code changed. Flagged, not fixed: three of Pillar II Feature 4's four Sleeping conditions
  are not built (state not stored; no age on the leaders' sheet; no Race Control). The brief
  already lists the Sleeping conditions as later work.
- Staging reads only (`~/vechelon-backups/w316/readings-staging.json`).


## 2026-11-23 — W317: cutover preparation (Phase 0; nothing applied to staging)

- PLAN agreed with the Senior PM in session: additive staging writes first (W313 function, D50
  functions, staging portal redeploy), then ONE EAS build checked on a device while
  versionCode 4 still works, then the Play open-test release, and only then the three changes
  that cut versionCode 4 off (D50 policy, hydration trigger drop, legacy channel drop). Each
  staging write and each cut-off step needs the Senior PM's OK at that step.
- `supabase/cutover/w193_drop_legacy_ride_channel.sql` moved into the migrations folder as
  `20261123020000_w317_drop_legacy_ride_channel.sql` (same two `DROP POLICY IF EXISTS`
  statements, header rewritten). NOT applied to staging. A bulk push to staging still cannot
  reach it early: the hydration-drop migration sorts before it and refuses to run.
- Denial suite: T2.3 added (a rider and a Captain on the ride are refused the legacy
  `rail3:ride:<id>` topic; W317 acceptance criterion 3). Green on the local stack with the new
  migration; recorded red for staging until the cutover.
- Staging state read before any change (reads only), kept at `~/vechelon-backups/w317-staging/`
  (`before.json`: ledger, policies, hydration function and trigger definitions, Rail 3
  function fingerprints; `functions.json`: edge function versions). Staging ledger 86 of the
  trunk's 89 (now 90 with the file above); missing 20261118020000, 20261118030000,
  20261122010000.
- FLAGGED, not changed: the Play Console shows the background-location declaration still in
  review (Senior PM, 2026-11-23). The cut-off steps wait for that to clear. The staging
  `hard-purge-location` edge function is version 3 of 2026-06-11, older than the trunk's; it
  is not on any schedule there (retention runs from the `rail3-retention-purge` cron job), so
  it is not a cutover item.
- NOT STAMPED: `EXPO_PUBLIC_GIT_COMMIT` in the production profile still reads `b056cbe`; it is
  stamped with the trunk head immediately before the build is started (Phase 2).
- STRIDE HOOKS: claimed from python urllib; worktree and PR made by hand.

## 2026-11-24 — D103: a late joiner standing still is missing from the map after unlock

- FOUND on the W317 device check (versionCode 5, staging). The map keeps its own copy of the
  roster, read when the map opens and re-read only on a LIVE ping from an unknown rider. A
  resume refreshed stored positions but not names, and the map draws only named riders. So
  someone who joined while the viewer's phone was locked, and who has stood still since, had a
  position on that phone and no marker. Evidence: staging `analytics_events`, ride e746e536,
  02:17 UTC: stored positions 4 (Captain) and 3 (rider) received, roster still 2, fleet 2.
- RULED by the Senior PM (2026-11-24): a big user-experience problem; fix before the open
  test; add a join announcement as well.
- LLD (app only, no server change):
  1. `useRideRoster.refetchRoster` defers a refresh asked for inside the 10 s debounce window
     to the end of the window instead of dropping it (one deferred read per window). The read
     on open now starts the window.
  2. The roster is refreshed on every resume and on every channel RE-connect (not the first
     connect, whose roster was just read).
  3. `composeFleet` reports `unknownStoredRiderIds` (a stored position with no roster entry,
     no live ping, no departure mark); the hook asks for a refresh once per set of unknown
     ids, and only once the roster has loaded.
  4. New broadcast event `join` on `rail3:all` (`JOINED_EVENT`), sent over REST when THIS open
     wrote the join (new row, first-open mark, or rejoin). Payload `{ riderId, ts }`, never a
     position. Receivers refresh the roster; the payload is never used as data.
- PILLARS: no departure. Reads stay at meaningful events (Pillar II §2: never per ping); the
  announcement carries no position and section 4.1 is enforced by the same server functions
  as before. The event layout is the Hands' LLD (Pillar II §2, Real-time Pattern).
- NOT CHANGED: the roster screen (it reads on open); the server; the denial rules (the suite's
  event list gains `join`, which routes to `all` like every non-position event).
- KNOWN LIMITS: versionCode 4 and 5 neither send nor act on `join`. A phone in a pocket still
  misses the announcement by design; items 2 and 3 are what cover it.
- NEEDS A NEW BUILD (versionCode 6). Built, not validated on a device.
- STRIDE HOOKS: D103 claimed from python urllib; worktree `../vechelon-d103` and PR by hand.

- D103 REVIEW r1 (2026-11-24, stride:task-reviewer: approved, 0 critical, 0 important, 7
  minor). Addressed: (1, 2) the debounce is now a pure helper `lib/trailingDebounce.ts` with
  node tests, and an immediate read cancels an overdue deferred one; (3) `useRideRoster`
  returns `rosterLoaded` (a read has succeeded), used instead of "roster is non-empty";
  (4) a failed roster read is retried through the debounce, at most three times in a row;
  (5) `markRail3Joined` reports whether it wrote the mark, and the resume-time re-mark
  announces the join when it is the write that landed; (6) the join handler no longer logs
  the sender-supplied id; (7) a `join` also re-reads stored positions and departure marks
  (debounced at 3 s). `markRail3Joined` now returns its own row (`.select('account_id')`):
  the caller's own participant row, readable under the old policy and under D50.
- STILL BY CODE READING ONLY: the refresh on resume and reconnect, the join send and its
  delivery on staging. Device validation owed on the next build.

## 2026-11-28 — D105: bound and record every send; latest position wins; receive in order

Found on the Senior PM's walk test the same day (versionCode 6): 48 minutes of fixes taken and
nothing delivered, then all of it released in a burst, out of order (qa_log.md).

LLD decisions:
- `lib/sendBound.ts` (new, pure, node-tested): `bounded()` puts a deadline (10 s) on one async
  step and turns a hang into a `timeout` result; `makeLatestWins()` keeps one send in flight and
  only the newest item waiting; `isOutOfOrderPing()` is the receive-side order check;
  `summariseTopicOutcomes()` folds the per-topic results into one outcome.
- `restBroadcast` (lib/backgroundLocation.ts): the session read and each topic's request are
  bounded; every call writes one `broadcast_send` row (outcome, event, topic count, first failing
  HTTP status, stage when the session read stalled, fixes skipped). No coordinates. This reclaims
  the D76 change parked in a git stash since 2026-07-18 (saved to
  `~/vechelon-backups/d76_stash_2026-07-18.patch`); it no longer applied, so it was re-derived on
  the per-topic send that W193 introduced.
- Position sends go through `sendPositionLatest` (one lane per ride). A fix taken while a send is
  waiting replaces the one queued behind it. The route is not affected: it is stored from the
  leader's own fixes.
- Self-writes (`persistMyParticipantPatch`) and the route upsert are bounded with supabase-js
  `abortSignal`. The route upsert chain can no longer be held by one unanswered request, and a
  failed route write is marked dirty so the next tick retries it.
- Receive side: a position older than the one held for that rider is not applied to the marker
  (`useFleetPositions`) or to the route line (`useBreadcrumb`), unless the held one arrived more
  than 2 minutes ago (a second device or a corrected clock must not be shut out).

Not done, and why:
- "Retry on a fresh connection" (ticket wording): JavaScript cannot force React Native's network
  stack to open a new connection. What is delivered: the stalled request is cancelled at the
  deadline and the next fix starts a new one.
- The log sink's own inserts (`logMeasurement`) are left unbounded on purpose. On the walk test
  they waited with everything else and arrived late with their phone-clock times, which is the
  only reason the silence could be read at all. A timeout there would discard that evidence.
- The battery-setting prompt is unchanged. Finding: `promptOemExclusionOnFirstJoin` shows once
  per rider and never checks the setting afterwards, so a rider who taps Done stays Optimised
  with no further word. Changing when it is shown, or what it says, waits for the cause to be
  confirmed on the repeat walk and for the copy list.
- Cause of the silence: still not proved. One new inference: every held request eventually
  SUCCEEDED (none errored), which fits the OS holding the app's network back and does not fit
  requests sent into a dead connection.

Tests: `tests/sendBound.test.mjs` (14 cases). Unit suite 294 pass; tsc clean apart from the
long-standing deepLinkAuth errors.

### D105 review r1 (stride:task-reviewer: changes requested; 0 critical, 4 important, 6 minor)

- IMPORTANT 1 to 3, one root cause, FIXED: the 10 s deadline was a JavaScript timer, and React
  Native stops firing JS timers while the Android activity is paused (JavaTimerManager,
  onHostPause), which is the pocketed case. `bounded()` now also registers each running step, and
  `sweepBounded()` ends any that has outlived its deadline. It is called on every position offer
  (so on every fix) and on every engine heartbeat, both of which reach JavaScript in the
  background. So while pocketed the effective limit is the deadline plus the wait for the next
  fix or heartbeat (about 35 to 70 s), not 10 s. Three new tests run with timers frozen.
  The reviewer read this in the React Native source; it is NOT confirmed on a device. The repeat
  walk settles it: `broadcast_send` rows with outcome `timeout` stamped during a silence.
- IMPORTANT 4: the Unrestricted-versus-Optimised comparison is a field step, still owed.
- Minor, fixed: two wrong comments; only idle position lanes are discarded; the route line no
  longer has the 2-minute window (never a point older than its tip; the marker keeps the window).
- Minor, accepted and recorded: (8) join, depart and sleeping broadcasts are now given up at the
  deadline with no retry, where a held one used to land late. The departure also has its durable
  mark and a join is recovered by the receivers' roster refresh on resume. (9) `broadcast_send` is
  one more measurement-sink row per send, beside `gps_ping`; no coordinates, no product table.
  (10) a failed route write is retried on the next fix, not sooner; no worse than before.
## 2026-11-28 — D104: a stand-in position at join

Found the same day (versionCode 6, ride 34bd1919): a rider who joined indoors was in the Captain's
roster and not on the map for 1 min 52 s, until the engine's first fix.

LLD decisions:
- `lib/joinPosition.ts` (new, pure, node-tested): which quick position may stand in. Not older
  than 2 minutes (the Stopped threshold's default), not worse than 150 m reported accuracy, never
  the 0,0 placeholder, never a future-stamped fix. Otherwise nothing is sent and the engine's
  first fix is awaited as before.
- Source: the OS last-known position (asked for with the same age limit); if none is usable, one
  fresh Balanced-accuracy fix, bounded at 8 s. Both read through `bounded()` (D105).
- Where: inside the engine-start effect in `useFleetPositions`, so it runs under the SAME gate as
  all position sharing (ride, rider, background permission granted). Nothing is shared earlier.
- What is done with it: (1) stored as my last-known by `persistJoinPosition`, a single conditional
  UPDATE that only writes when the row has no position or an older one, so it can never move a
  newer engine write back in time; (2) sent once as a `stopped` position through the D105
  latest-wins lane, with the fix's own timestamp. Same channels as any position of mine
  (`sendTopicsFor`), so who can receive it is unchanged.
- Skipped as soon as the engine has a fix, and on leave. Outcome logged as `join_position`
  (source, used, engine_first), never coordinates.

Departures from the ticket text:
- The ticket said to send the position BEFORE the join announcement. The join announcement is
  sent when the join row is written, which is before the consent flow completes, so a position
  cannot precede it. Awake phones get the stand-in as a live position instead; locked phones read
  the stored one on unlock.
- A live position is aged by receivers from when it ARRIVES. That is why the stand-in is capped
  at 2 minutes old and sent as `stopped`, not `active`.

Tests: `tests/joinPosition.test.mjs` (7 cases). Unit suite 301 pass; tsc clean apart from the
long-standing deepLinkAuth errors. Stacked on the D105 branch (it uses `bounded` and the
latest-wins lane).

### D104 review r1 (stride:task-reviewer: changes requested; 0 critical, 3 important, 5 minor)

- IMPORTANT 1 and 2, FIXED: the stand-in was not ordered after the join. For a rider who already
  had background permission it ran at once, before the join row existed: the store matched no row
  and the send was refused by the server (answered 202, dropped). It now waits for the join to
  settle and for this rider's consent step (`joinReady`, read through a ref so the engine effect
  is not restarted), for up to 8 s.
- IMPORTANT 3, FIXED: the quick fix no longer can raise the system location-accuracy dialog
  (`mayShowUserSettingsDialog: false`).
- Minor 4, FIXED: sent only when the store changed the row, so "a real join" is the trigger.
  Reopening the map mid-ride writes nothing and sends nothing; a moving rider is not flipped to
  Stopped by their own stand-in.
- Minor 5, FIXED: the store never lands on a row carrying a departure mark.
- Minor 6, FIXED for the stand-in: it waits for the first-ride consent step for THIS rider on this
  open, not only the device's OS grant. The reviewer notes the ENGINE has the same per-device gap
  (a second account on a phone that already granted background location starts sharing while
  its explainer is still showing). That predates this ticket and is NOT changed here; raised to
  the Senior PM.
- Minor 7, FIXED: negative reported accuracy is refused.
- Minor 8, FIXED: the sequence is now `runJoinStandIn` in `lib/joinPosition.ts` with injected
  effects; 8 new tests cover join not settled, engine first at each step, leave mid-flight, a
  store that changed nothing, and throwing lookups.
- Consequence to know: a first-time rider who takes longer than 8 s on the explainer gets no
  stand-in. They wait for the engine's first fix, as before.

Tests: 15 in `tests/joinPosition.test.mjs`. Unit suite 312 pass.

## 2026-11-29 — W318: battery setting checked at every ride start, with Android's one-tap Allow

Raised by the Senior PM: an aware user had seen the old prompt and believed the setting was done;
the phone was on Optimised (and went 48 minutes without delivering, D105).

- STEP ONE, Play policy, done before code. Android's "Optimize for Doze and App Standby" page:
  the direct request (`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) is prohibited "unless the
  core function of the app is adversely affected"; its acceptable-use table lists "Safety app:
  apps that keep their users and their families safe" as Acceptable. Vechelon's core function is
  live position and Beacon on a ride, which Doze's network suspension breaks. Judged to qualify;
  Google's reviewers make the final call, so this is a risk to watch at the next submission.
- `lib/batteryExemption.ts` (new, pure, 10 tests): read the setting; silent when exempt or
  unreadable; otherwise warn, open the one-tap dialog, READ THE SETTING BACK, then confirm or say
  plainly that it is unchanged.
- `lib/batteryGuards.ts`: `checkBatteryExemptionOnRideStart` replaces
  `promptOemExclusionOnFirstJoin` (removed, with its once-per-rider flag). Setting read through
  expo-battery; dialog through expo-intent-launcher with the app's package. If the dialog cannot
  open, the manual steps and the app's settings page are offered.
- `RideMapScreen.tsx`: called at every ride start, not awaited (R3-49). The Battery Saver check
  now follows it so the two never stack. Outcome logged as `battery_exemption_check`.
- `app.config.ts`: declares `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`. NEW MANIFEST PERMISSION: needs
  a new build.
- Wording is PROPOSED in the copy list (section W318) and must be approved before merge.
- One-tap audit of the other start-up requests: location while using the app and notifications
  already use Android's one-tap dialogs. Background location ("Allow all the time") has no
  one-tap dialog on Android 11+, and Battery Saver has none; neither can be made one-tap.

Tests: unit suite 322 pass; tsc clean apart from the two known deepLinkAuth errors. Not built.

### W318 review r1 (stride:task-reviewer: changes requested; 2 critical, 3 important, 3 minor)

- CRITICAL 1 and IMPORTANT 2, FIXED: the result messages are now awaited to dismissal, so the
  Battery Saver advisory that follows can no longer cover or replace the confirmation. While
  the check is on screen (`isBatteryExemptionFlowActive`), the screen-lock Saver watcher and the
  self-health prompt hold back: returning from Android's dialog looks like an unlock to both.
- CRITICAL 2: device validation on a Samsung is a field step, still owed. Not built.
- IMPORTANT 1, FIXED: the package for the one-tap dialog is now the installed application id,
  read natively (`expo-application`, NEW NATIVE DEPENDENCY, ~6.0.2). The app config was wrong
  after an over-the-air update on `ca.vechelon` (it named the test package).
- IMPORTANT 3, FIXED: the "Stay on the map when pocketed" guidance is awaited before the battery
  check starts, so the battery warning cannot replace it at every ride start.
- Minor, fixed: a message that never reports back is given up on after 2 minutes; one check at
  a time; stale comments; "dialog could not open" is now its own logged outcome
  (`dialog_unavailable`).
- Left as is: the background-location guidance has no give-up timer of its own. If that alert is
  lost by Android, the battery check for that ride open does not run; the next ride open does.

Tests: 13 in `tests/batteryExemption.test.mjs`. Unit suite 325 pass; tsc clean (bar deepLinkAuth).

### W318 wording approved (Senior PM, 2026-11-29)

All three messages approved as proposed. Two rulings: the label is spelled "Optimized" to match
the phone's own screen; showing the warning at every ride start while the setting is wrong is
confirmed as an accepted device advisory (R3-49 names the OEM exclusion prompt). The hold on
PR #179 is lifted. Still not built; device validation on a Samsung owed.

## 2026-12-22 — W320: "While using the app" device test opened (Ledger §6 wTBD3). No app code changed in this entry; the switch is the next entry

- SOURCE OF TRUTH for this session: Charter v1.2.0, Specs v1.3.0, Quality Gate v1.3.0, Ledger v1.3.0,
  each Status: COMMITTED on line 2. Read in full: Ledger §19 and §6 wTBD3; Specs §2 Background GPS,
  §3 Feature 13, §5.3; Quality Gate R3-07, R3-79, R3-80, R3-81.
- SUBSTITUTION RECORDED: **wTBD3 is W320** (Stride id 11504, board 116; also Ledger §14 item 36).
  Recorded here and on the ticket. NOT written into the Ledger: the Pillars are read-only to the Hands
  this session (Senior PM, 2026-12-22). For the Brain to carry into §6 at the next sync, as it did for
  wTBD2 = W279.
- BRANCH: `W320`, off `rail3-integration` @ fcf878a (W318 merged). Not master, not W303.
- STATE: ticket created, not claimed. No switch built, no build spent. The engine gate is unchanged:
  `RideMapScreen.tsx` sets `backgroundReady` only from the background-location grant;
  `useFleetPositions.ts` starts the engine only when it is true; `bgGeo.ts` requests `'Always'`.
- NOT TOUCHED: the four Pillars; Ledger §19.4 held text (H1–H9); Feature 13 (§14 item 37);
  prototype round 5 (§14 item 39); production, master, the Play track.
- FLAGGED, not absorbed:
  1. The v1.3.0 Pillars (and Charter v1.2.0 on some branches) say COMMITTED but are untracked in git;
     v1.2.0 is tracked only on `rail3-integration`. Same class as finding F-25.
  2. `.stride.md` hooks are unsafe for this ticket as written: `before_doing` checks out the ticket
     branch in the main checkout (W320 lives in a worktree), and `before_review` opens a PR against
     `master`. The test switch must never be proposed for master.
  3. The locked engine is `react-native-background-geolocation` 5.2.0 (package-lock); the main
     checkout's node_modules holds 5.9.1. The Brief must report the version in the build, not either.

### Ledger §19.5 — the five questions, answered from code and records (device checks named where owed)

1. **Notifications.** Tracking does not depend on the notification permission in our code: the
   request (D101, `notificationPermission.ts`) is advisory and the engine start never reads its
   result. D101 records the device observation (Galaxy S23, Android 13+, 2026-11-10): permission
   denied by default, notification hidden, "tracking itself still runs". Beacon alerts do not depend
   on it either: they are in-app (map overlay + haptics, `useBeacons.ts`); the app has no push or
   local-notification library, so nothing reaches a rider whose app is not open, with or without
   the permission. Still owed on a current device: swipe the tracking notification away mid-ride
   and confirm tracking continues (F-26). The W320 walk can carry that check for free.
2. **Cause of D105.** No record of the versionCode 7 validation walk: nothing in this log after
   2026-11-29, and D104 and D105 are both still in_progress in Stride. So the battery setting remains
   the suspected cause, not the proven one, and no "Optimised" versus "Unrestricted" pair exists.
3. **Location page.** Not by a settings intent: the only public one opens Vechelon's App info page
   (`Linking.openSettings()`, used today), two taps short of Location. But on Android 11+ the
   background-location request itself is documented to take the user to the app's Location page.
   The app already makes that call (`requestBackgroundPermissionsAsync`) and the code comment says it
   returned a silent `denied` in the field, which is the "attempt that did nothing". Why it did
   nothing on the Samsung is not established. Needs a device test; not answered from code.
4. **W318.** Wording approved by the Senior PM 2026-11-29 (commit 790ef04); PR #179 merged to
   `rail3-integration`. It ships ahead of the setup screen (the W319 brief puts it in versionCode 8)
   and is absorbed into the Battery row when Feature 13 is built. Its Samsung device check is owed.
5. **Physical activity.** The app code never requests it and declares no such permission itself;
   it comes in from the tracking library's manifest (`app.config.ts` comment). The engine relies on
   the motion API for stop detection, and the vendor's default is to ask for it when tracking
   starts. Whether riders actually see that dialog, and what a denial does to stop detection, is
   not recorded anywhere here. Needs a device check on a fresh install; it bears on W320 legs 2 and 3,
   so the run sheet will record the permission's state (F-27).

## 2026-12-23 — W320: the test-only "While using the app" switch (built, not on a device)

- WHAT: a TEST-ONLY switch that lets the engine start on a foreground-only grant, for the wTBD3
  device test. It is an instrument, not the Ledger §19.4 held change: none of H1–H9 is built. The
  Senior PM approved one EAS build for it on 2026-12-22. Never ships; not for master.
- GUARDS, all four required (`lib/wiuTest.ts`, pure; resolved in `lib/wiuTestFlag.ts`):
  flag `EXPO_PUBLIC_WIU_TEST` is exactly `1`; backend is exactly staging; build profile is exactly
  `wiu-test`; the bundle is the EMBEDDED one in a build whose update channel is `wiu-test`. The
  fourth is the one an `eas update` cannot supply (review r1). `app.config.ts` also throws if the
  flag is seen under any other EAS profile, and a test asserts `eas.json` carries the flag in the
  `wiu-test` profile only.
- SWITCH OFF = UNCHANGED: `trackingReady` equals `backgroundReady`; `engineAuthConfig` is `{}`;
  no setConfig call; telemetry payloads are identical; the Home row is not rendered.
- SWITCH ON:
  - `RideMapScreen.tsx` derives `trackingReady` (background grant, or foreground grant) once and
    uses it for the fleet hook and the Saver lock watcher. The foreground grant is re-read on every
    return to the app, as the background grant already is. Widening only the join-time set would
    have torn the engine down on the first unlock.
  - `bgGeo.ts` asks the SDK for `WhenInUse` and silences its own "change to Always" alert.
  - The Sleeping-on-lock ping does not fire for the test rider (the engine is running).
- LEG 3 WITHOUT A SECOND BUILD: a Home row, "TEST BUILD: stop detection off", rendered only in the
  test build; persisted per device; applied by `setConfig` before every engine start and at once
  when toggled mid-ride.
- BUILD PROFILE: new `wiu-test` in `eas.json`, a copy of `validate` (internal APK, staging, node
  22.11.0) plus the flag. Added to the licensed ca.vechelon variants in `app.config.ts`, because the
  engine licence is bound to that package and an unlicensed release build would not track. App
  name "Vechelon (WIU test)". Consequence: same package as the Play install, different signature,
  so the Play app must be uninstalled first (run sheet step 1). `production` and `validate` are
  unchanged.
- EVIDENCE ADDED (test build only): `engine_started` carries `wiu_test`, the stop-detection state
  wanted and as the SDK reports it, the SDK's stop timeout and authorization request, and
  `sdk_version` (the engine version resolved at build time, baked by `app.config.ts`);
  `gps_ping` carries `is_moving` and `stop_detection_off`; `handoff` carries `wiu_test`;
  `ux_explainer_shown` carries the physical-activity permission state (F-27).
- LLD NOTE: `stopTimeout` is not set anywhere, so the vendor default of 5 minutes governs. The run
  sheet's locked stop is 8 minutes.
- KNOWN LIMIT OF THE INSTRUMENT: the app's own 60-second heartbeat check (D88) can push the engine
  back to moving. The Brief must separate that (`heartbeat_check.reengaged`,
  `engine_started.heartbeat_reassert`) from the SDK returning to moving by itself.
- TESTS: `tests/wiuTest.test.mjs`, 10 tests. Full suite with dependencies: 337 tests, 335 pass; the
  two failing files (`rlsIsolation`, `beaconAudit`) need a local Supabase stack and fail the same
  way without this change. `tsc`: only the two long-standing `deepLinkAuth.ts` errors.
- RUN SHEET: `docs/rail3/w320_run_sheet.md`.
- NOTICED, not changed: the W231 audible-ping switch, "Send diagnostic log" and "Check for update"
  on Home are not gated by build profile and are present in store builds today.

### W320 review r1 (stride:task-reviewer: changes requested; 0 critical, 4 important, 0 minor)

- IMPORTANT (security), fixed: the first three guards are all publish-time values, so an
  `eas update` run with the flag and profile set could have enabled the switch on a store build.
  Added the embedded-bundle and channel guard, with tests; corrected the comment that claimed
  otherwise.
- IMPORTANT (pattern), fixed: this entry.
- IMPORTANT (acceptance), run sheet: committed now; delivered with the build.
- IMPORTANT (acceptance), Decision Brief: later step, after the walk. Engine version capture added.

### W320 review r2 (stride:task-reviewer: verification round; 0 critical, 2 important, 1 minor)

- No code defect remains; the four r1 fixes verified. The two IMPORTANT items are the ticket's later
  steps (run sheet delivered with the build; Decision Brief after the walk), not changes to make.
- MINOR, fixed: stale "three conditions" comment in `wiuTestFlag.ts`.
- OPERATING RULE from the review: never run `eas update` on the `wiu-test` channel. A published
  update there would replace the embedded bundle and turn the switch off mid-test.
- Established from code and the expo-updates typings only, not on a device: a fresh install of the
  `wiu-test` build reads channel `wiu-test` and an embedded launch. Run sheet step 3 (the Home row
  is present) is the on-device check.

### W320 build (2026-12-23)

- EAS build `4fffabb4-78ed-420a-8974-775d73ed2bfa`, profile `wiu-test`, commit c6ef4d2, FINISHED.
  Internal APK, package ca.vechelon, name "Vechelon (WIU test)", versionCode 8, engine 5.2.0 as
  resolved from the lockfile at config time (the `sdk_version` telemetry field is the on-device
  confirmation). First Android build of December: 14 of 15 remain.
- Config checks before the build: the `wiu-test` profile resolves to the licensed ca.vechelon
  variant; the `production` profile with the flag set fails config evaluation; `production`
  without the flag resolves as before.
- STATE: built, NOT validated. The switch has not run on a device. Next: the Senior PM's four-leg
  walk per `docs/rail3/w320_run_sheet.md`, then the Decision Brief.
