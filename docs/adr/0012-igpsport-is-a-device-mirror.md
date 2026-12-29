# iGPSPORT is a device mirror, not a plan target

An iGPSPORT bike computer loads structured workouts from the iGPSPORT account's
custom-workout library. ADR-0005 gives us plan targets, which receive the plan
the coach authors, but the device should offer what the athlete will actually
ride: intervals.icu also holds their own workouts and their edits.

## Decision

- A **device mirror** copies the coming seven days of planned rides from the
  intervals.icu calendar to the iGPSPORT library, one way. It is not a
  `PlanTargetId`: the coach neither writes to it nor reads it back.
- A five-minute poll compares each event with the hash last written and only
  contacts iGPSPORT when something changed. "Sync now" also restores workouts
  that were deleted on iGPSPORT.
- `igpsport_workouts` links events to iGPSPORT workouts. Only linked workouts
  are updated or deleted. The links belong to one account, whose email is
  compared without regard to case. A workout leaves the library when it leaves
  the calendar or its day has passed, because the device shows one flat list.
- Titles start with the date for the same reason.
- A reply can be lost after the workout was stored, so each create is journalled
  in `igpsport_attempts` first, with its title, length and the ids then in the
  library. While its outcome is unknown, a later workout with that title and
  length and no link is adopted instead of uploaded again. Workouts that were
  there before, or do not match, are never touched.
- A ride without structured steps, or with a step iGPSPORT cannot express, is
  left out and reported. A workout is never sent in part.
- Sign-in goes through the global server, as in iGPSPORT's web app. Its reply
  names the regional server that holds the account's library, and the mirror
  uses that one. The older `prod.en` sign-in rejected a valid account held on
  `prod.eu` with "Password error".
- iGPSPORT has no public API or API keys. We use the endpoints of its own app,
  and store the athlete's password, because its tokens expire within days. A
  rejected sign-in (code 1002) stops the poll; other failures of a whole pass
  back off to one hour. A workout that fails backs off alone, so it does not
  delay the others, and its error stays in the status until it is resolved.
  "Sync now" ignores that backoff.
- A library list that is incomplete or not understood fails the pass. Reading
  it as empty would upload everything again.
- **Disconnect forgets the sign-in only**, as for the plan targets.

## Consequences

- iGPSPORT can change these endpoints without notice. The failure shows in
  Settings; the plan itself is unaffected.
- The password is stored in SQLite as entered, like the other credentials.
- If the athlete saves a workout with the same title and length by hand while a
  create is unresolved, the two cannot be told apart.
- Only accounts on the international service are supported.
