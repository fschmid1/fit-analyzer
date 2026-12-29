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
  are updated or deleted. A workout leaves the library when it leaves the
  calendar or its day has passed, because the device shows one flat list.
- Titles start with the date for the same reason.
- A ride without structured steps, or with a step iGPSPORT cannot express, is
  left out and reported. A workout is never sent in part.
- iGPSPORT has no public API or API keys. We use the endpoints of its own app,
  and store the athlete's password, because its tokens expire within days. A
  rejected sign-in stops the poll; other failures back off to one hour.
- **Disconnect forgets the sign-in only**, as for the plan targets.

## Consequences

- iGPSPORT can change these endpoints without notice. The failure shows in
  Settings; the plan itself is unaffected.
- The password is stored in SQLite as entered, like the other credentials.
- Only accounts on the international service are supported.
