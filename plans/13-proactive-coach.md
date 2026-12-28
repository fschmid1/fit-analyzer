# Event-driven proactive coach

## Goal

Turn the coach from something the athlete has to open into a teammate that
reacts to what happened. The server already owns coach runs end to end
(ADR-0008): a run starts, continues and settles whether or not a page is open,
and the result is stored. This plan uses that foundation to produce short,
timely **Coach check-ins** from real training facts:

- **Ride debrief** — a fresh ride that executed a Planned workout is compared
  with the plan and gets a short verdict plus one next step.
- **Readiness** — fresh sleep/recovery data arrives on a day with a Planned
  workout and the coach gives a go / adjust / easy verdict for that session.
- **Missed workout** — yesterday's Planned workout has no matching Activity or
  Cross-training session, and the coach suggests a way forward.

Each check-in is stored in-app and may also be pushed through the existing ntfy
transport with a deep link back into the app. Proactive runs never mutate the
plan or profile; they may only file Training state through the silent
`record_training_note` tool (ADR-0009). Plan and profile writes stay behind the
existing confirmation rules in chat.

## Non-goals (v1)

- Automatically moving, deleting or rewriting Planned workouts.
- Unplanned-ride check-ins. Those rides already get an Activity analysis; a
  push for every ride would be noise.
- A general notification platform for every app event. Only the three check-in
  kinds below.
- Actionable Tool cards / plan diffs (that is a separate effort).
- Durable conversation state in chat threads. Check-ins are their own store
  and never depend on a trainer thread (ADR-0009).

## Vocabulary

- **Coach trigger**: one durable reason for the coach to consider writing a
  check-in (a ride finished, health arrived, a planned day passed). Avoid
  "event" here because the app already uses events for calendar and Strava
  events.
- **Coach check-in**: one short message the coach writes from a trigger. The
  coach writes the markdown **body**; the server deterministically derives the
  **title**, **subject**, **action link** and ntfy tags from the kind and
  subject. It also carries read/dismissed state and its Tool cards. Avoid
  "notification" for the stored object; a notification is the ntfy push of a
  check-in.
- **Check-in kind**: `ride_debrief`, `readiness`, or `missed_workout`.
- **Ride reference**: the stable identity of a ride across re-imports and
  source stamping (`strava:<id>`, `wahoo:<id>`, `intervals-icu:<id>`, or
  `fit:<startInstant>:<totalTimerTime>` for FIT uploads). It is persisted as
  `activities.ride_ref` at insert and preserved on later updates/stamps; used
  in trigger dedupe keys and check-in subjects because a local `activities.id`
  changes when an import replaces the row (ADR-0010).
- **Inbox**: the page listing check-ins.
- **Push policy**: quiet hours and the daily push cap that decide whether a
  check-in also leaves the app through ntfy.

Add these terms to `apps/server/CONTEXT.md`, `packages/shared/CONTEXT.md` and
`apps/web/CONTEXT.md`, and amend the existing **Coach** and **Coach run**
entries to include check-ins (a coach run now produces a trainer chat reply,
an Activity analysis, a Plan refresh, or a Coach check-in). Record the
decisions in `docs/adr/0011-coach-checkins-are-event-driven.md`.

## User experience

### Ride debrief

1. The athlete finishes a planned `4×8 min @ threshold` ride. Strava,
   intervals.icu or a FIT upload imports it.
2. The existing Activity analysis runs, stores its report, and finishes its
   hidden Training-state filing call (which now shares the run deadline, see
   below).
3. Once that call settles — including failure, skip or timeout — the server
   queues a `ride_debrief` trigger keyed by the ride reference.
4. The coach compares the ride with the planned workout and writes one
   check-in body: e.g. "You hit all four efforts, with the last one 8 W above
   target — good pacing. Next: keep the same target and add 30 s to each rep
   on Thursday."
5. The athlete sees it in the Inbox, and gets one ntfy notification (unless
   quiet hours or the daily cap say otherwise) whose tap opens the check-in.
   The check-in links to the current Activity row and offers "Discuss with
   coach".

If the ride matches the plan well, the coach says so in two sentences and does
not invent a problem. If no Planned ride matches the ride's wall-clock date and
start time (or no plan target is connected), the trigger is skipped without a
model call.

### Readiness

1. Fresh sleep/vitals for today exist via the athlete's active health source
   (Health Auto Export webhook, or OpenWearables checked by the scheduler).
2. There is a Planned workout today, and no readiness check-in exists for
   today yet.
3. The coach writes a check-in about today's session: e.g. "Sleep was 5h 10m
   and RHR is 6 bpm above your 7-day average. Keep today's threshold session
   but cut it to two reps, or swap it for 45 min Zone 2."
4. Same inbox + optional push delivery. There is at most one readiness
   check-in per local day.

If there is no Planned workout today, or no health data **dated today**, the
trigger is skipped without a model call.

### Missed workout

1. At 09:00 local time, the server looks at yesterday's Planned workouts and
   creates candidate triggers for unmatched ones, with a grace period: the
   trigger is not eligible to run until 12:00 local.
2. At 12:00 the runner re-verifies the workout is still unmatched. If a late
   sync or import landed during the grace window, the trigger is marked
   `skipped` (`completed_late`) and no check-in is written.
3. Otherwise the coach writes a neutral check-in with one practical option:
   move it, swap it, or let it go. It does not guilt the athlete and does not
   edit the plan.
4. Same inbox + optional push delivery.

Matching rules:

- **Rides** match a Planned `Ride`/`VirtualRide` by the ride's wall-clock date
  and start time in the training timezone (`findPlannedWorkoutForRide`), not
  by `ActivitySummary.date`.
- **Non-rides** match a Planned non-ride by local date and a normalized sport
  equivalence map (e.g. planned `Run` ← `Run`/`TrailRun`; planned
  `WeightTraining` ← `WeightTraining`/`Crossfit`; planned `Yoga` ← `Yoga`,
  etc.). Non-ride missed checks are skipped unless intervals.icu is connected,
  because intervals.icu is the only source of Cross-training sessions
  (ADR-0006). The settings card states this limitation.
