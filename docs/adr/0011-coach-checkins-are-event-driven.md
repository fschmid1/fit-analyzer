# Coach check-ins are event-driven

The coach already owns its runs end to end (ADR-0008) and keeps durable
knowledge in Training state (ADR-0009), but it still waits for the athlete to
open Trainer chat or an Activity. We decided to add short, timely **Coach
check-ins** produced from real training facts by **Coach triggers**:

- **Ride debrief** — after a fresh planned ride is analysed and its hidden
  Training-state filing call settles, compare the ride with the planned workout
  and write a verdict plus one next step.
- **Readiness** — when fresh sleep/recovery data for today arrives on a day
  with a planned workout, give a go / adjust / easy verdict.
- **Missed workout** — the day after a planned session with no matching
  Activity or Cross-training session, after a 12:00 local grace window, offer a
  way forward.

## Decision

- **A trigger is a durable row** in `coach_triggers`, keyed by a dedupe key and
  carrying identifiers only. A persisted queue runs due triggers with at most
  one in flight per athlete and two total; interrupted runs are requeued on
  startup and retryable failures get one 15-minute retry.
- **A check-in is a stored message** in `coach_checkins`, independent of any
  trainer thread. The coach writes only the markdown body; the server derives
  title, subject, action link and ntfy tags deterministically in
  `proactivePolicy.ts`. Tool cards store only successful non-silent calls.
- **Proactive runs are read-only.** They use the athlete's global coach model
  through `runServerCoachRun` with a shared 15-minute run deadline, and tools
  are enforced as a whitelist both in the definitions sent to the provider and
  before `executeTool` runs. Plan/profile writes stay behind chat confirmation
  rules; proactive runs may only file Training state through the silent
  `record_training_note` tool (ADR-0009).
- **Every coach run has a deadline.** `runServerCoachRun` extracts the shared
  loop/deadline plumbing from Plan refresh and hidden filing, so a stalled
  provider call cannot block the ride-debrief hook.
- **Ride identity is stable.** `activities.ride_ref` is persisted at import
  (`strava:<id>`, `wahoo:<id>`, `intervals-icu:<id>` or
  `fit:<startInstant>:<totalTimerTime>`) and preserved on updates and
  intervals.icu stamping (ADR-0010). Triggers and check-in subjects key off it,
  so a ride that is deleted and imported again resolves to the new activity id
  without duplicating the check-in.
- **Plan reads are explicit.** Proactive paths read with `includeStarted: true`
  and a date window so a workout that already started is still found. Missed
  checks advance a per-user watermark only after a successful plan read; a
  provider failure leaves it for the next tick. Enabling proactive sets the
  watermark to yesterday so it never checks retroactively.
- **Costs are bounded.** Fresh rides only (today/yesterday in the training
  timezone), plan match required, at most one readiness check-in per local day,
  one missed check per local day, at most four model-call attempts per user per
  local day, and queue caps. Missing API key marks the trigger skipped without
  a push.
- **In-app is the source of truth; push is optional.** A check-in is always
  stored. When push is enabled and the shared ntfy topic is set, the insert sets
  `push_status = 'pending'` in the same transaction that marks the trigger done,
  so a crash cannot lose the push. A flush re-checks eligibility (unread,
  proactive/push/kind enabled, topic, 12h staleness), defers during quiet hours,
  applies the per-local-day push cap, bundles into one ntfy message with a deep
  link, and uses an atomic `pending → sending` claim. Startup turns leftover
  `sending` rows into `error` (at-most-once). Readiness pushes are intentionally
  generic so health numbers never leave the app through ntfy.
- **Freshness is source-derived.** `hasHealthForLocalDate` reads the persisted
  `health_daily_history` snapshot for the local date and qualifies only a sleep
  night, resting HR or HRV; daytime heart-rate readings, weight and temperature
  do not qualify. The snapshot comes from the iOS app, and its upload is what
  sets off the readiness trigger (ADR-0013), from 07:00 local time on; the
  scheduler picks up what was uploaded earlier.

## Considered Options

- **Write check-ins into a trainer thread** — rejected: threads are throwaway
  (ADR-0009), and a check-in must survive thread expiry, forks and compaction.
- **Let the coach choose title, action and tags** — rejected: deterministic
  presentation keeps deep links and notification privacy reviewable in code.
- **Give proactive runs write tools** — rejected: unattended writes to the plan
  or profile would bypass the athlete confirmation rules.
- **Filter tool definitions without execution-time enforcement** — rejected: a
  model can still request a tool name not in the definition list; only rejecting
  it before `executeTool` is a real boundary.
- **A general notification platform** — rejected for v1: only the three
  check-in kinds are in scope; unplanned rides already get an Activity analysis.
- **Retry pushes tightly on transport errors** — rejected: noisy duplicates are
  worse than a missed push when the in-app Inbox is the source of truth.

## Consequences

- `coach_triggers` is the audit log of why a check-in exists or why it was
  skipped; `coach_checkins.push_status`/`push_error` record delivery.
- Proactive runs cost a model call only when settings, freshness, plan match
  and health preconditions all pass; pre-model skips never call the provider.
- Readiness and missed checks depend on the training timezone; without a
  connected plan target or timezone they stay silent.
- Non-ride missed checks need a source of Cross-training sessions: intervals.icu
  connected, or the iOS app having sent a workout before and uploaded since the
  day ended (ADR-0013). Otherwise the check is skipped, because a missing session
  could just be one we were not told about. The settings card states this.
- Dismissed check-ins and terminal triggers are pruned after 90 days.
- `formatPlanWorkoutsForPrompt` and read-only Training-state/plan guidance keep
  proactive prompts free of write-tool instructions and second plan reads.
