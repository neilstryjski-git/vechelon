# QA log

Validation records against Pillar III and the sprint briefs. Newest first.

## 2026-11-28 — Walk test on versionCode 6 (Senior PM; a walk with a subway leg, NOT a ride test)

Staging ride 34bd1919 ("Ad Hoc Ride — Lollipop"), before the cutover. Captain's phone in a
pocket on cellular, locked; rider's phone at home on wifi, unlocked, map open. 18:52 to 20:32
UTC. Read from both phones' log lines; times on the phone's own clock where it matters.

| Observation | Result |
|---|---|
| Location engine in the pocket | Ran the whole 100 minutes: 166 fixes, longest gaps 233 s (leaving the house), then 76 to 149 s around the subway leg (19:25 to 19:38) and twice later |
| Delivery, 18:55 to 19:43 | Positions reached the house phone as taken; after each short underground gap delivery resumed by itself |
| **Delivery, 19:43:30 to 20:31:57 (48 min)** | **Nothing reached the server or the house phone.** The engine took 81 fixes in that time. No position write, route write or log line completed. All of it arrived in a burst at 20:31:56 to 20:32:03 (83 positions to the house phone in 6 s), four to five seconds BEFORE the phone was unlocked |
| Stored leader route | Complete after the burst: 147 points, one segment |
| House phone | Stayed up and connected throughout; the Captain's marker had no update for 48 minutes |

Cause of the 48-minute silence: NOT established. The logs fit (a) the phone having no working
data connection until it met the home wifi, and (b) requests hung on a dead connection after
the subway with no timeout (the D76 fetch-timeout work was deferred), released by the network
change. A third candidate, found afterwards: (c) Android suppressing the app's background
network. The phone reported `ignoring_battery_opt: false`, and D76 (closed 2026-07-18) was this
same symptom, resolved then by setting the phones to Unrestricted; waking the screen a few
seconds before the unlock would also explain the release. The logs cannot tell the three apart.
Senior PM could not verify whether the phone had data and said to assume it did. Opened as
**D105** (Stride id 9697, Backlog).
Senior PM afterwards: the phone did have mobile data; he checked the weather in the dog park
and saw the Vechelon map draw the route. The log shows Vechelon in the foreground only at
19:32 to 19:35 UTC and again at 20:32, so that confirms data up to about eight minutes before
the silence began, not during it. It makes cause (a) less likely; (b) and (c) stand.

Route line, Senior PM's observation: very jagged after the burst, later smooth and accurate,
and dashed. Logs: both phones built their line from the burst in arrival order (follower 73 to
146 points in 4 s; Captain's own phone 69 to 139). Each later adopted the stored route (147
points): the Captain's phone at 20:39:06, the follower at 20:49:41 after an app restart (its
battery setting had just been changed to Unrestricted). Same point count, different order, so
the burst very likely arrived out of order; arrival order is not logged, so not proved. Added
to D105. First device sighting of the dashed line on Android.

## 2026-11-28 — Finding on versionCode 6: rider invisible to the Captain until first fix (D104)