- A planned workout that has already started must still be found: all plan
  reads in proactive paths use `includeStarted: true` and an explicit date
  window (see Plan reads below).

### Inbox and inline surfaces

- A new `/inbox` page shows check-ins newest first, grouped by the athlete's
  **training timezone** local day (API returns `timezone` and each check-in's
  `localDate`), with unread state, kind filter chips, and a dismiss action.
  Each card renders the coach body with the existing markdown components and
  its Tool cards with `ToolCallCard`.
- An unread badge sits on the Inbox nav item (sidebar and mobile tab bar) and
  on the mobile header.
- Each check-in has a primary link derived from its subject (Open activity,
  View plan) and a secondary "Discuss with coach" action.
- Phase 2 adds inline surfacing: a ride-debrief strip at the top of that
  Activity page, and today's readiness check-in on the Plan page, both fetched
  by subject filter.

### Settings

A new "Proactive coach" settings domain (group: Coach):

- Enable proactive coach (default **off**; each enabled trigger can cost a
  model call, so this is opt-in).
- Kinds: Ride debriefs, Readiness, Missed workouts (all on when enabled).
- Push via ntfy (reuses the shared ntfy topic; if no topic is configured,
  check-ins stay in-app).
- Quiet hours, default 22:00–07:00 in the athlete's training timezone;
  `quietStart === quietEnd` means quiet hours are disabled.
- Max pushed check-ins per day, default 2 (0–5).
- "Send test notification" button backed by an explicit endpoint (bypasses
  quiet hours/cap, does not create a check-in).
- Copy stating: updates use the athlete's global coach model; proactive runs
  never edit the plan or profile; pushes go to the athlete's ntfy topic and
  readiness pushes are intentionally generic (no health numbers) for privacy;
  non-ride missed checks require intervals.icu.

## Architecture

```
triggers                         durable queue             coach run                 outputs
─────────────────────────────    ────────────────────      ─────────────────────     ─────────────────────────
Activity analysis settles   ─┐
HAE webhook ingest          ─┼─▶ coach_triggers ────────▶ proactiveRunner ────────▶ coach_checkins ──▶ Inbox / API
15-min scheduler tick       ─┘   (pending/running/         (global coach model,      │
                                   done/skipped/failed)     read-only tools)          └─▶ push flush ─▶ ntfy
```

The pieces to reuse:

- `createTrainerToolLoop` + loop accumulator, driven without an SSE client
  (the pattern in `planRefreshRunner.ts`).
- The global coach model resolution (`getCoachModelSettings`,
  `getProviderConfig`) — no thread override, same as Plan refresh and hidden
  Training state calls (ADR-0009).
- `readTrainingPlan` with explicit `includeStarted: true` windows,
  `findPlannedWorkoutForRide`, and the workout step renderer for plan context.
- The active health-source resolver and formatting extracted from
  `tools/healthData.ts` (see Health context below).
- `sendNtfy` + `getNtfyTopic`; `todayInTrainingTimezone`, `wallClockMinute`,
  `wallClockToInstant`, `getTrainingTimezone`.
- The persisted-queue/startup-requeue pattern from `activityAnalysisQueue`.

### Shared server run helper

Extract `runServerCoachRun` (`apps/server/src/lib/serverCoachRun.ts`) from the
loop body in `planRefreshRunner.ts`. It owns:

- global model selection and provider config;
- a **run deadline** shared with `trainerStreamRegistry` (move
  `RUN_TIMEOUT_MS` into a small shared module, e.g. `coachRunDeadline.ts`) —
  currently only `startTrainerStreamProducer` applies the 15-minute deadline;
  direct loop drivers like Plan refresh and `runHiddenTrainingStateCall` have
  none;
- creating the tool loop with an `AbortSignal` from an `AbortController` +
  timeout, accumulating text and tool calls; `runHiddenTrainingStateCall` is
  routed through the same deadline helper so the analysis filing call cannot
  stall forever and block the ride-debrief hook;
- a typed result union so callers can distinguish skip vs retry vs fail:

```ts
type ServerCoachRunResult =
  | { ok: true; text: string; toolCalls: UIToolCall[] }
  | {
      ok: false;
      reason: "missing_api_key" | "timeout" | "provider_error" | "aborted";
      error: string;
    };
```

Plan refresh and `runHiddenTrainingStateCall` adopt the helper/deadline; both
gain a run deadline as a consequence (note this in the plan/PR). Tests cover
timeout abort and each failure reason, plus a stalled/failed filing call still
enqueuing the ride debrief within the deadline.

### Execution-time tool enforcement

`createTrainerToolLoop` currently filters the definitions sent to the provider
via `options.tools`, but executes any model-supplied tool name through
`executeTool` against the global registry. Filtering definitions alone is not
a security boundary.

Add an `allowedToolNames` option to `TrainerToolLoopOptions` (defaulting to
the names in the passed `tools` list, or all registry tools when omitted). In
the tool-execution path, reject any call whose name is not allowed **before**
calling `executeTool`, yielding an error ToolResult instead. The proactive
runner passes the whitelist explicitly. Tests call the loop with a fake model
that emits `sync_training_plan` while only the whitelist is supplied and
assert the handler was never invoked.

## Trigger catalog and gating

