# W320 run sheet: "While using the app" device test

Ledger v1.3.0 §6 wTBD3. Question: can a rider who has granted only "While using the app" be tracked on a locked phone?

This build is a test instrument. It never ships. Nothing here changes the Pillars or the release build.

## What you need

- The test phone: the Samsung, with the `wiu-test` build ("Vechelon (WIU test)").
- A second phone signed in as Captain on the same club, to watch the ride map. Any current build will do.
- About 75 minutes outdoors.

## Set up the test phone, once

1. Uninstall Vechelon from the Samsung. The test build uses the same package as the Play install and is signed differently, so Android will not install it over the top.
2. Install the test APK and sign in.
3. On Home, confirm the row "TEST BUILD: stop detection off" is present and switched off. If the row is missing, the switch is not active: stop and tell me.
4. Battery Saver off.

Write down: phone model, Android version, One UI version (Settings, About phone, Software information).

## At the first ride join

| Prompt | Answer |
|---|---|
| Android location dialog | "While using the app", Precise on |
| Notifications | Allow |
| Vechelon location disclosure | "Not now" |
| Battery setting | Allow, so it reads "Unrestricted" |
| Physical activity, if Android asks | Allow, and note that it asked |

After joining, check Android Settings, Apps, Vechelon (WIU test), Permissions, Location. It must read "Allow only while using the app". If it reads "Allow all the time", the test is void.

## The legs

Use a new ad hoc ride for each leg. Join on both phones. Note the clock time at each step marked with a time.

**Leg 1: lock and walk.**
1. Join. Wait until your own dot shows on the test phone and on the Captain's map.
2. Lock the phone and pocket it. Time.
3. Walk for 15 minutes without stopping and without unlocking.
4. On the Captain's phone, check the map at about 5, 10 and 15 minutes. Is the rider's dot moving with you?
5. Unlock. Time. End the ride.

**Leg 2: a locked stop, then walk on.** Home toggle off.
1. Join, lock, pocket. Time.
2. Walk for 3 minutes.
3. Stop and stand still for 8 minutes. Leave the phone in the pocket, locked, untouched. Time at the start and end of the stop. The engine's stop timeout is 5 minutes, so the stop has to run past it.
4. Walk on for 5 minutes without unlocking. Watch the Captain's map: does the dot start moving again, and how long after you set off?
5. Unlock. Time. End the ride.

**Leg 3: leg 2 with stop detection off.**
1. On Home, switch "TEST BUILD: stop detection off" on.
2. Repeat leg 2 exactly, on a new ride.
3. Switch the toggle off again afterwards.

**Leg 4: swipe the app away.** Home toggle off.
1. Join, lock, pocket, walk for 3 minutes.
2. Unlock, open recent apps and swipe Vechelon away. Time. Lock and pocket.
3. Walk for 10 minutes.
4. On the Captain's phone, record what the map shows for the rider and when it changes: still moving, frozen at the last position, a state change, or gone.
5. Reopen the app. Time. Note what the Captain's map does. End the ride.

**Optional, 5 minutes: the tracking notification (Ledger §19.5 question 1, finding F-26).**
1. Join a new ride. Swipe the "Vechelon — sharing your position" notification away.
2. Lock, pocket, walk for 3 minutes.
3. Does the Captain's map keep moving?

## Afterwards

1. On Home, tap "Send diagnostic log" and email it to yourself. It holds coordinates from the walk, so keep it out of the repo and out of shared folders.
2. Send me the times you noted, what the Captain's map showed on each leg, and the three version numbers.
3. Uninstall the test build and reinstall Vechelon from Play.

## How the result is read

| Outcome | Meaning |
|---|---|
| 1. Legs 1 and 2 pass | The held text at Ledger §19.4 can be adopted |
| 2. Leg 2 fails, leg 3 passes | It can be adopted with stop detection off during a ride, after the battery cost is measured |
| 3. Leg 1 or leg 3 fails | The proposal is discarded and "Allow all the time" stays mandatory |

You rule on the Decision Brief in each case.

One caution on legs 2 and 3: the app has its own 60-second check that can push the engine back to moving. I will separate that from the engine recovering by itself when I read the logs, because only the second is what the vendor says cannot happen.
