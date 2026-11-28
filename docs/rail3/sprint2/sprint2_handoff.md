DRAFT 2026-11-28 — cutover sections to be filled after Phase 4

# Rail 3 Sprint 2 (G37): Sprint Handoff

Project: Vechelon Rail 3 | Goal: G37, board 116 | Base branch: `rail3-integration` | Compiled: 2026-11-28 | Status: DRAFT, a Hands working artifact and not Bedrock

**Goal sentence (ratified 2026-11-15, Ledger §16.10):** "Enforce the Pillar II §4.1 visibility and contact rules on the server, as amended at this session's MACD sync, and prove it with denial tests on a staging database rebuilt from the merged trunk."

**What this document is for.** It is one of the three inputs for shaping the next sprint, alongside the Senior PM's UAT and the running backlog. Sprints are planned just-in-time, so this document does not propose a Sprint 3 plan or goal.

Primary sources: the entries dated 2026-11-15 onward in `mobile/log_of_changes.md`, `qa_log.md`, `mobile/tests/denial/baseline.json`, and the three files beside this one (`decision_brief.md`, `brief_section8_answers.md`, `voice_tone_copy_list.md`). Where those sources are silent this document says "not recorded".

Tickets: W307–W317, W193, D94, D50, plus D103 (found on the W317 device check) and W245 (a G27 ticket, closed as not needed).

---

## 1. Status: built vs validated

**Headline.** The sprint is test-validated and device-checked. **It is NOT field-validated.** Field ride tests are on hold by the Senior PM's decision, so nothing in this sprint has been seen on a real ride.

Two further limits on that headline:

- **The staging cutover (Phase 4) has not happened.** Three changes are still unapplied on staging. Until they are, three of the sixteen rules (T2, T5, T9) fail on staging in six cases, and the brief's "Done means" line (every rule proved on the staging database) is not met.
- **Every device check so far ran before the cutover**, with the old table-read policy still open on staging. Nothing has been checked on a device against the fully enforced server.

| State | Tickets |
|---|---|
| Code merged to `rail3-integration` | All code tickets: W307–W313, W315, D94, D50, W193, D103, and the W317 preparation. PRs #161 and #163–#176 |
| Completed in Stride | All except W317. The logs record the completion calls for W308, W309, W310, W313, D50, W193 and W315, D103 as Done on 2026-11-28, and W245 as closed. For the others the Stride state is not recorded in the logs |
| In progress | **W317** (the cutover). Phases 0 to 3 done; Phase 4 not started |
| Test-validated on the local stack (CI) | All 16 rules pass on a database built from migrations alone (48 cases; the advisory case T15.2 is red there by design) |
| Test-validated on staging | 13 of 16 rules (run of 2026-11-23, after Phase 1). T2, T5 and T9 wait for the cutover |
| Device-checked, before the cutover | W308 and D94 on versionCode 4; W313, W193, D50's app reads, beacon raise and cancel, End Ride and the reviewer sign-in on versionCode 5; D103 on versionCode 6 |
| Built, device check not recorded | **W315's reduced beacon sheet** (a rider viewing another rider's beacon) and the new disclosure wording as shown on a device. The versionCode 5 check lists the reduced sheet as not covered, and the versionCode 6 check does not mention it |
| Built, not checked in a browser | D50's changed web pages; the redeployed staging portal as a signed-in user |
| Not validated anywhere | Anything on a real ride; anything on a device after the cutover |

**Build state.**