| Kind | Where it is created | Dedupe key | Preconditions checked before any model call |
|---|---|---|---|
| `ride_debrief` | After the Activity analysis report and its hidden Training-state filing settle (`activityAnalysis.ts`), keyed by ride reference | `ride_debrief:<rideKey>` | Proactive + kind enabled; ride wall-clock date within the last 2 days in training timezone; a Planned ride matches the ride's wall-clock date and start time; plan target connected and timezone set. |
| `readiness` | HAE ingest (after cache clear) or scheduler tick at/after 07:00 local, only when fresh health data for today exists | `readiness:<localDate>` | Proactive + kind enabled; today's plan has at least one Planned workout; active health context has data dated today; the trigger is for today (stale events skip). |
| `missed_workout` | Scheduler tick at/after 09:00 local, once per local day via a watermark; eligible from 12:00 local grace time | `missed_workout:<workoutKey>` where `workoutKey = planSyncKey(workout)` (`dateTstartTime|normalized-focus`) | Proactive + kind enabled; plan target connected; yesterday's Planned workout still exists with the same `workoutKey` and is still unmatched at 12:00 (rides via Activity wall-clock; non-rides only when intervals.icu connected and sport normalized match). |

### Plan reads

Add `readProactivePlan(userId, oldest, newest)` in
`proactivePlanContext.ts`, returning a typed result so callers distinguish
preconditions from provider failures:

```ts
type ProactivePlanRead =
  | { ok: true; plan: TrainingPlanResponse }
  | {
      ok: false;
      reason: "no_target" | "no_timezone" | "provider_error";
      error?: string;
    };
```

- `no_target`/`no_timezone` are precondition skips (the missed-workout
  candidate query excludes users without both; if encountered at runtime, skip
  and advance the missed watermark for the day so it does not retry every
  tick);
- `provider_error` is transient and leaves the missed watermark unadvanced for
  the next tick;
- on success, calls `readTrainingPlan(userId, { includeStarted: true, window:
  { oldest, newest } })`;
- never calls the default forward projection, which drops workouts that have
  already started (`includeStarted: false`).

Used by all three kinds:

- ride debrief: window around the ride's local date (±1 day);
- readiness: window around today;
- missed workout: window around yesterday (and today if needed for context).

Prompt context renders planned workout steps explicitly (using the shared
workout-step formatter/`renderWorkoutSteps`), not the abbreviated
`formatPlanForPrompt` summary.

### Ride wall clock and identity

Persist a stable `activities.ride_ref` column (migration + backfill from
existing source columns / first record start + duration for legacy rows). The
importer computes it on insert (`strava:<id>`, `wahoo:<id>`,
`intervals-icu:<id>`, or `fit:<startInstant>:<totalTimerTime>`) and **preserves
it on updates and source-id stamping**, so a FIT upload later stamped with an
intervals.icu id keeps its original `fit:` reference.

Add pure helpers in `proactiveMatching.ts`:

- `rideWallClock(records, timezone)` from `records[0].timestamp` via
  `wallClockMinute` (the same approach as `stravaDescriptionPlan.ts`), not
  `ActivitySummary.date` (UTC for Strava, local for intervals.icu);
- `computeRideReference({ source, sourceId, records, summary })` for new rows;
  runtime lookups read the persisted `ride_ref`;
- `resolveActivityIdByRideKey(userId, rideKey)` to find the current local row
  by `ride_ref` when serving check-ins. If the activity was deleted, the
  subject link is omitted and the card still renders.

Freshness, plan matching and missed-workout checks all use `rideWallClock`.
Missed-workout activity queries load rows in a ±1 day window around the target
date and convert timestamps, rather than comparing the `date` column. Test:
FIT upload → intervals.icu stamp → read check-in and regenerate analysis →
still one check-in and a valid activity link.

### Readiness health freshness and source

Extract the active health-source resolution and formatting from
`tools/healthData.ts` into `lib/athleteHealthContext.ts` (used by both the
`health_data` tool and the proactive runner):

- resolves `health_source` (`openwearables` / `health_auto_export` / `auto`)
  exactly as the tool does today;
- returns the formatted context plus the newest relevant health date (sleep
  night and vitals).

A pure `hasHealthForLocalDate(userId, localDate, timezone)` is derived from
the persisted `health_daily_history` daily snapshot for `localDate` (training
timezone), not from the cached `HealthContext`. It qualifies only when today's
snapshot contains a sleep night for today or today's resting HR / HRV values.
Body composition, temperature, generic daytime heart-rate readings and
current-only OpenWearables body summaries do **not** qualify. If false,
readiness skips before any model call. In `routes/healthAutoExport.ts`,
enqueue readiness **after** `clearHaeCache(userId)` and only when the ingest
result's parsed dates include today's local date and the qualifying snapshot
exists, so the runner cannot read a stale cache. Test: an HAE payload with
only a daytime `heart_rate` reading does not satisfy freshness.

Readiness dedupe is re-armable for retryable skips: `enqueueReadiness` only
inserts/updates when fresh health for today exists, and the trigger repo
re-arms a `skipped` readiness trigger whose outcome is `no_health` or
`plan_unavailable` when a later enqueue arrives. `done` and
`skipped: no_planned_workout` stay closed for the day. The scheduler checks
today's readiness trigger **before** resolving health: if it is
`pending`/`running`/`done` or permanently closed (`skipped:
no_planned_workout`), it skips health resolution entirely. Only a missing or
retryably skipped trigger triggers a health check; for OpenWearables it reads
persisted `health_daily_history` first and live-fetches only while the trigger
is still needed (never after a completed readiness check-in). Test: 07:00 tick
with no health → no trigger; 08:00 HAE ingest → exactly one readiness run; no
health fetch after a completed readiness check-in.

### Missed-workout grace and watermark

- At 09:00 local (watermark behind yesterday), read yesterday's plan with
  `includeStarted: true`, find unmatched workouts, and insert candidate
  triggers with `next_attempt_at` set to 12:00 local (`wallClockToInstant`).
  Each trigger's `workoutKey` is `planSyncKey(workout)` (date + normalized
  start time + normalized focus); it is stored in the payload and used in the
  dedupe key (`missed_workout:<workoutKey>`).
- Insert all candidate triggers and advance
  `proactive_missed_check_date = yesterday` in one transaction after a
  successful plan read. A `provider_error` plan read leaves the watermark
  unchanged so the next tick retries (logged; no push); `no_target` /
  `no_timezone` skips advance the watermark for the day (candidate query
  excludes those users anyway).