Senior PM, setting up a walk test (staging ride 34bd1919, "Ad Hoc Ride — Lollipop"; Captain's
phone on cellular, rider's phone indoors on wifi). The Captain could not see the rider; the
rider could see the Captain. From both phones' log lines (UTC): rider joined 18:46:26; Captain
logged `joined_recv` and had the rider in its roster at 18:46:27, with no stored position to
read; a Beacon raised on the rider's phone stored a position at 18:46:41; the rider's
`engine_first_fix` came at 18:48:18 (1 min 52 s after joining) and the Captain drew the marker
in the same second. Opened as **D104** (Stride id 9696, Backlog): send a position at join.
Not confirmed: whether the Captain's phone showed the Beacon while the marker was missing (the
Senior PM reported a beacon was visible; the Captain's phone logged nothing about it).
Not in versionCode 6.

## 2026-11-24 — D103 device check on versionCode 6 (Senior PM; Play internal testing)

Build `a64c21c0`, version line `embedded c3b73e0 · production`, staging ride 59b7fdf1 ("Ad Hoc
Ride — Quartz"). Phones swapped from the day before: S21 = Captain, S23 = rider. Late joiners
were database-only test participants with a stored position and no ping (a real phone would
also ping and announce itself, which an awake phone acts on at once).

| Check | Result | Corroboration (the phone's own log on staging) |
|---|---|---|
| Join announcement is delivered | Pass | Captain's phone logged `joined_recv` at 03:43:43 UTC when the rider joined |
| Captain's phone locked, stationary late RIDER added, unlock | Pass: marker appeared without reopening the map | Unlock 03:48:55; at 03:48:58 roster and fleet both include the newcomer, source `lastKnown` |
| Rider's phone locked, stationary late RIDER added, unlock | Pass: no marker (a rider never sees another rider) | Roster grew to include the newcomer; seed returned 2 usable positions, never the other rider's |
| Rider's phone locked, stationary late SAG added, unlock | Pass: SAG marker appeared | 03:50:58: roster and fleet include the SAG; the other test rider is in the roster, never in the fleet |
| Captain's phone, stationary late SAG, lock and unlock | Pass (Senior PM) | not read from the log |

| Awake phones: a moving Captain added with NO join announcement | Pass on both phones (Senior PM saw it join) | On the ride 03:59:24; named and drawn on both phones by 03:59:25 |
| Awake phones: a SAG added WITH the join announcement | Pass on both phones | Announcement 04:00:04; `joined_recv` and marker on both phones at 04:00:05, before its first ping |
| A rider's phone never receives another rider's live position | Pass | Rider's phone received 0 of 81 pings from the other test rider; the Captain's phone received 81 |
| Regression: beacon raise and cancel | Pass | Three beacons on this ride: rider's own cancel, Captain's own cancel, Captain cancelling the rider's |

Moving joiners were simulated by REST position pings sent as test accounts
(`~/vechelon-backups/w317-staging/simulate_moving.py`, `simulate_join.py`).

**Senior PM, 2026-11-24: enough to close D103; add it to the ride tests when they resume.** To
re-check on a real ride with three or more phones: a late joiner standing still appears on a
leader's phone after unlock; the same with the late joiner holding an open beacon (never
tried); a late-joining leader appears on riders' phones; a rider's phone never shows another
rider. Also not covered: behaviour after the cutover (the old table-read policy was still open
on staging).

## 2026-11-24 — D103: late joiner standing still missing from the map after unlock

App-only change on `rail3-integration`. No migration. **Built, not validated on a device.**

| Acceptance criterion | Evidence | Status |
|---|---|---|
| A stored position for an account missing from the roster triggers a roster refetch | Unit: `composeFleet` reports `unknownStoredRiderIds` (two cases, incl. departed and live-and-stored) | Unit green; device check owed |
| Resume and reconnect refresh the roster | Debounce logic: unit (`trailingDebounce`, 7 cases: deferred not dropped, one run per window, overdue timer cancelled). Hook wiring: code reading and review r1 | Unit green for the debounce; wiring **not tested**; device check owed |
| `join` is sent and heard on `all` only, rider id and time only | Unit: `channelLayout` routing; payload by code reading | Unit green |
| A rider still never draws another rider | Unit: no roster row = no marker; denial suite in CI | See the CI run on the D103 PR |
| Late joiner standing still (with and without a beacon) appears after unlock | None yet | **Owed: Senior PM on the next build** |

## 2026-11-23 — W317: cutover preparation (in progress)

Phase 0 only. Nothing applied to staging; no build made; nothing run on a device.

| Item | Evidence | Status |
|---|---|---|
| Legacy channel drop is a migration (`20261123020000`) | CI builds the trunk from empty with it; T2.3 on the local stack | See the CI run on the W317 preparation PR |
| The legacy single ride channel can no longer be subscribed to by a rider (acceptance criterion 3) | New case T2.3: a rider and a Captain on the ride are refused `rail3:ride:<id>` by policy | Local stack: expected green. **Staging: red until the cutover** (recorded in `baseline.json` `targets.staging`) |
| Staging state before the cutover | Read-only capture, `~/vechelon-backups/w317-staging/before.json` | Ledger 86 versions; hydration trigger present; both legacy policies present; no active ride, no beacon flag set |

**Phase 1, 2026-11-23 (staging `xybgtbybdhxuwqjfcfkc`, Senior PM approved).** The roster function
(`20261118020000`, with ledger row) and the D50 functions without the policy change (no ledger
row) were applied, each after a rolled-back trial. Checked afterwards by catalog read: all six
new functions are SECURITY DEFINER with `search_path=public`, EXECUTE held by `authenticated`
and `service_role` only (not PUBLIC, not anon); the participant read policy, the hydration
trigger and both legacy channel policies are unchanged. No denial run on staging yet.

**Staging denial run after Phase 1, 2026-11-23.** 48 cases: 41 green, 6 red, 1 error in the
full run. The six red cases are the ones held for the cutover (T2.3, T5.1, T5.2, T5.3, T9.2,
T9.3). The error was T16.2, on a dropped Realtime connection in its control, not on the rule;
a re-run of T16 errored on T16.3 the same way ("transport failure") and a third run passed all
four T16 cases. Rules passing on staging: 13 of 16 (T2, T5, T9 fail until the cutover).
Reports: `~/vechelon-backups/w317-staging/denial-phase1*/`.

**Staging portal, 2026-11-23.** Redeployed from the trunk (version 5c2e2046). Checked by HTTP
only: both staging hosts return 200 and serve the new bundle, which names the staging project
and contains the attendee function calls. **Not checked in a browser as a signed-in user.**

**Device check of versionCode 5, 2026-11-24 (Senior PM; Play internal testing; S23 as Captain,
S21 as rider; staging ride e746e536; before the cutover, so the old table-read policy was
still open).** Build identity confirmed on device (`embedded ff9a88e · production`).

| Step | Result | Corroboration on staging |
|---|---|---|
| Sign-in, sign-out, second sign-in (two ordinary accounts) | Pass | Both accounts signed in |
| Join; map both ways (Captain sees rider, rider sees Captain) | Pass | `fleet_compose` log lines from both phones |
| Roster: rider sees names and leaders' phones only; Captain sees every phone | Pass | none (screen only) |
| Two database-only test participants (a SAG and a rider, stored positions, no pings): Captain's map shows both, rider's map shows the SAG only | Pass after reopening the map | Seed read: Captain 4 positions, rider 3 (never the other rider's). **Finding: D103** (not drawn after a resume; needs a map reopen on this build) |
| Beacon: rider raises and cancels; rider raises, Captain cancels | Pass | `beacon_alerts`: 02:37:21 cancelled by the rider, 02:37:40 cancelled by the Captain |
| End ride closes the map on both phones | Pass | ride status `saved` |
| Ride-start timing (W245), warm and cold | Pass by the Senior PM's judgement ("pass easily"; W245 ruled not needed, 2026-11-24). Numbers not recorded | none |
| Play reviewer account sign-in (password path), lands in the reviewer club, starts an Ad Hoc ride | Pass | Account signed in 02:49 UTC; ride "Ad Hoc Ride — Glacier" created 02:51 UTC in Bikes and Beers — Reviewer Edition |

Observation (Senior PM): force-stopping the app without leaving the ride leaves the marker on
the other phone. That is the designed treatment of signal loss (no departure is announced, so
the last position stays and ages to stopped, inactive, then dark at the club's thresholds:
2, 5 and 15 minutes); only a deliberate Leave or sign-out removes a marker at once.

The two test participants were removed from the ride afterwards. Not covered by this check: a
second rider's view of a beacon (the reduced sheet), SAG on a real phone, and anything after
the cutover.

Still to record here: a signed-in page check of the staging portal, the cutover applies, the
full `denial:staging --strict` run, and the schema comparison. (The versionCode 6 device check
for D103 is recorded at the top of this file, 2026-11-24.)

## 2026-11-23 — W315: riders see every beacon on the ride; reduced sheet; disclosure wording

App-only change on `rail3-integration`. No migration. Not built, not run on a device.

| Acceptance criterion | Evidence | Status |
|---|---|---|
| A rider sees the beacon marker of any beaconing rider, at the live position | Unit: `visibleParticipants` with the beaconing set; `canSeeBeacon`. Server delivery: T4.1, T4.2 (CI and staging) | Unit and server proven; not seen on a device |
| Marker and position disappear on cancel and on ride end | Unit: rider leaves the visible set when the id leaves the beaconing set. Server: T4.3, T4.4 | Same |
| Tapping a beaconing rider as a rider: name, position, beacon state; no phone, no dial | Unit: `sheetMode` reduced, `canSeePhone` false, `beaconPositionLine`. The reduced branch returns before any contact row. Server: T6, T7 (a rider is sent no other rider's phone) | Same; no component render test exists in this repo |
| Captain and SAG unchanged, phone and dial on every rider | Unit: `sheetMode` full for leaders, beacon or not | Unit proven |
| A rider still sees no other rider without an active beacon | Unit (existing R3-10 test still passes); server T2 | Proven |
| A beacon outranks Sleeping on every map | Read of `RiderMarker`: beacon style overrides every tactical state. No test | Read, not tested |
| Disclosure text updated in the same build and matches the server | `WHO_SEES_TEXT` (copy list 1.3) against the W193 layout: position to Captain and SAG; beacon to everyone on the ride until cancel or ride end | Text changed; build pending |
| The PWA roster page shows no beacons | `grep -rl beacon admin/src`: no page or component renders one | Checked by search |

Unit tests: 272 pass (the 2 files that need a live Supabase run in CI). Type-check: only the
two long-standing `deepLinkAuth.ts` errors.

Not yet run: the three manual steps on the ticket (two riders and a Captain on development
builds). They need a new build.

## 2026-11-23 — W193: role-scoped channels, rules T2, T3, T4, T8, T9

Change: migration `20261123000000_w193_role_scoped_channels.sql` and the app's channel
routing. Results from Rail 3 CI on pull request #172 (local stack) and from a run against staging.

**All 16 rules pass on the local stack** (47 cases; the advisory T15.2 aside).

| Case | Before W193 | Local (CI) | Staging | What it proves |
|---|---|---|---|---|
| T2.1 | Fails | Passes | Passes | A rider's position reaches the Captain and no other rider |
| T2.2 | Fails | Passes | Passes | A rider who tries every topic of the ride still gets no other rider's position (refused on crew) |
| T3.1, T3.2 | Pass | Pass | Pass | Riders receive Captain and SAG positions |
| T4.1, T4.2 | Pass | Pass | Pass | Riders receive beacon state, and the beaconing rider's position while it is active |
| T4.3 | Fails | Passes | Passes | After a cancel the server refuses that rider's position on every path riders can hear |
| T4.4 | Fails | Passes | Passes | Same after the ride ends |
| T8.1 to T8.3 | Pass | Pass | Pass | Club admin subscribes and sees beacons; another club's admin and a suspended admin do not |
| T9.1 | Pass | Pass | Pass | Beacon rows reach riders on the ride and the club's admins |
| T9.2, T9.3 | Fail | Pass | Fail | Beacon rows are closed to people off the ride on both. On staging the beacon FLAG is still readable from `ride_participants`: that is D50, not on staging until W317 |
| T1.1, T1.2 | Pass | Pass | Pass | Nobody off the ride joins or sends on any of the five topics |
| T1.3 | Pass | Passes | Not judged | One of five joins timed out on the staging run (before the harness retry below); not re-run |
| T16 | Pass | Pass | Not run | Cross-club isolation |

**Staging apply, 2026-11-23, Senior PM approved ("apply").** Target `xybgtbybdhxuwqjfcfkc`;
production untouched; rolled-back trial first; no active ride, no open beacon at the time.
Evidence: `~/vechelon-backups/w193-staging/`. The migration adds topics and narrows who reads
beacon rows; the Play build's own channel and its two policies are unchanged.

**Why staging was needed.** On the local stack started by CLI 2.89.1, a rider's send on the
crew topic (may send, may not receive) was accepted with HTTP 202 and never delivered. A
diagnostic case showed the Captain joined crew and received their own send, and the rider was
refused the join. The same diagnostic on staging delivered the rider's send. So the hosted
service supports send-without-receive and that older local Realtime does not. CI now starts
its stack with CLI 2.122.1, where the cases pass. The diagnostic case is removed.

**Harness change.** With five topics per ride, one refused join could leave the other joins
on the same socket unanswered (newer local Realtime; once on staging). A timeout is not a
refusal, so `listen` now asks each timed-out topic again on a connection of its own.

**Review r1, 2026-11-23.** Found: beacon rows were readable by the Captain / SAG role alone
(suspended, or never opened the ride). Fixed by migration `20261123010000`; T9.3 now also
tries a SAG with no first-open mark and a suspended SAG, with a control that the same SAG
reads the row normally. That migration is NOT on staging yet. Also added: unit tests for the
channel multiplexer (8), role-read retry, and four more known limits (dev log, 5 to 8).

**Follow-up migration on staging, 2026-11-23, Senior PM approved ("apply").** Target
`xybgtbybdhxuwqjfcfkc`; rolled-back trial first; no active ride or open beacon; production
untouched. Staging run after it: T1.1 to T1.3, T4.1 to T4.4, T8.1 to T8.3, T9.1, T10, T14.1
pass. T9.3 on staging no longer reaches beacon rows as a never-opened or suspended SAG; it
and T9.2 stay red there only for the beacon flag (D50, at W317). Evidence:
`~/vechelon-backups/w193-staging/denial-staging-r1/`.

**Review r2, 2026-11-23.** All nine acceptance criteria met. One important finding, ACCEPTED
FOR NOW by the Senior PM (2026-11-23): D50's participant-row policy and fleet seed admit a
Captain or SAG by role alone, so a suspended or never-opened leader still reads beacon flags
and last positions from the participant rows. Not changed; recorded as a known limit. Five
minor findings fixed or recorded (dev log, limits 7, 9, 10).

**Known limits** (also in the dev log): a socket's send permission is cached at join; the
`all` topic accepts any event name from anyone on the ride (both leak only the sender's own
position); the rider's role is read when the ride opens.

Not yet run: the new app build on a device (it cannot talk to the Play build: different
topics); T1.3 and T16 on staging after the harness change; Race Control on the web (not built).

## 2026-11-22 — D50: participant rows readable to §4.1, rules T5, T6, T7

Change: migration `20261122010000_d50_participant_rows_section_4_1.sql`, three mobile read
sites and two web read sites. Results are from Rail 3 CI on the D50 pull request (local stack).

| Case | Before D50 | After (CI) | What it proves |
|---|---|---|---|
| T5.1 | Fails | Passes | A rider cannot read another rider's phone, position or ping from the table |
| T5.2 | Fails | Passes | Nor by any other path (accounts, embeds, contact function, admin view, roster, fleet seed, attendee list) |
| T5.3 | Fails | Passes | Nobody off the ride reads a rider's phone or position |
| T5.5 (new) | n/a | Passes | Fleet seed: a rider gets positions for leaders and active beacons only; nothing off the ride |
| T5.6 (new) | n/a | Passes | Attendee list: club members get names only; another club gets nothing |
| T6, T7 | Pass | Pass | Riders still read the roster and leaders' phones; Captain and SAG read everything |
| T16 | Pass | Pass | Cross-club isolation holds |

Not on staging: the Play build (versionCode 4) reads the table directly for its roster, fleet
seed and beacon seed, so this waits for the cutover (W317). Not on production.

**Review r1, fixed in the same pull request:** the member calendar's head count (missed read
site), seeds that ran before the join was written, empty-result fallbacks on the web, and
signed-out reads erroring instead of returning nothing. T5.5 now also proves Captain, SAG and
the club admin get a rider's position; T5.6 proves an email-shaped name is withheld, the
calendar counts, the admin and Captain table reads, and a signed-out read.

**Ruled by the Senior PM 2026-11-22 (accepted):** a club admin can read position and ping
columns of their club's participant rows (see the dev log). Every member could before D50.

Not yet run: the changed web pages in a browser; the changed app reads on a device.

## 2026-11-22 — D94: ride scoping on the channel, rule T1

Change: migration `20261122000000_d94_ride_scoped_broadcast.sql`. Results from Rail 3 CI on
pull request #170 (local stack).

| Case | Before D94 | After (CI) | What it proves |
|---|---|---|---|
| T1.1 | Fails | Passes | A club member off the ride cannot subscribe to the ride's channel |
| T1.2 | Fails | Passes | Nobody off the ride (off-ride member, departed rider, member who never opened it) can send on it, by REST or socket |
| T1.3 | Fails | Passes | A rider who has left cannot subscribe again |
| T3.1, T3.2, T4.1 | Pass | Pass | People on the ride still receive leaders' positions and beacon state |
| T8.1, T8.2 | Pass | Pass | A club admin who is not on the ride still subscribes (Race Control); another club's admin does not |
| T16.1 to T16.4 | Pass | Pass | Cross-club isolation holds |

Rules after D94 on the local stack: 12 pass, 4 fail (T2, T4, T5, T9: W193 and D50).

The older isolation matrix (`mobile/tests/rlsIsolation.test.mjs`) asserted the old rule, that
any club member could join a ride's channel. It now asserts the new one: a rider on the ride
joins and sends; a member with an RSVP who never opened the ride is refused.

**Play build (versionCode 4) compatibility, read from the code, not yet seen on a device.**
The app opens the channel at the same moment it writes its join. With D94 on the server, a
first open of a ride (or a rejoin after leaving) is refused once and connects on the app's
own retry about 2 seconds later; the map shows the "CHANNEL DENIED" chip for that moment.
Leaving is unaffected: the app sends its departure message before it writes the departure
mark. The next build opens the channel after the join has settled, so it never sees the chip.

**Review r1 (2026-11-22), fixed in the same pull request.**

| Finding | Fix | Proof |
|---|---|---|
| The admin branch tested the role only, so a suspended or archived admin (who keeps the role) could subscribe to every ride of the club; W304 had refused them | New helper `rail3_ride_admin`: admin role AND `affiliated` status | New case T8.3; SQL gate now evaluates the expression the policy uses |
| A beacon tap before the channel opened did nothing and said nothing | The tap now shows an error saying the beacon did not go out | Read from code; not on a device |
| The participant lookup had no usable index | Plain index on (ride_id, account_id) | CI |

**Known limits, not closed by D94 (carried to W193).**
- T1.3 proves a NEW subscription by a departed rider is refused. Realtime checks at join, so a
  connection admitted earlier and kept open after its rider leaves keeps receiving until it
  reconnects. The app closes its channel on leave; a modified client would not.
- The departure mark is per account. One account live on two devices: when one leaves, the
  other is refused until it re-opens the ride.
- Acceptance criterion 6 (the Play build still connects with D94 on staging) is shown by
  reading the code only. A slow first open can be refused more than once before it connects.

**Staging apply, 2026-11-22 (Senior PM approved "option 1": apply now).** Target
`xybgtbybdhxuwqjfcfkc` named on every command; production untouched. Method as for W311/W312:
Management API, one rolled-back trial (policies read back, no helper left behind), then
`BEGIN; file; schema_migrations row; COMMIT`. No ride was active at the time (one planned
ride, nobody had opened it). Evidence: `~/vechelon-backups/d94-staging/`.

Denial suite against staging (`--target staging --only T1,T3,T8,T16`), zero leftover rows:

| Case | Staging result |
|---|---|
| T1.1, T1.2, T1.3 | Pass (were failing on staging before the apply) |
| T3.1, T3.2 | Pass |
| T8.1, T8.2, T8.3 | Pass |
| T16.2, T16.3, T16.4 | Pass |
| T16.1 | Error, not a D94 result: its in-club control read calls `get_ride_roster` (W313), which is not on staging. The cross-club half did not run. |

**Device check by the Senior PM, 2026-11-22 evening (23 Nov 03:24 to 03:36 UTC), D94 live on
staging.** Galaxy S23 on the Play open-test build (versionCode 4, commit `bbbde56`) as
Captain; Galaxy S21 as rider on the older validation build (`3892439`, not versionCode 4).
Server rows read back from staging for each step.

| Step | Ride | Result |
|---|---|---|
| First open (Captain, S23) | Jigsaw, then Lantern | Connected. On Lantern the Senior PM watched for the "CHANNEL DENIED" chip and did not see it |
| First open (rider, S21) | Jigsaw | Connected; the rider's beacon reached the Captain 34 s after the rider's first open |
| Raise and cancel own beacon (Captain) | Jigsaw | Row written and closed by the Captain |
| Rider raises, Captain cancels | Jigsaw | Row closed by the Captain |
| Leave, then rejoin (Captain) | Jigsaw | Departure mark set 03:28:43, cleared on rejoin 03:31:11 |
| Leave (rider) | Jigsaw | Departure mark set; last position cleared |
| End Ride (Captain, after rejoin) | Jigsaw | Ride saved 03:32:19; no beacon left open |

Criterion 6 (the Play build still connects with D94 on staging): met on the S23, with one
limit. The S23's account is a club ADMIN of Racer Sportif, so the admin branch admitted its
subscribe at once; that is why no chip showed, and the refuse-then-retry path was not exercised
on versionCode 4 itself. That path was exercised by the S21 (an ordinary member, first open,
connected): its build is older, but `useRideChannel.ts`, `rideJoin.ts` and
`backgroundLocation.ts` are byte-identical between `3892439` and `bbbde56`, and
`RideMapScreen.tsx` differs only by the D101 notification prompt. Still not shown: an ordinary
member on a Play-installed versionCode 4 phone. (The "code reading only" notes above predate
this check.)

**Follow-up, same evening (03:41 UTC):** the Senior PM installed the Play build on the S21 and
opened the Lantern ride as the ordinary member. Reported: connected, no "CHANNEL DENIED" chip
seen. Server: that member's row was stamped at 03:41:36 and was still receiving position
writes at 03:46:57. The build on the phone is as reported by the Senior PM; the server does
not record it. This covers the ordinary-member path on versionCode 4.

## 2026-11-22 — W313: roster on the server function, rules T5 to T7

Change: `get_ride_roster(ride)` (migration `20261118020000`), the mobile roster screen switched
to it, and a held migration (`20261118030000`) that drops the staging-only identity hydration
trigger at cutover. The CI database is built from migrations alone, so the hydration trigger
is absent there: these results are the roster working without it.

| Case | Before W313 | After (CI) | What it proves |
|---|---|---|---|
| T5.4 (new) | — | Passes | Through the function: a rider gets no other rider's, guest's or departed rider's phone, no position, no extra columns; a club member off the roster and another club's member and admin get no rows |
| T6.1, T6.2 | Pass (table read) | Pass | Now read through the function: every row by name and state; the Captain's, co-Captain's and SAG's phones |
| T6.3 (new) | — | Passes | The guest is marked roster-only; a rider gets their own phone back; only the three known participation values reach a rider |
| T7.1 to T7.3 | Pass (table read plus contacts function) | Pass | Now through the function: Captain and SAG read every phone, the guest's included; co-Captains read each other's |
| T5.1 to T5.3 | Fail | Fail (expected) | The table itself still returns phones and positions to club members. That is D50, not this ticket |

Source: Rail 3 CI run 45054913692 on pull request #169; zero leftover rows.

Unit tests: `mobile/tests/rosterLogic.test.mjs`, seven new cases for the mapping from the
function result to roster rows per role (29 pass with the roster cache tests).

Not yet run: the roster on a development build as rider, Captain and SAG (manual). Staging:
the function is additive and can be applied; the trigger drop is held for the cutover.

## 2026-11-18 — W312: the `actor_deleted` reason, rule T13

Change: one migration, `20261118010000_w312_beacon_actor_deleted.sql`. Results below are from
Rail 3 CI on the pull request (local stack). Staging is recorded when the migration is applied.

| Case | Before W312 | After (CI) | What it proves |
|---|---|---|---|
| T13.1 | Fails | Passes | Deleting an account turns that person's past cancels into `actor_deleted`; a `ride_ended` row is unchanged |
| T13.2 (new) | — | Passes | A client cannot get `actor_deleted` written, directly or by blanking the actor |

Rule T13 passes on the local stack (Rail 3 CI run 44451287671, pull request #168); zero
leftover rows.

Account deletion with no beacon history: `supabase/tests/w299_account_deletion.test.sql` runs
in the same CI job and passed. The CI database has every migration applied, so the beacon
table and the new trigger exist there; the test's accounts have no beacon rows, so the
deletion's beacon update matches nothing and the deletion completes.

**Staging, 2026-11-22** (Senior PM approved the apply). Trialled in a rolled-back transaction,
then applied on its own and recorded in the migration history (version 20261118010000). Run
against staging afterwards: T13.1, T13.2, T12.1 and T14.1 pass; zero leftover rows. The
ticket's check, closed rows with a blank actor and a blank reason: 0 before, 0 after.
Evidence: `~/vechelon-backups/w311-w312-staging/`.

## 2026-11-18 — W311: beacon insert and cancel tightening, rules T10 to T12

Change: one migration, `20261118000000_w311_beacon_write_guard.sql`. The "After" column is the
result of Rail 3 CI on pull request #166 (local stack, every migration replayed). Staging and
the on-device check on the Play build are recorded below when run.

| Case | Before W311 | After (CI) | What it proves |
|---|---|---|---|
| T10.1 | Fails | Passes | A rider cannot insert a beacon in another rider's name |
| T10.2 (new) | — | Passes | A beacon cannot be inserted already cancelled |
| T11.0 (control) | Passes | Passes | Own rider, Captain and SAG can each still cancel |
| T11.1 | Fails | Passes | A club admin off the ride, or another rider, cannot cancel |
| T11.2 | Fails | Passes | Position, time and rider columns cannot be rewritten |
| T11.3 | Fails | Passes | A closed beacon cannot be re-opened or overwritten |
| T11.4 | Fails | Passes | The canceller recorded is the caller, never blank or someone else |
| T12.1 | Passes | Passes | No client writes `beacon_cancel_reason` |
| T14.1 | Passes | Passes | Ride end still closes open beacons with `ride_ended` |
| T14.2 (new) | — | Passes | A rider's delayed raise after ride end is still recorded, closed with `ride_ended` |
| T16.2 | Fails | Passes | Another club's member cannot attach a beacon to this club's ride |

Rules after W311 on the local stack: 10 pass (T3, T6, T7, T8, T10, T11, T12, T14, T15, T16),
6 fail (T1, T2, T4, T5, T9, T13).

**Staging, 2026-11-22** (Senior PM approved the apply). The migration was trialled in a
rolled-back transaction, then applied on its own and recorded in the migration history
(version 20261118000000). Staging had 0 open beacons. Run against staging afterwards:
T10.1, T10.2, T11.0 to T11.4, T12.1, T14.1, T14.2 and T16.1 to T16.4 all pass; zero leftover
rows; beacon count unchanged at 119. Evidence: `~/vechelon-backups/w311-w312-staging/`
(state before and after, and the run report).

Not yet run: raise, self-cancel and Captain or SAG cancel on the Play build (versionCode 4),
by the Senior PM.

Also recorded: staging was set to private realtime channels only on 2026-11-18 (Senior PM
approved). Checked on staging the same day: T3, T4.1 and T8 pass (private channels work) and
T15.2 passes (a public channel is refused). Production is owed the same setting at Gate B.

## 2026-11-18 — W310: public web `ride:<id>` channel, rule T15

Finding: the channel had one subscriber and one sender in the web app, both dead code (never
imported). Nothing in mobile, the Worker or the edge functions used it. Detail and payload
fields: `docs/rail3/sprint2/brief_section8_answers.md`, item 3.

Change: both files deleted. No behaviour changes, because nothing ran them.

| Case | Before W310 | After W310 | What it proves |
|---|---|---|---|
| T15.1 | (provisional probe, failed) | **Passes** | No app source opens a realtime channel without `private: true`, and none names a `ride:` topic. Shown to fail when the old hook is put back |
| T15.2 (advisory) | — | Fails | The Realtime service still relays a public channel between unauthenticated clients. Outside rule T15: nothing in the product sends on one. Turns green when the project is set to private channels only |

Rule T15 now passes. Baseline after W310: 7 rules pass, 9 fail (39 cases: 19 green, 20 red,
one of the red advisory).

Web pages: the web build gate passed with the two files removed. No page imported them, so
there is no page behaviour to re-test. Web Race Control is not on the trunk (see the answers
file), so the ticket's manual Race Control step has nothing to run against.

## 2026-11-18 — W309: denial suite T1 to T16, baseline before enforcement

Suite: `mobile/tests/denial/` (38 cases across 16 rules; see its README). Source of the rules:
Sprint 2 brief §4, Pillar II §2, §3 Feature 2, §4.1, Ledger SD-011 and §16.1, Pillar III R3-78,
DoD-12, V-012.

Channel layout under test: one private channel per ride, open to every affiliated club member
(before W193).

### Baseline per rule

| Rule | Before enforcement | What the run showed | Closed by |
|---|---|---|---|
| T1 | **Fails** | A member off the ride, and a rider who has left, can subscribe. Broadcasts from an off-ride member, a departed rider and a never-opened participant are all delivered, by REST and by socket | W193, D94 |
| T2 | **Fails** | A rider's socket receives another rider's position | W193 |
| T3 | Passes | Rider receives Captain and SAG positions. Passes only because the one channel carries everything; it becomes a real proof when T2 turns green beside it | must stay green through W193 |
| T4 | **Fails** | Beacon state and the beaconing rider's position reach riders (passes, same caveat as T3). They do not stop on cancel or on ride end, on a connection that was open at the time or on a fresh one | W193 |
| T5 | **Fails** | A rider on the ride reads another rider's phone, last position and last ping from `ride_participants`, and again through `ride_participants_pa_view`. So do an off-ride member, a departed rider and a never-opened participant | D50 |
| T6 | Passes | A rider reads every row's name and state, the guest included, and the leaders' phones. Passes through the same over-wide read T5 fails on; it must stay green when D50 closes T5 | W313 keeps it green |
| T7 | Passes | Captain and SAG read every phone, the guest's included; co-Captains read each other's. Members' phones come from `get_ride_roster_contacts`; a guest's comes from the participant row | must stay green through D50 |
| T8 | Passes | Club admin subscribes and sees a beacon; another club's admin is refused. The admin half passes only because any member may subscribe | must stay green through W193 |
| T9 | **Fails** | An off-ride member and a departed rider read the ride's beacon rows and flags. A participant who never opened the ride reads beacon rows and flags and can subscribe | W193, D94, W311 |
| T10 | **Fails** | A rider inserted a beacon in the Captain's name | W311 |
| T11 | **Fails** | Another rider, an off-ride member, a never-opened participant and a club admin each cancelled a rider's beacon. Non-cancel fields can be rewritten, a closed beacon re-opened or overwritten, a cancel written with no actor or with someone else as actor. The permitted cancels (own rider, Captain, SAG) work | W311 |
| T12 | Passes | No client could set `beacon_cancel_reason`, on insert or update (D81 guard) | — |
| T13 | **Fails** | After deletion the person's past cancel reads reason `null`, not `actor_deleted`. The `ride_ended` row is left alone | W312 |
| T14 | Passes | Captain ends the ride: the open beacon closes with `ride_ended`, the ender recorded, beacon flags cleared. Built in D81 | — |
| T15 | **Fails** (provisional) | An unauthenticated listener on the public `ride:<id>` channel received a position sent to it. Probe only; W310 owns the finding and the final test | W310 |
| T16 | **Fails** | Cross-tenant reads are all refused in both directions, as are channel joins, broadcasts, telemetry writes, and a channel for a ride that does not exist. One write gets through: a member of another club can insert a beacon row under their own club that points at this club's ride | W311 |

Six rules pass and ten fail (18 cases green, 20 red, 0 errors).

### Where it ran

| Target | Result |
|---|---|
| Local stack, migration-only database (Rail 3 CI run 44426316001) | Baseline above |
| Local stack, seeded database (run 44423732591, an early version of the suite; diagnostic step since removed) | Same result per rule |
| Staging `xybgtbybdhxuwqjfcfkc`, 2026-11-18 (Senior PM approved the run) | Identical to the baseline, case for case. No staging exception was needed |

### Staging run

One run, about two minutes. It created two test clubs, twelve test users (one more deleted by
T13 as designed), three test rides and their rows, all marked `w309`, and removed them. Counted
afterwards by the runner and again by a separate `--sweep`: zero test clubs, accounts, rides,
participant rows and auth users. No real club, member or ride was read into a test or written
to; the only rows created on staging since 2026-11-15 are two real ad hoc rides and one real
sign-in, none from today. Report copy: `~/vechelon-backups/w309-denial/`.

The hydration trigger that staging still carries (recorded exception until W313 / W317) did
not change any result: the fixtures write name and phone on participant rows the way the app
does at join, so local and staging start from the same data.

### Findings beyond the expected baseline

1. **T16 was expected to pass and does not.** The beacon insert policy checks only that the
   caller is affiliated with the row's `tenant_id`, not that the ride belongs to that club. No
   read crosses a club boundary. Recorded on W311, which tightens that insert.
2. **`ride_participants_pa_view` is a second path to a rider's phone and position** for an
   ordinary rider. D50 has to close it along with the table policy.
3. **A club admin who is not on the ride can cancel a rider's beacon.** Pillar II names the
   own rider, the Captain and the SAG only.

4. **A rider also reads another rider's email** from `ride_participants`. The brief's T5 lists
   phone, last position and last ping, so the test does not fail on email; it is noted here
   for D50.

### Not covered

- A rider who was connected, then left the ride, and keeps the socket open. Realtime caches
  authorization per connection, so whether that connection can be cut off is a W193 design
  question. The suite tests a departed rider joining and sending afresh.
- `rail3_breadcrumb` (the leader route): no case writes or probes it.

- The fourth participation value (tracks only while the app is open), which §4.1 gives to
  Captain and SAG only. It has no server field to test yet.
- T14 "cleared from every map": the server side is tested (row closed, flag cleared). What a
  device draws is app behaviour and is not asserted here.
- T13 runs the deletion routine as the service role, not through the `delete-account` function.
- T15 is a probe until W310 reports.
