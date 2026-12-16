# Strava descriptions are a managed block

Strava shows whatever the uploader (MyWhoosh, Garmin, restortrain) wrote as the
activity description, and athletes often add their own note below it. Writing
our summary there could quietly delete either. We decided that fit-analyzer
**never owns the whole description**. It owns one marked block inside it.

## Decision

- The block is plain text between `[fit-analyzer]` and `[/fit-analyzer]`, with
  a workout headline and, in detailed mode, a metrics line. The headline is the
  planned workout's title when the ride executed one (same day, ride sport,
  closest planned start); otherwise it states the ride's interval shape and
  power. Nothing is rendered by inferring a training zone from average power —
  that labelled every ride "Tempo". Everything is rendered deterministically
  from stored data. No model call sees Strava data (the AI coach-note variant
  was explicitly rejected).
- **Merge, never replace.** Empty description → write the block. Our previous
  block still present → replace exactly that substring. Markers present but not
  matching what we last published → the athlete edited it; skip unless forced.
  No markers → append after a blank line. Athlete and uploader text is never
  removed or reordered; removing our block collapses the blank lines it leaves
  behind but rewrites nothing else.
- **A ride does not have to be imported from Strava to get a block.** The same
  ride often reaches us from a head unit or Wahoo while Strava holds its own
  copy. When the local row has no Strava id, the publish looks the athlete's
  Strava activities up around the ride's start and matches on the start instant
  — within a minute, same ride type — then stores the id. Duration and distance
  are not used: they let a neighbouring ride match. No match means `not_linked`,
  never a write to a guessed activity. A stored link is checked against the
  Strava activity's own start date before writing; if it points at a different
  ride the link is dropped and matched again.
- **State is keyed by the Strava activity id**, not the local activity id. The
  importer deletes and re-inserts the activity row on every re-import, so the
  local id is not stable; the Strava id is. `strava_description_sync` records
  the rendered and last published text, hashes, status and error.
- **Writing requires `activity:write`.** The app asks for it at connect time
  and stores the granted scopes exactly as Strava reports them, and the write
  check reads both separators Strava uses — space-delimited from the token
  endpoint, comma-delimited in the redirect. A token without the scope is
  reported as `canWrite: false` and the UI prompts a reconnect instead of
  attempting a write that Strava would reject.
- **Automatic publishing is opt-in** (`off` by default, `compact` or
  `detailed`). The activity page can publish manually regardless.
- **The queue debounces and serializes per Strava activity.** A webhook can
  arrive before the uploader has written its own description, and two events
  for the same ride must not interleave read-modify-write. Failures are retried
  with backoff and recorded; a description failure never fails a ride import.

## Consequences

- The block is identifiable and removable without touching athlete text, which
  is what makes an automatic writer acceptable on a shared field.
- Re-imports do not duplicate the block, because the state follows the ride,
  not the row.
- A ride with a long description may get the compact block (metrics dropped) or
  no block at all rather than a truncated one. Markers are never cut.
- Strava data still never leaves the server for a model. The renderer is pure
  and unit-tested, so what gets written is reviewable in code, not sampled from
  a prompt.