- The runner re-verifies at 12:00 immediately before calling the model (and
  again before storing/pushing): the same `workoutKey` must still exist in
  yesterday's plan, unchanged, and still be unmatched. If the workout was
  moved/removed/renamed, mark `skipped` (`workout_changed`); if it is now
  matched, mark `skipped` (`completed_late`).
- Enabling proactive sets `proactive_missed_check_date` to yesterday so
  yesterday is not checked retroactively; the first missed check runs the next
  day.

### Global guards

- **Freshness**: only rides dated today or yesterday (training timezone) enter
  the queue. History backfills cost nothing.
- **Dedupe**: `UNIQUE(user_id, dedupe_key)` on the trigger table makes repeated
  imports, webhook retries and ticks idempotent; readiness retryable skips are
  explicitly re-armed as above.
- **Run-time re-check**: settings are checked again when the trigger is
  processed; a user who disabled proactive after a trigger was queued gets a
  `skipped` trigger, not a check-in.
- **Daily model cap**: at most 4 **model-call attempts** per user per local
  day (constant for v1). Increment atomically before calling the provider; do
  not consume a slot for pre-model skips or missing API key; provider errors
  and timeouts count. Excess triggers are `skipped: daily_cap`. Counter resets
  on local-date change.
- **No API key**: missing provider key marks the trigger `skipped`
  (`missing_api_key`) without a push; logged, no athlete spam.

## Data model

New tables in `apps/server/src/db.ts` (same `CREATE TABLE IF NOT EXISTS` style;
new user settings columns via `addColumn`). All new timestamps are ISO-8601
UTC strings with `Z` (written by JS `toISOString()` or
`strftime('%Y-%m-%dT%H:%M:%fZ','now')`), so lexicographic comparisons and
browser parsing are consistent.

```sql
CREATE TABLE IF NOT EXISTS coach_triggers (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  kind            TEXT NOT NULL,              -- ride_debrief | readiness | missed_workout
  dedupe_key      TEXT NOT NULL,
  payload         TEXT NOT NULL,              -- JSON, identifiers only
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | running | done | skipped | failed
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,                       -- ISO UTC, retry backoff / missed grace
  outcome         TEXT,                       -- skip reason / error detail
  checkin_id      TEXT,
  created_at      TEXT NOT NULL,
  processed_at    TEXT,
  UNIQUE(user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_coach_triggers_status
  ON coach_triggers(status, next_attempt_at, created_at);

CREATE TABLE IF NOT EXISTS coach_checkins (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  trigger_id  TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,                  -- markdown written by the coach
  tool_calls  TEXT NOT NULL DEFAULT '[]',     -- successful non-silent Tool cards only
  subject     TEXT NOT NULL,                  -- JSON: { type:'ride', rideKey } | { type:'date', date }
  status      TEXT NOT NULL DEFAULT 'unread', -- unread | read | dismissed
  push_status TEXT NOT NULL DEFAULT 'none',   -- none | pending | sending | sent | skipped | error
  pushed_at   TEXT,
  push_error  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coach_checkins_user_created
  ON coach_checkins(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_coach_checkins_user_status
  ON coach_checkins(user_id, status);
```

`user_settings` additions:

- `proactive_enabled INTEGER NOT NULL DEFAULT 0`
- `proactive_kinds TEXT NOT NULL DEFAULT '{"rideDebrief":true,"readiness":true,"missedWorkout":true}'`
- `proactive_push INTEGER NOT NULL DEFAULT 1`
- `proactive_quiet_start TEXT NOT NULL DEFAULT '22:00'`
- `proactive_quiet_end TEXT NOT NULL DEFAULT '07:00'`
- `proactive_max_pushes_per_day INTEGER NOT NULL DEFAULT 2`
- `proactive_missed_check_date TEXT` (watermark for the missed-workout tick)
- `proactive_processed_date TEXT` + `proactive_processed_count INTEGER` (daily
  model-call cap)

Shared types (`packages/shared/src/proactive.ts`, re-exported from `index.ts`):

- `CheckinKind`, `CheckinStatus`, `CheckinSubject` (ride reference or date),
  `CoachCheckin` (includes `localDate`, resolved `activityId` when the ride
  still exists, `action`, `toolCalls`).
- `ProactiveSettings` and `UpdateProactiveSettingsBody` (validated: booleans,
  `HH:MM` quiet times, max pushes integer 0–5, kinds object).
- `CoachCheckinsResponse` (`{ checkins, unreadCount, timezone }`).

Payloads carry identifiers, not snapshots: `{ rideKey, activityId }` for ride
debrief (activityId only as a hint; resolve by `ride_ref` at run/read time),
`{ date }` for readiness, `{ date, workoutKey }` for missed workout where
`workoutKey = planSyncKey(workout)`. The runner reloads live data (activity,
plan, health, Training state) at run time.

## Server components

### New modules (flat under `apps/server/src/lib/`, matching existing style)

- `proactiveSettings.ts` — get/update settings, candidate-user queries (with
  UTC fallback when no training timezone), daily cap counters, missed-check
  watermark, validation helpers. Mirrors `planRefreshSettings.ts`.
- `coachTriggerRepo.ts` — factory `createCoachTriggerRepo(database)`:
  insert-or-ignore/re-arm by dedupe key, claim/mark running/done/skipped/failed,
  requeue interrupted `running` rows on startup, list due triggers, atomic
  daily-cap increment, and `completeTriggerWithCheckin` transaction (insert
  check-in + mark trigger done + set `checkin_id` atomically).
- `coachCheckinRepo.ts` — factory `createCoachCheckinRepo(database)`: insert,
  list/filter/paginate (`created_at DESC, id DESC` cursor), get by id, subject
  filters (`rideKey`/`date`), mark read/dismissed/read-all, unread count,
  pending-push queries, atomic push claim/state transitions, retention prune.