- **versionCode 6** is the open-test candidate: EAS build `a64c21c0-6420-47fb-8954-228567674723`, production profile (AAB, `ca.vechelon`, staging-backed), commit stamp `c3b73e0`. Built from branch `W317` at `88188b7`; `mobile/src` is the trunk's at `90cd1d2`.
- On 2026-11-28 the Senior PM promoted versionCode 6 from Play internal testing to open testing and sent it for Google's review, together with the listing and declaration wording changes (copy list rows 4.2, 4.3 and 4.4). Outcome of the review: not recorded.
- The declaration video was **not** re-recorded (Senior PM's decision). It shows the earlier build's wording for the second paragraph of the disclosure and the second line of the tracking notification. The prominent disclosure sentence is unchanged.
- **versionCode 5** (build `801c2d1d-df8f-4978-9841-e42bbda5d0fc`, stamp `ff9a88e`) stays on the internal track as a check build and is not promoted.
- **versionCode 4** is the build on Play open testing until Google clears versionCode 6. A new build and versionCode 4 cannot see each other on a ride (different channel topics).
- EAS Android builds in November: 6 of 15 used.

**Staging state (`xybgtbybdhxuwqjfcfkc`) on 2026-11-28.**

- Migration ledger: 87 rows of the trunk's 90.
- Applied by W308 on 2026-11-15: a ledger repair for two old migrations, then one push of six migrations (two earlier ones and W308's four), dry run first.
- Applied afterwards, each as a single file after a rolled-back trial, each on the Senior PM's approval: W311 and W312 (2026-11-22), D94 (2026-11-22), W193 and its review follow-up (2026-11-23), the W313 roster function (2026-11-23).
- Applied without a ledger row (Phase 1, 2026-11-23): the D50 functions and grants, without D50's policy change.
- Realtime set to private channels only (2026-11-18).
- Staging portal Worker `vechelon-web-staging` redeployed from the trunk at `3458417` (version 5c2e2046; rollback is 4591d115 of 2026-09-23).
- Production (`drktcxggaizkbvqccfhp`) was not changed by any step of this sprint. One read-only count was run on it by the Senior PM (W316, reading 5).

### Cutover (Phase 4)

**TO FILL AFTER CUTOVER.**

Not applied on staging as of 2026-11-28:

| Order in the rehearsal | File | What it does |
|---|---|---|
| 1 | `20261122010000_d50_participant_rows_section_4_1.sql` (whole file) | Closes the member branch of `participant_tactical_select`; writes the ledger row for the functions already applied |
| 2 | `20261118030000_w313_drop_identity_hydration_trigger.sql` | Drops the staging-only hydration trigger and function. Refuses to run unless the session sets `rail3.w317_cutover = 'yes'` |
| 3 | `20261123020000_w317_drop_legacy_ride_channel.sql` | Drops the two legacy `rail3:ride:<id>` channel policies |

Rehearsal, 2026-11-28: each of the three ran clean inside a transaction forced to roll back. Nothing was applied: the ledger still had 87 rows, and the trigger and both legacy channel policies were still present.

These three changes cut versionCode 4 off (its direct table reads, its roster names, its channel). The agreed plan is that they run only after the Play open-test release, each on the Senior PM's OK at that step. The dev log of 2026-11-23 also says the cut-off steps wait for the background-location declaration review to clear; whether it has cleared is not recorded.

| To record | Value |
|---|---|
| Date and time of each apply | TO FILL AFTER CUTOVER |
| Senior PM approval for each step | TO FILL AFTER CUTOVER |
| Staging ledger after the applies (expected 90) | TO FILL AFTER CUTOVER |
| State read back (policy text, trigger absent, legacy policies absent) | TO FILL AFTER CUTOVER |
| Schema comparison, staging against the trunk | TO FILL AFTER CUTOVER |
| Device check on versionCode 6 after the cutover | TO FILL AFTER CUTOVER |
| versionCode 4 behaviour after the cutover, if observed | TO FILL AFTER CUTOVER |
| Evidence folder | TO FILL AFTER CUTOVER |

### Final denial run

**TO FILL AFTER CUTOVER.**

Last staging run on record (2026-11-23, after Phase 1): 48 cases, 41 green, 6 red, 1 error. The error was T16.2 on a dropped Realtime connection in its control; a re-run errored on T16.3 the same way and a third run passed all four T16 cases.

`baseline.json`, `targets.staging`, as it stands:

| Case | Staging entry | Clears when |
|---|---|---|
| T2.3 | red | The legacy channel drop is applied |
| T5.1, T5.2, T5.3 | red | The D50 policy is applied |
| T9.2, T9.3 | red | The D50 policy is applied (beacon flags read from `ride_participants`) |
| T15.2 | green (advisory) | Stays. Staging is private-channels-only; the local stack has no such setting, so the case is red there |

Every `targets.staging` exception except T15.2 is to be removed in the cutover's closing change.

| To record | Value |
|---|---|
| `npm run denial:staging -- --strict` result, per rule | TO FILL AFTER CUTOVER |
| Cases green / red / error | TO FILL AFTER CUTOVER |
| Leftover test rows | TO FILL AFTER CUTOVER |
| `baseline.json` staging exceptions removed (commit) | TO FILL AFTER CUTOVER |
| Report location | TO FILL AFTER CUTOVER |

---

## 2. Per-ticket one-liners

| Ticket | PR | One-liner | State, and what is still owed |
|---|---|---|---|
| W307 | #161 | Merged `master` (115 commits) into `rail3-integration` so one branch holds every migration in one order. Code only. | CI built the trunk from empty and passed. A page-level check of the merged admin portal was owed and is still owed (see W317) |
| W308 | #163 | Brought staging level with the trunk in place: ledger repair, six migrations, three helper bodies re-stored. No reset, no data change. | Schema comparison clean apart from recorded exceptions. Senior PM handset check on versionCode 4, 2026-11-15, passed. Creating a ride from the app and joining as a second rider were not exercised in that check |
| W309 | #164 | Denial suite T1 to T16 (`mobile/tests/denial/`), the recorded baseline, and `qa_log.md`. Test code and CI only. | Baseline run on CI and on staging gave the same result case for case. No device step |
| W310 | #165 | The public web `ride:<id>` channel was dead code; both files deleted. T15.1 is a source check, T15.2 an advisory wire probe. | Rule T15 passes. No page imported the files, so no page check applies |
| W311 | #166 | Beacon write guard: insert as yourself, on a ride of that club; cancel by the rider, Captain or SAG; cancel fields only. Migration 20261118000000. | T10 to T12 pass on CI and on staging. The entry lists raise and cancel on versionCode 4 as not yet run; the D94 device check of the same day did raise and cancel beacons on versionCode 4, and the W311 entry was not updated |
| W312 | #168 | `actor_deleted` reason when the server removes a closed beacon's actor. Migration 20261118010000. | T13 passes on CI and on staging. Server-only; no device step |
| W313 | #169 | `get_ride_roster`: one server function for every role; the mobile roster reads it. A held migration drops the hydration trigger at cutover. | Function on staging since 2026-11-23. Roster checked on versionCode 5 (rider sees names and leaders' phones only; Captain sees every phone). **Trigger drop not applied** |
| W314 | #167 | Sprint 2 Voice & Tone copy list. | Passed whole by the Senior PM on 2026-11-23, row 3.7 included. Row 1.7 (iOS strings) was added after the pass and is not covered by it |
| D94 | #170 | Ride scoping on broadcast subscribe and send: on the ride, or an affiliated admin of the ride's club (receive only). Migration 20261122000000. | T1 passes on CI and on staging. Device-checked on versionCode 4 on 2026-11-22, the ordinary-member path included |
| D50 | #171 | Participant rows readable to §4.1: the member branch removed; fleet-seed and attendee functions added; three mobile and two web read sites moved. Migration 20261122010000. | T5 passes on the local stack. On staging only the functions are applied; **the policy change is not applied**. The app's new reads ran on versionCode 5 and 6 with the old policy still open. Changed web pages not checked in a browser |
| W193 | #172 | Four role-scoped channels per ride (crew, lead, all, sos); beacon rows narrowed. Migrations 20261123000000 and 20261123010000. | T2 and T4 pass on CI and on staging; T9.2 and T9.3 stay red on staging until D50's policy. Device-checked on versionCode 5 and 6: on one check a rider's phone received 0 of 81 pings from another rider and the Captain's received 81 |
| W315 | #173 | Riders see every beacon on the ride with a reduced sheet (no phone, no dial); disclosure, notification and refusal wording from the passed copy list. App only. | In versionCode 5 and 6. Unit tests pass. **The reduced sheet on a device: not recorded.** No component render test exists |
| W316 | #174 | Decision Brief: the five readings of brief §8. Read-only. | Delivered (`decision_brief.md`). Reading 5 is false as written; see section 3 |
| W317 | #175 (preparation) | The cutover. Phase 0 preparation, Phase 1 additive staging writes and portal redeploy, Phase 2 builds, Phase 3 Play submission. | **In progress.** Phase 4 (the three cut-off changes), the strict denial run, the schema comparison and the signed-in portal walk are owed |
| D103 | #176 | A late joiner standing still was missing from the map after unlock. Roster now refreshes on resume, reconnect, an unknown stored position, and a new `join` announcement. App only. | Device-validated on versionCode 6 on 2026-11-24 with simulated late joiners; approved by the Senior PM. A re-check on a real ride with three or more phones, including a late joiner holding an open beacon (never tried), is deferred to when ride tests resume |
| W245 | none | G27 ticket (ride-start timing). | Closed as not needed on the Senior PM's ruling, 2026-11-24: ride start passed on versionCode 5 by his judgement. Numbers not recorded |

---

## 3. Discoveries (codebase facts and surprises found while building)

**Staging and the trunk**
- **Staging differed from the trunk in six ways, not three.** Ledger v1.2.0 lists three staging-only objects. The W308 comparison found three more:
  - `trg_sync_account_to_participants` on the trunk compares `rides.status` to enum values that do not exist and fails every profile edit. Staging had dropped it by hand. Now a migration.
  - `rail3_breadcrumb` on a trunk-built database granted ALL to anon and authenticated. Now a migration.
  - Three helper function bodies were typed by hand on staging with the same logic and different text.
- **Differences left after W308:** the hydration trigger and function (until the cutover), extensions `pg_net` and `pg_graphql` (the local stack enables them, no migration creates them), and the `branding` storage bucket (a data row on staging only).
- **Re-running one old migration would have destroyed data.** `20260704000000_w251_pending_members` would have dropped `pending_members` and its 9 rows; it was marked applied instead.
- **The D96 restrictive policy on `rides` is AND-ed with the Captain end-ride policy.** A Captain who is neither an approved member nor an admin of the ride's club cannot end an active Rail 3 ride. Found, not fixed (Gate A).
- **`supabase/seed.sql` leaves CI with looser grants than any hosted database.** It re-grants EXECUTE on every public function and re-revokes only a listed few. Found, not fixed (Gate A).
- **The `gpx-routes` storage bucket exists on production only.** No migration creates it. Found, not fixed (Gate A).
- **The staging portal had not been deployed between 2026-09-23 and the W317 redeploy of 2026-11-23.** That redeploy carried two months of `master` web changes to staging for the first time.

**What the baseline run showed (before enforcement)**
- Six rules passed and ten failed. T3, T6, T7 and T8 passed only because the one club-wide channel and the over-wide table read carried everything.
- **T16 was expected to pass and did not.** A member of another club could insert a beacon row under their own club that pointed at this club's ride. Closed by W311.
- **`ride_participants_pa_view` was a second path to a rider's phone and position.**
- **A club admin who was not on the ride could cancel a rider's beacon.** Closed by W311.
- **A rider could also read another rider's email** from `ride_participants`. Rule T5 does not list email; noted for D50.

**Realtime**
- **`createClient({ accessToken })` alone does not authenticate the socket for a private channel** in supabase-js 2.108. `realtime.setAuth(token)` is needed first. Without it every private join is refused and every denial passes for the wrong reason.
- **Receive permission is decided once, at join, and cached for the connection. Every REST broadcast is checked when sent.** This is why the layout has four topics and why anything that must stop at a moment in time is a send rule.
- **Send-without-receive depends on the Realtime version.** The local stack started by CLI 2.89.1 accepted such a send with HTTP 202 and never delivered it. Staging and the 2.122.1 stack deliver it. Cause not isolated.
- **Realtime is unreachable for a short while after `supabase db reset`,** and sometimes never answers again until its container is restarted.
- **A REST send refused by policy is answered 202.** The sender cannot tell refusal from delivery.
- **Both projects relayed public channels** when W310 looked (`private_only` unset). Staging is now set; production is owed the same at Gate B.

**App and web**
- **The public `ride:<id>` channel code was never imported** by any page, on the trunk, on `master`, or on the unmerged Race Control branches.
- **Web Race Control is not on the trunk.** It exists only on unmerged branches (`W190`, `W192`, `w273-web-lastknown`). The club-admin channel access is proved on the server by T8 and by nothing else.
- **The app printed raw server error text to riders in three places.** W315 sends two of them (copy list rows 3.3 and 3.5) to the log only. The roster screen's message (row 3.6) is not among the rows W315 records as applied.
- **The app's join writes `display_name = name ?? email`,** so an email could have reached riders as a name. The roster and attendee functions withhold any name containing `@`.
- **The map kept its own copy of the roster,** read at open and re-read only on a live ping from an unknown rider. That is D103.
- **Force-stopping the app without leaving the ride leaves the marker on other phones.** This is the designed treatment of signal loss, not a defect.
- **The foreign key on `beacon_cancelled_by` is ON DELETE RESTRICT,** not SET NULL as the W312 ticket said.

**Decision Brief readings (W316)**
- **Reading 5 is false as written: three production accounts hold two or more memberships.** The Senior PM states all three are his own, reused for testing, and decided on 2026-11-23 that they stay as they are. This was not checked against the data (the ticket allowed a count only). A later run of the count will return 3.
- **Three of Pillar II Feature 4's four Sleeping conditions are not built:** the state is not stored, the leaders' sheet shows no age of position, and there is no Race Control. Flagged, not fixed; the brief lists Sleeping as later work.
- **`beacon_active` is reset at ride end** by a trigger. The retention purge does not touch the flag itself, but it can end a ride left active over 24 hours, which resets it the same way.

**Process and tooling**
- **The repo's Stride hooks branch off `master` and open a pull request against `master`.** Claims and completions were sent from python urllib all sprint; worktrees and PRs were made by hand.
- **A `mobile/node_modules` symlink was committed by mistake** (W311) and removed; `.gitignore` now matches a link.
- **No Docker and no usable browser on the workstation.** From-empty proofs come from CI; page checks could not be made locally.
- **The dev log's Phase 1 finding refers to a "W307/W308 page check of 2026-11-16".** No such check is recorded in either log; the W307 and W308 entries both say the page check was owed.

---

## 4. Deviations from spec (recorded on tickets and in the log)

| Ticket | Deviation | Why |
|---|---|---|
| W308 | Staging was reconciled in place, not rebuilt. The brief says "rebuild staging". | No reset and no data change; the schema comparison is the proof of equivalence. |
| W309 | A plain Node runner, not `node:test`. | The suite must report red rules without failing the build, and fail the build when a result differs from the baseline in either direction. |
| W310 | Rule T15 is proved by a source check (T15.1). The wire probe (T15.2) is advisory and never gates. | Whether a project relays public channels is a project setting, outside the code. |
| W311 | No participant check on a beacon insert: a member not on the ride can still raise their own beacon on a club ride. | The ticket and brief item 6 do not ask for one. |
| W312 | A trigger sets `actor_deleted`, not an edit to `delete_account_data`. Any server update that removes an actor from a closed, reasonless row is marked so. | The 280-line deletion function is not forked for one line; it is the only such writer. |
| W313 | One roster function for every role. Brief item 8 describes the contacts function plus a rider-facing version. | The phone rule is one expression; two functions would have to agree on names and row sets. `get_ride_roster_contacts` is untouched. |
| W313 | A departed rider, and a member who never opened the ride, keep roster access and read it as riders do. | They have a participant row. |
| D94 | Club admins receive but do not send. After a ride ends its participants are still admitted to the channel. | Nothing in Race Control sends. The ride-end `depart` message needs the admission. |
| D50 | **A club admin reads whole participant rows of their club's rides, position and ping columns included.** The brief says nobody but Captain and SAG reads another rider's last position or ping. | RLS is per row and the web admin pages need the rows. Ruled by the Senior PM on 2026-11-22: accept and record. Whether a Pillar V amendment is owed for it is not recorded. |
| D50 | The Captain and SAG branches admit by role alone (known limit 11, section 5). | Accepted for now by the Senior PM, 2026-11-23. |
| D50 | Web read sites fall back to the table read when a function is absent or returns nothing. | The same web code runs against a database without D50. |
| W193 | Four topics per ride. | Pillar II §2 leaves the layout to the Hands. The reasoning is in section 3 (Realtime). |
| W193 | The legacy `rail3:ride:<id>` channel was left in place and its removal held for the cutover. | The Play build (versionCode 4) uses only it. |
| W193 | CI test stack moved from CLI 2.89.1 to 2.122.1. | The older local Realtime does not deliver a send from someone who may not receive. The deploy pin is unchanged. |
| W315 | The policy sentence `DISCLOSURE_TEXT` (copy list 1.2) is unchanged. | "To your club" already covers the widened rule, and the Play declaration quotes it. |
| W315 | The two iOS permission strings still carry the old "Captain and SAG" wording. | They were not on the passed list (now row 1.7). Android does not show them. |
| W315 | Copy list section 5 (carried from Sprint 1) was not applied. | Not built this sprint. |
| W316 | Reading 5 rests on a count run by the Senior PM and on his statement about the three accounts. | The ticket allows a count only; no row was read. |
| W317 | The D50 functions were applied to staging without their ledger row and without the policy change. | So versionCode 4 kept working. The whole file runs at the cutover and is idempotent. |
| W317 | Two EAS builds, not the one agreed in the Phase 0 plan. | D103 was found on versionCode 5 and ruled to be fixed before the open test. Senior PM approved the second build. |
| W317 | Play internal testing first, open testing afterwards. | Senior PM, in session. |
| W317 | The declaration video was not re-recorded although the disclosure's second paragraph changed. | Senior PM's decision. If Google rejects on the video, re-record on versionCode 6. |
| W317 | Data Safety row 4.6 was not changed. | The form already says what the staging retention job does (see section 7, question b). |
| D103 | A new broadcast event `join` on the `all` topic, carrying rider id and time only. | The event layout is the Hands' LLD (Pillar II §2). No position; the payload is never used as data. |

---

## 5. Recorded-but-unfixed minors and residues

**Known limits, as numbered in the dev log (W193 entry).** All eleven are carried.

1. A socket's send permission is cached at join. A modified client that joined `sos` during its beacon could keep sending its own position there over the socket after a cancel, until it reconnects. Leaks only the sender's own data.
2. The `all` topic accepts any event name from anyone on the ride, so a modified client can put its own position on it. Leaks only the sender's own data.
3. The rider's role is read when the ride opens. A mid-ride promotion takes effect on the channels at the next resume (corrected by review r1 from "at the next open").
4. Race Control web is not built (Senior PM, 2026-11-22: later). The admin rules exist on the server and are proved by T8.
5. A Captain or SAG who raises a beacon sends position on `lead` only. A club admin joins `all` and `sos`, so would get that beacon without a moving position. To settle when Race Control is built.
6. The `sos` send rule reads the rider's beacon flag, which the app writes beside the alert. If that write fails, riders see the beacon without live position (leaders still get it on `crew`) until the flag is re-asserted.
7. A demoted leader's sends are refused at once. A `crew` subscription already joined keeps delivering riders' positions until that socket rejoins, at the latest the next resume.
8. A REST send refused by policy is answered 202, so the app cannot tell refusal from delivery.
9. A refused topic keeps retrying on purpose (a refusal can be transient), capped at 15 s with jitter.
10. Until the first-open mark lands, a Captain or SAG cannot read beacon rows, so a cancel they attempt matches no row: the flag clears, no cancel is broadcast, and the row stays open until ride end closes it.
11. **D50's participant-row policy and fleet seed admit a Captain or SAG by role alone.** One who is suspended, or who never opened the ride in the app, still reads beacon flags and last positions from `ride_participants`, though refused on every channel and on beacon rows. T9.3 proves rows and channels for a leader, not flags. **Accepted for now by the Senior PM, 2026-11-23; not changed.**

**Other limits and residues, by ticket**

- **D94:**
  - A connection admitted earlier and kept open after its rider leaves keeps receiving until it reconnects. The app closes its channel on leave; a modified client would not.
  - The departure mark is per account. With one account live on two devices, when one leaves the other is refused until it re-opens the ride.
  - On versionCode 4 a first open can be refused once and connect on retry about 2 s later. The Senior PM did not see the chip on either phone.
- **D50:**
  - `rail3_ride_admin` requires affiliated status; the web's admin flag and `is_tenant_admin` test the role only. A suspended admin keeps the admin menu but reads only their own participant rows.
  - The changed web pages have not been checked in a browser.
- **W313:**
  - A roster-cache slot written by an older build can still hold other riders' phones (encrypted, never shown) until the next load overwrites it.
  - Comment corrected in review: nothing calls `get_ride_roster_contacts` today.
- **W310:** the store actions the deleted files called are left in `useAppStore.ts`.
- **W315:**
  - The iOS permission strings (copy list row 1.7) need wording before any iOS build.
  - "A beacon outranks Sleeping on every map" is by code reading; no test.
  - No component render test exists for the reduced sheet.
- **W316 flags:** the three unbuilt Sleeping conditions; the Captain's and SAG's full sheet shows no age of position.
- **D103:**
  - versionCode 4 and 5 neither send nor act on `join`.
  - A phone in a pocket misses the announcement by design; the resume and unknown-position refreshes cover it.
  - The hook wiring for resume and reconnect has no automated test.
  - Late joiners in the device check were database-only test participants and REST-simulated pings, not real phones.
- **W309, not covered by the suite:**
  - A rider who was connected, then left, and keeps the socket open.
  - `rail3_breadcrumb` (the leader route): no case writes or probes it.
  - The fourth participation value; it has no server field to test.
  - What a device draws at ride end (T14 tests the server side only).
  - T13 runs the deletion routine as the service role, not through the `delete-account` function.
- **W317:**
  - A Realtime connection drop made T16.2 and then T16.3 error on staging on 2026-11-23. Each T16 case passed that day; treated as a flake, not a rule failure.
  - The portal build leaves untracked files under `public/` in the worktree; not committed.
  - `baseline.json` still carries the header `"layout": "single-channel, club-wide (pre-W193)"`, which describes the first recording, not the present layout.
- **W307:** the comment in migration `20260917000000` saying no RESTRICTIVE policy exists on `rides` is now wrong.
- **Pre-existing:** the two `deepLinkAuth.ts` type errors (unchanged across the sprint).

---

## 6. Deferred out of the sprint

**By the brief (§5), ruled and unscheduled:**

- The production migration, Supabase Pro, the fallback club, config de-staging.
- The inactivity close that replaces the D100 24-hour sweep. The sweep stays live as a known nonconformance.
- The D100 change from clearing beacon coordinates to deleting the row at 30 days.
- The D100 change moving breadcrumb deletion to 4 hours after ride end.
- Sleeping conditions, the background-tracking-off indicator, the fourth roster value, the co-Captain map alignment.
- Multi-membership. EU work. Derived ride artifacts.

**During the sprint:**

- **Field ride tests.** On hold by the Senior PM's decision. Ride-dependent checks stay open as built, not field-validated.
- **D103 real-ride re-check** (three or more phones; a stationary late joiner on a leader's phone after unlock; the same with an open beacon; a late-joining leader on riders' phones; a rider's phone never shows another rider). Senior PM, 2026-11-24: add it to the ride tests when they resume.
- **Web Race Control.** Not built (Senior PM, 2026-11-22: later).
- **Setting `private_only` on production.** Owed at Gate B.
- **The Gate A findings** from W307 and W308 (section 3).
- **iOS permission wording** (row 1.7), before any iOS build.
- **Re-recording the declaration video,** unless Google rejects on it.

**Owed alongside the sprint by the brief (§9).** The retroactive Pillar V amendment for D100 was written on 2026-11-15. For the other three (probe and close D93, close W196; close PR #55 without merging; rewrite W259 and close W197 into it) the state is not recorded in the logs.

---

## 7. Running-backlog items surfaced this sprint

These are candidates for the backlog, not tickets. Ticketing them is the Senior PM's call.

- **Staging portal, signed-in walk.** Owed since W307; the redeploy of 2026-11-23 was checked by HTTP only.
- **D50's changed web pages in a browser** (attendee list, landing head count, member calendar).
- **W315 reduced beacon sheet on a device,** as a rider viewing another rider's beacon. Not recorded as done.
- **SAG on a real phone.** Not covered by any device check this sprint.
- **Creating a ride from the app and joining as a second rider on versionCode 4** were not exercised in the W308 handset check; later builds covered both.
- **Realtime 202 on a refused REST send** (known limit 8): the app cannot report a refused position. Related to the Sprint 1 `restBroadcast` `res.ok` residue.
- **A participant check on beacon insert** (W311 residue), if wanted.
- **Suspended admin keeps the web admin menu** (D50 residue).
- **Trim the unused store actions** left by W310.
- **`seed.sql` grants and the `gpx-routes` bucket** (Gate A).
- **The D96 restrictive policy against Captain End Ride** (Gate A).
- **Denial suite gaps** listed in section 5 (kept-open socket after leave, breadcrumb, deletion through the edge function).
- **Stride hooks branch off `master`.** Every ticket this sprint worked around them by hand.
- **Correct the `baseline.json` layout header** in the cutover's closing change.

### Open questions for the Senior PM / Brain

a. **Known limit 11: carry or fix.** A Captain or SAG is admitted by role alone in D50's participant-row policy and fleet seed. Accepted for now on 2026-11-23. **Senior PM, 2026-11-28: carry it into this handoff as a known limit; not fixed before the cutover.** The full limit, including the suspended-leader case, was put to the Senior PM the same day: decision unchanged. Recommended fix before production.

b. **Beacon retention (a Pillar question).** The staging retention job clears beacon coordinates after 30 days and keeps the row. Pillar II v1.2.0 §2 says the whole row is deleted. The Data Safety table matches the job, so it was left unchanged (copy list row 4.6). The brief already lists the change to row deletion as unscheduled work.

c. **The old Vercel copy of staging Race Control** (`vechelon-rail3-staging.vercel.app`): retire or leave. Checked 2026-11-28: it is the ONLY web Race Control that exists (built from the unmerged PoC branches, on the legacy ride channel). The Cloudflare staging portal is built from the trunk and has no Race Control. After the cutover the Vercel copy would load and show an empty map; there is no replacement until Race Control is rebuilt on the role-scoped channels. **RETIRED 2026-11-28 by the Senior PM's decision:** the stable address was removed (it now returns 404). The underlying preview deployment from 2026-07-13 still exists at its per-deploy address and was left in place; the address can be re-pointed to it if ever needed.

d. **A signed-in walk of the redeployed staging portal is still owed.**

e. **The staging portal had not been deployed between 2026-09-23 and the W317 redeploy.** Any staging page check made in that window was against the September bundle. Whether staging should be redeployed on a schedule or with each trunk merge is open.

f. **The staging edge function `hard-purge-location` is an old, unscheduled version** (version 3 of 2026-06-11, older than the trunk's). Retention on staging runs from the `rail3-retention-purge` cron job. It is not a cutover item; whether to redeploy or remove it is open.

Also carried to the Brain from the sprint's own records:

- The three production accounts with two or more memberships, against Ledger §16.7 item 4 (W316, reading 5).
- The three unbuilt Sleeping conditions of Pillar II Feature 4 (W316, reading 2).
- The club-admin read of position and ping columns (D50, ruled accepted 2026-11-22), against the brief's "nobody but Captain and SAG".
- Ledger v1.2.0 lists three staging-only objects; W308 found six differences.
- Whether rider-facing copy should say "everyone on the ride using the app": the copy list was passed as proposed, with "everyone on the ride".

---

- **Leader route styling (Senior PM remark, 2026-11-28, walk test):** the dashed form of the route "is pleasing, and it's actually more like a breadcrumb". Input for the pending design pass on the route line (W212 note in `RideMapScreen.tsx`). Today dashed means the trace has stopped, so making dashes the normal style would need a different way to show a stopped trace. Not ticketed. His sighting is also the first device confirmation that dashed lines render on Android.

## 8. Risks to production promotion

1. **The sprint is not field-validated.** Enforcement is proved by tests and by device checks on two phones, with simulated participants for the rest. No real ride has run on the role-scoped channels.
2. **The fully enforced server has not been run anywhere but CI.** Staging still has the old table-read policy, the hydration trigger and the legacy channel. Device behaviour after the cutover is not known.
3. **Production has none of this.** The trunk holds 90 migrations in one order; production has no Rail 3 schema. Staging received the Sprint 2 migrations one file at a time, some partly, so staging's apply history is not a rehearsal of a production push.
4. **The hydration-drop migration refuses to run while the trigger exists unless a session flag is set.** On a database that never had the trigger it is a no-op. Anyone bulk-pushing to a database that has it will be stopped there.
5. **Builds on different channel layouts cannot see each other.** After the cutover versionCode 4 loses its table reads, roster names and channel. Any production rollout needs every handset on a build with the four-topic layout, or a version gate. versionCode 4 and 5 also ignore the `join` announcement.
6. **Deploy order matters in both directions.** The new app calls `get_ride_roster` and `get_ride_fleet_seed`; a binary ahead of the migrations has no roster and no fleet seed. The web falls back to the table read when a function is absent; the app's read sites have no such fallback (by code reading for this draft, not from the logs).
7. **`private_only` is not set on production.** Until it is, the Realtime service relays public channels there. Nothing in the product uses one.
8. **Known limit 11 and the club-admin row read** both leave position columns readable more widely than the brief's sentence. Both are accepted by the Senior PM for now and neither is in a Pillar.
9. **A refused send looks like a delivered one** (HTTP 202). A rider whose role or beacon state is out of step with the server sends positions that go nowhere, with no error.
10. **Role changes and failed first-open marks degrade quietly** (known limits 3, 6, 7, 10): a promoted or demoted leader, or a leader whose mark has not landed, sees stale routing or cannot cancel until the next resume.
11. **Race Control is unbuilt and untested end to end.** The server grants club admins channel access; only T8 exercises it. Known limit 5 will surface when Race Control is built.
12. **The Play submission can come back.** The declaration video shows the earlier wording. Google's review of versionCode 6 is pending; the earlier declaration review was still open on 2026-11-23 and its outcome is not recorded.
13. **Play-facing text and the retention job must agree with the Pillar** before production (question b).
14. **Three production accounts hold more than one membership.** The app resolves one active club per account (W303) and the Rail 3 rules assume one club per rider. The accounts are the Senior PM's own by his statement.
15. **Gate A items are open:** the D96 restrictive policy against Captain End Ride, the `seed.sql` grants (CI runs looser than hosted), and the `gpx-routes` bucket that exists on production only.
16. **Test tooling and deploy tooling are on different CLI versions** (2.122.1 for the CI stack, 2.89.1 for deploys), and local Realtime behaviour changed between them. A green CI run is not proof of hosted behaviour; the staging run is.
17. **Web changes are unverified by eye.** The staging portal carries two months of `master` plus D50's read-site changes, checked by HTTP status only.
18. **iOS** would ship permission strings that contradict the Android disclosure (row 1.7).
19. **Carried from Sprint 1, not re-examined this sprint:** the `hard-purge-location` deploy state (now known to be an old version on staging), the incomplete purge scope against R3-36, the send-magic-link OTP redeploy for the production switch, and the SignInScreen divergence between the integration line and `master` (its state after the W307 merge is not recorded).
