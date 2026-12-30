# Apple Health comes from the iOS app

Health data used to reach the server over two services: OpenWearables, polled
by the server, and Health Auto Export, a paid iPhone app that posted to a
webhook. Both read Apple Health in the end. Each had its own keys, its own
settings and its own idea of a night, and a setting decided which one the coach
believed. Our own iOS app can read Apple Health directly.

## Decision

- **The iOS app is the only health source.** It uploads to
  `POST /api/health/sync` with the athlete's normal sign-in. OpenWearables,
  Health Auto Export and the choice between them are gone. The web app shows
  when the last upload came and nothing else.
- **The phone summarises, the server checks.** The app sends one entry per day
  and one per workout, not samples. The server checks each value against
  plausible limits and rejects the whole upload if one is wrong. An upload is
  stored in one transaction, so a failed one can simply be sent again.
- **Days merge, nights do not.** A value that is present replaces the stored
  one; a missing value keeps it, because the phone may read a day in parts and
  because a denied permission looks the same. What was deleted from Apple Health
  the app names in the day's `cleared` list: the server then removes that value,
  and the day once nothing is left of it. A night is replaced as a whole: mixing
  two readings of it gives stages that do not add up.
- **Workouts become Cross-training sessions** (ADR-0006), keyed by their
  HealthKit id, so sending one twice changes nothing and deleting it on the
  phone removes it. A workout that two apps wrote to Apple Health is sent once:
  the app takes two of the same sport from different sources for one if they
  overlap by at least 90 percent of the longer. It prefers the one with a heart
  rate, then the one with a distance. Rides are never accepted: they are
  Activities and come with their recording.
- **A workout known twice is shown once, and intervals.icu wins**, because it
  adds load, notes and tags. Both rows stay stored; reads hide the Apple Health
  one when an intervals.icu session on the same date starts within five minutes
  and overlaps at least half of the longer of the two. The sport is not
  compared, since the services name sports differently. Hiding rather than
  deleting means the order of arrival does not matter, and the workout comes
  back if the intervals.icu one goes away.
- **An upload also says "nothing happened".** HealthKit does not tell an app
  that reading was denied; it just returns nothing. So a missed non-ride workout
  is reported only if intervals.icu is connected, or if the app has sent a
  workout before and has uploaded since that day ended (ADR-0011).
- **Old days are copied once** to the new source at the first start; Health Auto
  Export wins where both have a day. The old rows and columns stay, so an older
  server still runs on the same database.

## Considered options

- **Keep the old sources next to the app** — rejected: three readings of the
  same Apple Health data, and a setting nobody can answer well.
- **Upload raw samples** — rejected: far more data from a phone in the
  background, and the server never needs them.
- **Accept the good part of an upload** — rejected: the app would have to track
  which entries were refused. A rejection points to a bug in the app.
- **Merge doubled workouts into one row** — rejected: a deletion on either side
  could then not be undone cleanly.

## Consequences

- Without the iOS app there is no health data. Android has no source.
- Freshness depends on when iOS lets the app run. A readiness check-in comes
  after the night arrives, but not before 07:00 in the training timezone: there
  is only one a day, and an upload just after midnight does not have the night
  yet. The scheduler picks up what came earlier. If the phone first uploads
  after the 12:00 missed-workout check, that check is skipped and not repeated.
- Apple Health workouts have no training load. They count in durations, and the
  coach is told which sessions the load leaves out.
- Body composition and blood pressure, which only OpenWearables had, are gone;
  weight remains.
- If two apps write the same workout to Apple Health under different sports, or
  with times that overlap by less than 90 percent, it still shows twice.
- The weight is the last known one, however old, and carries its date. Without
  any day in the last week there is no current health, and so no weight either.
- An older server on the same database would show doubled workouts twice.