- `coachTriggerQueue.ts` — persisted queue and worker mirroring
  `activityAnalysisQueue`: max 1 in flight per user, max 2 total; pumps oldest
  due pending triggers (respecting `next_attempt_at`); retries failed runs
  once with a 15-minute backoff via `next_attempt_at`; never throws out of the
  pump.
- `proactivePlanContext.ts` — `readProactivePlan` wrapper with explicit window
  + `includeStarted: true` and plan/target/timezone preconditions.
- `athleteHealthContext.ts` — extracted active health-source resolver +
  formatter from `tools/healthData.ts`, plus `hasHealthForLocalDate`.
- `proactivePolicy.ts` — pure functions: quiet-hours check (training timezone,
  wrap-around, equal times = disabled), daily-cap check, pending-push staleness
  (12h), deterministic **title / action / tags** mapping per kind/subject.
  This is the single owner of title/action/tags.
- `proactiveMatching.ts` — pure helpers: `rideWallClock`, `rideReference`,
  `findPlannedRideForActivity`, `findUnmatchedPlannedWorkouts`, sport
  normalization/equivalence, plus `proactivePlanContext`-consuming matchers.
- `proactivePrompts.ts` — proactive system prompt and per-kind user messages.
  Uses parameterized read-only guidance builders (see Prompt contract), not
  the chat base prompt's "always call weather_history" / thread rules.
- `proactiveRunner.ts` — builds context, runs `runServerCoachRun`, validates a
  non-empty reply, stores the check-in + completes the trigger in one
  transaction, then calls the push flush.
- `proactivePush.ts` — `flushPendingPushes(userId)`: per-user in-process lock
  + atomic `pending → sending` claim; re-checks eligibility (proactive/push/
  topic/kind enabled, check-in still unread, not stale, cap); bundles selected
  eligible check-ins into one ntfy message; marks `sent`/`error`. Startup
  recovery turns leftover `sending` rows into `error` (at-most-once, no
  duplicate push).
- `proactiveScheduler.ts` — 15-minute unref'd tick + startup catch-up:
  1. readiness enqueue for users past 07:00 local only when fresh health for
     today exists (re-arming retryable skips);
  2. missed-workout check for users past 09:00 local whose watermark is behind
     yesterday (one plan read per user per day; candidate triggers get
     `next_attempt_at` 12:00 local; insert triggers + advance watermark in a
     transaction; failed plan read leaves watermark unchanged);
  3. `coachTriggerQueue.pump()` so backoff retries and 12:00 grace triggers run
     without waiting for a new enqueue;
  4. flush pending pushes (quiet-hours release, retries);
  5. retention prune (dismissed check-ins and finished/skipped triggers older
     than 90 days).

### Modified modules

- `activityAnalysis.ts` — after the report is stored, call
  `maybeEnqueueRideDebrief` (settings/freshness/dedupe, ride-reference keyed)
  once the hidden `fileAnalysisTrainingNotes` call settles, **including on
  failure, skip or timeout** (use a `finally`/catch chain; never block on it
  indefinitely because the hidden call shares the run deadline). The hook is
  failure-isolated: a trigger insert error never affects the stored analysis.
  Sequencing after filing avoids concurrent duplicate notes; test filing
  failure/stall still enqueues the debrief within the deadline.
- `routes/healthAutoExport.ts` — after `ingestHaePayload` succeeds and
  `clearHaeCache(userId)`, if the parsed dates include today's local date,
  enqueue a `readiness` trigger.
- `routes/coach.ts` (new, mounted at `/api/coach`; factory
  `createCoachRoutes({ checkinRepo, ... })` for dependency-injected tests).
  Register static routes **before** parameterized ones so Hono does not match
  `/checkins/unread-count` as `:id`:
  - `GET /checkins` (`limit`, `before` cursor on `(created_at, id)`, `kind`,
    `activityId`/`rideKey`, `date` filters; returns `{ checkins, unreadCount,
    timezone }`);
  - `GET /checkins/unread-count` → `{ unreadCount }`;
  - `GET /checkins/:id` → `CoachCheckin` (404 if not found/not owned);
  - `POST /checkins/:id/read` → `{ checkin: CoachCheckin }`;
  - `POST /checkins/:id/dismiss` → `{ checkin: CoachCheckin }`;
  - `POST /checkins/read-all` → `{ ok: true, updated: number }`.
  All user-scoped through `getUserId`.
- `routes/me.ts` — include `proactive` in `GET /me/settings`; accept
  `{ proactive: Partial<UpdateProactiveSettingsBody> }` in `PATCH
  /me/settings`, validating the entire proactive object before writing any
  field (same all-or-nothing pattern as `coachInstructions`); add
  `POST /me/settings/proactive/send-test` (sends a test ntfy message directly,
  bypasses quiet hours/cap, requires topic, creates no check-in; returns
  `{ ok: true }` or `{ error }`).
- `lib/ntfy.ts` — add optional `clickUrl` (sets `Click` header) and an
  `AbortSignal.timeout(10_000)` on the fetch so a hung ntfy cannot block the
  runner or scheduler.
- `env.ts` — add optional `APP_BASE_URL` (used for deep links; no click header
  when absent). Update the `README.md` environment table (including the
  `DB_PATH` naming) — no `.env.example` exists and none is added.
- `index.ts` — mount `app.route("/api/coach", coach)`; start the trigger queue
  worker (requeue interrupted runs), run push recovery (`sending` → `error`)
  before the scheduler's first flush, and start the proactive scheduler after
  `initTools()`.
- `lib/tools/healthData.ts` — use the extracted `athleteHealthContext`
  module.
- `lib/hiddenTrainingStateCall.ts` — route through the shared run deadline /
  `runServerCoachRun` helper so a stalled provider call cannot block the
  ride-debrief hook.
- `lib/activityImporter.ts` / FIT upload path — write `ride_ref` on insert and
  preserve it on updates/source-id stamping; backfill legacy rows in a
  migration.
- `lib/planGuidance.ts` / `lib/trainingStateGuidance.ts` /
  `lib/coachSystemPrompt.ts` — add parameterized read-only guidance builders
  (see Prompt contract).
- `lib/trainingPlan.ts` — ensure plan context rendering includes workout step
  details via the shared formatter.
- `lib/plannedWorkoutMatch.ts` — keep existing ride matcher; new proactive
  matching helpers live in `proactiveMatching.ts`.
- `lib/crossTrainingSessionRepo.ts` — add a date-window list query for
  missed-workout matching.
- `lib/activityImporter.ts` — no new side effect needed for debrief (hook is
  after analysis), but ensure ride-reference fields are available to queries.
- `lib/trainerToolLoop.ts` — execution-time `allowedToolNames` enforcement.

### Tool contract for proactive runs

Tools are a **whitelist**, enforced at both definition and execution time:

- Allowed read/analysis tools: `activity_lookup`, `zone_analysis`,
  `analyze_intervals`, `power_curve`, `cardiac_drift`, `training_load`,
  `trend_analysis`, `health_data`, `weather_history`, `event_countdown`,
  `compare_activities`, `segment_finder`, `ride_recommendation`,
  `workout_generator` (read-only generator), `record_training_note` (silent,
  same ADR-0009 rule).
- Excluded: `sync_training_plan`, `remove_planned_workouts`, `update_profile`,
  `set_zones`, `reset_zones`, `highlight_chart`, `web_fetch` (avoid untrusted
  fetch in unattended runs for v1).

Tests assert both that the filtered definition list equals the whitelist and
that a disallowed tool call from the model is rejected without executing its
handler.

### Prompt contract

System prompt = proactive identity/instructions + **read-only** plan guidance
built from the already-read plan/workouts (no second `readTrainingPlan` call
and no `sync_training_plan`/`remove_planned_workouts` instructions) + trimmed
Training state guidance (no `update_profile`/`set_zones`/`reset_zones`
references) + reply shape (Verbosity) + Coach instructions + current time.
Per-kind instructions:

- Write for an athlete who did not ask a question: no greeting, no "I noticed
  that", lead with the verdict.
- 2–4 sentences by default; one concrete next step. Respect Verbosity but keep
  it notification-sized. The coach writes only the body; title/action/tags are
  deterministic server-side.
- Use tools for facts not already in the prompt; never invent data. If a fact
  is missing, say so briefly rather than guessing.
- Ride debrief: compare duration, intensity and intervals against the planned
  steps; call out a well-executed ride plainly; mention weather only when it
  materially explains HR/drift.
- Readiness: frame as a training adjustment, not a diagnosis; no medical
  claims; when metrics are clearly poor, suggest easy/rest and say to consult a
  professional if they feel unwell.
- Missed workout: neutral, no guilt; offer one option (move, swap, or let it
  go) and tell the athlete they can ask in chat to change the plan.
- File durable feedback/constraints with `record_training_note` only when
  genuinely new; never duplicate existing Training state. For ride debriefs
  this runs after the analysis's filing call has settled, so Training state
  already includes it.

Model: the athlete's global coach model (no thread override). No client
stream. Run deadline comes from `runServerCoachRun`. A run succeeds only when
it returns non-empty text; otherwise the trigger is retried once (15-minute
backoff), then marked `failed` (no push, logged). Missing API key marks
`skipped`; timeout/provider error marks retryable `failed` then final `failed`.

Deterministic title/action/tags (single owner: `proactivePolicy.ts`):

- `ride_debrief`: title `Ride debrief · <focus>` (truncated to ~40 chars);
  action `Open activity` → `/activity/<resolvedId>` (omitted if deleted); tags
  `bicycle,bar_chart`.
- `readiness`: title `Readiness · <focus>` (today's first Planned workout) or
  `Readiness check`; action `View plan` → `/plan`; tags `sleep,heart`.
- `missed_workout`: title `Missed session · <focus>`; action `View plan` →
  `/plan?date=<date>`; tags `calendar,warning`.

### Context passed into the user message

- `ride_debrief`: ride reference + current activity id, wall-clock date,
  planned workout (focus, duration, rendered steps), ride summary and
  intervals (formatted like the analysis context), and the stored Activity
  analysis report when present. Tools fill in the rest.
- `readiness`: local date, today's Planned workout(s) with rendered steps, and
  the formatted active health context (required fresh for today). If no fresh
  health context, skip before calling the model.
- `missed_workout`: local date, yesterday's unmatched Planned workout(s) with
  rendered steps, and a brief note of what was actually recorded that day
  (Activity or Cross-training session, if any).

## Push policy

- A check-in is always stored, even if push is off or unavailable. In-app is
  the source of truth.
- When push is enabled and a topic is configured, the check-in insert sets
  `push_status='pending'` **inside** the `completeTriggerWithCheckin`
  transaction (otherwise `none`); a crash after commit cannot lose the push.
  The runner then calls `flushPendingPushes(userId)`.
- Startup invokes push recovery (`sending` → `error`) before the scheduler's
  first flush, so a crash mid-send cannot leave rows stuck or duplicate.
- `flushPendingPushes` uses a per-user in-process lock and an atomic
  `UPDATE ... SET push_status='sending' WHERE id IN (...) AND
  push_status='pending'` claim so concurrent runner/tick flushes cannot send
  duplicates. Startup recovery marks leftover `sending` rows `error` rather
  than retrying (at-most-once).
- Before sending, pending rows are re-evaluated and skipped (with a reason)
  when: check-in is read/dismissed (`read`/`dismissed`), proactive or push is
  disabled, ntfy topic is empty, the kind is disabled, or the check-in is older
  than 12h (`stale`).
- **Cap semantics**: `maxPushesPerDay` counts **check-ins pushed** per local
  day (training timezone). Flush selects eligible pending check-ins oldest
  first up to the remaining cap; extras are marked `skipped: daily_cap` and are
  not carried to the next day.
- Selected check-ins are sent as one ntfy message: single → its title,
  plain-text excerpt (~180 chars), tags, click URL `/inbox?checkin=<id>`;
  multiple → "N coach updates", bullet list of titles, click URL `/inbox`.
  Each selected check-in counts 1 against the cap. Mark `sent`; on transport
  error mark `error` (logged; no tight retry loop).
- Privacy: readiness push bodies are generic (e.g. "Today's readiness
  check-in is ready — open the app for the coach's verdict and adjustment.")
  so health numbers do not leave the app via ntfy; ride/missed pushes use a
  plain-text excerpt. In-app check-ins keep the full markdown.
- Deep links use `APP_BASE_URL` when set. The same shared topic serves
  waxed-chain, plan refresh and check-ins; the Proactive settings card reuses
  the existing topic field.

## Client work

- `apps/web/src/lib/api.ts`: fetch check-ins (filters/cursor), get check-in by
  id, unread count, mark read, dismiss, read-all, update proactive settings,
  send test notification; add `proactive: ProactiveSettings` to
  `UserSettingsResponse` and export shared types.
- `apps/web/src/hooks/useUnreadCheckins.ts` (or under `lib/`): fetch on mount,
  on route change, and on a 60s interval while visible; expose a refresh
  callback for marking read/dismiss.
- `apps/web/src/pages/InboxPage.tsx` + `components/CheckinCard.tsx`: feed
  grouped by API `localDate`, kind filters, empty state, markdown via
  `mdComponents`, Tool cards via `ToolCallCard`, subject link, Discuss action,
  dismiss. Deep link `?checkin=<id>` fetches via `GET /checkins/:id`, scrolls
  to/opens the card, marks it read.
- `App.tsx` + `Navbar.tsx` + `Header.tsx`: `/inbox` route, nav item with
  unread badge, mobile header bell/badge.
- `components/ProactiveCoachSettings.tsx`, `pages/settings/domains.tsx`,
  `SettingsPage.tsx`, `pages/settings/integrationsStatus.tsx` (domain id),
  `pages/settings/HeadUnitVariant.tsx` (hardcoded xl nav list) and
  `pages/settings/BoardVariant.tsx` (status chip switch), `settingsShared` if
  needed: new settings domain and card (toggle, kind toggles, push toggle,
  quiet hours, max pushes, topic save, test notification button).
- "Discuss with coach": navigate to `/trainer?fromCheckin=<id>`. `TrainerView`
  captures the query param on mount before `loadThreads` does its
  `navigate('/trainer/<id>', { replace: true })`, fetches the check-in via
  `GET /checkins/:id`, and only then supplies `currentInitialInput` with a
  short prefilled prompt referencing the check-in (title, date, excerpt) and
  `autoSend=false`. Because `TrainerChat` seeds its textarea from
  `defaultValue={initialInput}` at mount, `TrainerView` must either wait for
  the prefill fetch before mounting `TrainerChat` or bump `chatKey` (or add an
  effect syncing the textarea) when the prefill arrives; the query param is
  preserved until consumed. No coach run is started until the athlete sends;
  the existing Trainer entry behavior (opening/creating an empty thread when
  entering without a threadId) is unchanged. Add a manual/unit check for the
  prefill path.
- Phase 2 inline surfaces: activity page fetches a linked debrief via
  `GET /checkins?rideKey=...` (or `activityId=`) and renders a compact strip;
  `TrainingPlanPage` fetches today's readiness check-in via
  `GET /checkins?date=<today>&kind=readiness` and shows it near the day view.
  Plan page also accepts `?date=YYYY-MM-DD` to select the relevant week/day for
  missed-session links.

## Failure modes, idempotency, observability

- Restart: `running` triggers requeued on startup (same as analyses); pending
  pushes are flushed by the scheduler tick; startup recovery turns leftover
  `sending` pushes into `error` before the first flush (no duplicate). A crash
  after check-in insert cannot lose a push because `push_status='pending'` is
  set inside the same transaction.
- Duplicate imports/webhook retries: stable ride reference + dedupe key +
  unique index; re-imports replacing the local activity row resolve to the new
  id without creating a duplicate check-in.
- Crash between check-in insert and trigger completion: impossible because
  `completeTriggerWithCheckin` inserts the check-in and marks the trigger done
  in one transaction; `trigger_id UNIQUE` on `coach_checkins` backs it up.
- Provider down/timeout: one retry with 15-minute backoff via scheduler pump,
  then `failed`; no user-facing failure notification (avoid alert noise); the
  inbox simply has no check-in. Logged with `[proactive]` prefix.
- Plan target unavailable: readiness/missed triggers skip; ride debrief skips
  without a model call. Missed watermark stays unadvanced on plan-read failure
  so the next tick retries.
- User disables proactive/push/kind or clears topic mid-flight: runner
  re-checks and skips; pending pushes become `skipped` on next flush.
- Health data missing/stale (newest relevant date before today): readiness
  skips without a model call; retryable skip can be re-armed when fresh data
  arrives.
- Cost bounds: fresh rides only, plan match required, one readiness/day,
  missed once/day, max 4 model-call attempts/day/user, queue caps 1/user and 2
  total, run deadline.
- Audit: `coach_triggers` rows are the log of why a check-in exists or why it
  was skipped; `coach_checkins.push_status`/`push_error` record delivery.
- Privacy/retention: check-ins live in SQLite per user; only successful
  non-silent Tool cards are stored (silent/error calls stripped); readiness
  pushes are generic; retention prunes dismissed check-ins and finished/skipped
  triggers older than 90 days on the scheduler tick.

## Testing

Follow existing patterns (`testDb.ts`, pure modules for policy/matching,
injected deps for queue/runner, fake clock for schedulers). Extend
`testDb.ts`'s schema setup for the new tables (or export the new table DDL for
tests) and use repo factories so tests run against an in-memory database.

- Pure: `proactivePolicy.test.ts` (quiet-hours wrap-around/equal times,
  timezone/UTC fallback, cap, staleness, deterministic title/action/tag
  mapping), `proactiveMatching.test.ts` (ride wall clock/timezone/DST,
  stable ride reference + FIT→intervals stamp preservation, ride match,
  unmatched ride/non-ride, sport normalization, non-ride skip without
  intervals.icu), health freshness helper tests (today's sleep/RHR/HRV qualify;
  daytime HR-only/body composition do not; stale yesterday does not).
- Repos: `coachTriggerRepo.test.ts`, `coachCheckinRepo.test.ts` — dedupe
  insert-or-ignore/re-arm, claim transitions, requeue interrupted, daily-cap
  atomic increment/reset, `completeTriggerWithCheckin` transaction + crash
  recovery (including `push_status='pending'` set in the same transaction),
  subject filters/cursor pagination, unread counts, user scoping, push claim
  transitions, retention.
- Queue: `coachTriggerQueue.test.ts` — caps, due ordering, retry backoff,
  pump after backoff with no new enqueue, superseded behavior, no unhandled
  rejections.
- Tool loop: `trainerToolLoop` test with a model that emits a disallowed tool
  name (e.g. `sync_training_plan`) while only the whitelist is passed —
  handler never runs, error ToolResult returned.
- Runner: `proactiveRunner.test.ts` with injected fake coach run — success
  stores check-in + completes trigger + calls push; empty text retries/fails;
  timeout/missing API key/provider error outcomes; skip reasons never call the
  model; settings re-check; daily cap; ride debrief re-verification; late
  completion skips missed workout; moved/removed/renamed workout during grace
  skips (`workout_changed`); Training-state filing sequencing incl. stalled or
  failed filing still enqueues ride debrief within deadline.
- Push: `proactivePush.test.ts` with injected ntfy sender — quiet hours defer,
  stale skip, dismissed/read skip, push-off/topic-removed/kind-disabled skip,
  cap with extras skipped, single vs digest, generic readiness body, click
  URL, concurrent flush only one sends, sending recovery at startup, failure
  marks error, ntfy timeout, crash-after-insert still has pending push.
- Scheduler: `proactiveScheduler.test.ts` with fake time/timezone — readiness
  no health at 07:00 then HAE at 08:00 fires once; readiness once per local
  day; no health fetch after a completed readiness check-in (OW live fetch
  skipped); missed check grace window + watermark transaction; plan-read
  `provider_error` leaves watermark, `no_target`/`no_timezone` advances it;
  enable-midday does not retroactively check yesterday; no work when disabled;
  pump called.
- Routes: `routes/coach.test.ts` — auth, user scoping, read/dismiss/read-all,
  get by id, filters/cursor, route order (`/checkins/unread-count` is not
  swallowed by `/checkins/:id`); `routes/me` proactive settings validation
  round-trip (invalid HH:MM, max pushes range, all-or-nothing validation) and
  test-push endpoint (sends immediately, bypasses quiet hours/cap, requires
  topic, creates no check-in).
- Manual end-to-end: run the mock dev stack or a real local DB, import a ride
  matching a planned workout, confirm analysis → filing → trigger → check-in →
  Inbox → ntfy click link; toggle settings, simulate quiet hours/cap, simulate
  a missed day with a late import in the grace window. Run `bun fmt`,
  `bun lint`, `bun typecheck`.

## Phased delivery

### Phase 1 — Foundation + ride debrief (est. 3–4 days)

- Shared types, DB tables/migrations (incl. `activities.ride_ref`), settings
  repo, trigger/check-in repos with factories, `runServerCoachRun` extraction
  (deadline + typed result, adopted by Plan refresh and hidden Training-state
  filing), execution-time tool whitelist enforcement.
- Trigger queue worker; proactive runner with whitelist tools + read-only
  guidance builders; ride-debrief hook after Activity analysis + filing;
  stable ride reference.
- Check-in API routes (list/filter/get/read/dismiss/read-all), `/inbox` page
  with card/badge, basic settings card (enabled, ride debrief, push toggle,
  quiet hours, cap, topic, test push), settings UI wired into all layout
  variants.
- ntfy click header + timeout + `APP_BASE_URL`; push flush with quiet
  hours/cap/digest/atomic claim.
- Tests for the above + ADR-0011 and CONTEXT updates; README env update.

**Done when:** a fresh planned ride produces exactly one debrief check-in
(visible in Inbox, pushed within policy), re-imports/restarts do not duplicate
it, disabled/no-plan/unplanned/old rides produce none, and proactive runs
cannot write plan/profile even if the model requests a disallowed tool.

### Phase 2 — Readiness + missed workouts (est. 2–3 days)

- Extracted active health context + freshness check; HAE hook; readiness
  enqueue/re-arm; 15-min scheduler tick with readiness enqueue, missed-workout
  watermark/matching/grace window, queue pump, retention prune.
- Readiness/missed prompts + skip conditions; non-ride matching and
  intervals.icu limitation.
- Inline activity debrief strip and Plan page today readiness card + subject
  filters / `?date=` plan deep link; discuss-with-coach prefill flow.
- Scheduler, matching, runner, push and route tests.

**Done when:** readiness fires at most once per local day when there is a
today Planned workout and fresh today health data, missed fires once per
missed planned workout after the grace window, and both stay silent otherwise.

### Phase 3 — Follow-through (est. 1–2 days, optional)

- Actionable suggestions via existing Tool cards / confirmation flow (e.g.,
  "Ask coach to move this workout") without giving proactive runs write access.
- Settings "send test check-in" preview; observability counters in logs;
  polish digest copy and retention behavior.

## Open questions

- Should readiness ever fire on a rest day (no Planned workout today)? Default
  no for v1 to avoid noise; revisit with real usage.
- Should a completed *unplanned* ride ever produce a check-in? Default no;
  Activity analysis already covers it.
- Digest vs per-check-in push: v1 bundles multiple pending check-ins into one
  notification; confirm this matches the athlete's preference.
