# Automatic Strava activity descriptions — research and plan

Research date: 2026-12-16. Scope: write a short, automatic description to a
ride's Strava activity from the existing Strava integration, without buying a
third-party description service or a Strava AI add-on.

---

## TL;DR

- **Yes, this is possible with the integration we already have.** The write
  endpoint is `PUT https://www.strava.com/api/v3/activities/{id}` with a
  `description` field, using the `activity:write` scope. We already store a
  Strava token per user, so no new provider integration is needed.
- **No extra subscription is required for the feature itself.** The API request
  is free; the cost is only the text generation (zero if the description is
  deterministic). However, as of 2026 **creating a Strava API application
  requires a Strava subscription**. This project already has a registered app
  (`STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET`), so nothing new has to be
  bought. If that app ever has to be recreated, a Strava subscription is
  required first.
- **One-time re-authorization is required.** The token currently requests
  `activity:read_all,read`; it must also request `activity:write`. Existing
  tokens cannot gain the scope without the athlete going through the Strava
  consent screen again.
- **Start deterministic, not AI.** The screenshot's description
  (`Threshold | 4x8min @ 240W`) is a workout-shape label, not an AI essay. When
  the ride executed a planned workout, the plan already names the session; an
  unplanned ride is described by its own intervals. Either way no model is
  involved, there is no token cost and no new failure mode.
- **Policy warning before adding an AI note.** The June 1, 2026 Strava API
  Policy forbids using Strava Data in connection with an AI application,
  including "ingestion into a context window". If the ride came from Strava,
  feeding it to the coach and writing the answer back is exposed. The
  deterministic path avoids this. An AI path needs a deliberate decision (see
  §7).

---

## 1. What the screenshot actually shows

The activity has:

- a **title** that names the workout and its source:
  `MyWhoosh - Threshold 4x8min`;
- a **one-line description** that restates the workout shape:
  `Threshold | 4x8min @ 240W`;
- a "via restortrain.com" line, i.e. a third-party uploader wrote the ride and
  probably the description.

Two conclusions:

1. The target is a **short workout label plus a few metrics**, not a five-section
   coaching report. The existing activity analysis is far too long to publish.
2. We must **merge**, not replace. The uploader and the athlete may both have
   written text. Our description has to be a clearly owned block that can be
   updated or removed without touching the rest.

---

## 2. API facts that decide the design

| Fact | Detail | Source |
| --- | --- | --- |
| Update endpoint | `PUT /api/v3/activities/{id}` with an `UpdatableActivity` body; `description` and `name` are writable | [Strava API reference — Activities](https://developers.strava.com/docs/reference/#api-Activities-updateActivity) |
| Scope | `activity:write` is required. `activity:read_all` is additionally required to update "Only Me" activities | [Strava API reference](https://developers.strava.com/docs/reference/#api-Activities-updateActivity), [Authentication](https://developers.strava.com/docs/authentication/) |
| Scope grant | Scopes are granted at authorization time and returned in the token response (space-delimited, unlike the comma-delimited request/redirect); adding a scope means re-running the OAuth consent flow | [Authentication](https://developers.strava.com/docs/authentication/) |
| Ownership | The endpoint updates an activity owned by the authenticated athlete. It is not limited to activities our app created; third-party services routinely append to webhook-received activities | [Strava API reference](https://developers.strava.com/docs/reference/#api-Activities-updateActivity), [community example](https://communityhub.strava.com/developers-api-7/question-about-updating-activity-descriptions-using-the-strava-api-9125) |
| Format | The description is plain text. Line breaks need CRLF (`\r\n`), not bare LF; UTF-8 / emoji work | [Line break in description](https://communityhub.strava.com/developers-api-7/line-break-in-description-10304), [Emoji in activity descriptions](https://communityhub.strava.com/developers-api-7/emoji-in-activity-descriptions-13349) |
| Length | The Strava UI caps descriptions at 1,000 characters (community-observed); the API does not document a separate limit. Cap our block well below it (900) | [Strava API reference](https://developers.strava.com/docs/reference/#api-Activities-updateActivity) |
| Rate limits | Default app: 200 requests / 15 min and 2,000 / day. One GET + one PUT per ride is negligible | [Rate limits](https://developers.strava.com/docs/rate-limits/) |
| App creation | "A Strava subscription is a prerequisite for creating an app" | [Getting started](https://developers.strava.com/docs/getting-started/) |
| API cost | API access is currently provided at no charge, but Strava reserves the right to charge in future | [API Agreement 2026, §3.2](https://www.strava.com/legal/api) |

### 2.1 What "without a subscription" can mean

There are three possible subscriptions in play:

1. **Strava Premium / subscription.** Required to *create* an API app in 2026.
   The project already has an app, so this feature adds no subscription. If the
   athlete does not have a Strava subscription at all, the Strava API path is
   closed and no amount of code changes that.
2. **A third-party description service** (the kind that writes "via
   restortrain.com"). Not needed: our server can write the description itself.
3. **An AI model subscription.** Not needed for the deterministic label. The
   existing coach model is only used if we choose the AI-note variant, and it
   is paid through the athlete's existing provider key.

So the answer to the literal question is: **yes, no new subscription is needed
for the write path; the app is already registered.**

---

## 3. The compliance constraint nobody mentions

The June 1, 2026 API Policy is much stricter than the old terms. Two sections
matter here:

> **§5.3 No AI/ML Training, Fine-Tuning, Grounding, Evaluation, Embedding, or
> Retrieval-Augmented Generation.** You may not use the Strava API Materials or
> Strava Data, directly or indirectly, in connection with the development,
> training, evaluation, or operation of any AI Application. This prohibition
> extends to … ingestion into a context window or working memory …

> **§5.10 No Sale, License, or Transfer to Third Parties.** … You may not …
> make available … any Strava Data to any third party — including … AI
> Application providers, or model developers — even if a user of your Developer
> Application consents.

Source: [Strava API Policy (2026)](https://www.strava.com/legal/api_policy).

Implications:

- **Deterministic description: no AI exposure.** We compute the text from
  numbers in our own database. Strava only receives the final text. This is the
  recommended v1.
- **AI description from a Strava-imported ride: exposed.** The activity's
  streams and summary are Strava Data; sending them to a model is exactly what
  §5.3 describes. Writing the model's output back to Strava makes the exposure
  visible and easy to audit.
- This is not a new problem introduced by this feature: the existing analysis
  pipeline already sends Strava-imported rides to the coach. The plan should
  not make it worse, and should not pretend the policy does not exist. For a
  strictly compliant AI variant, generate from a non-Strava source (the
  MyWhoosh/FIT upload or the intervals.icu copy) and use Strava only as the
  write target.

This note is not legal advice. Before shipping an AI variant against
Strava-imported rides, ask `developers@strava.com` in writing.

---

## 4. Design options

| Option | What it writes | Model call | Cost | Policy risk | Recommendation |
| --- | --- | --- | --- | --- | --- |
| **A. Workout label** | Plan name (`Sweet Spot 3×12`) or interval shape (`4×8 min @ 240 W`) + one metrics line | none | none | none | **Ship first** |
| **B. Label + coach line** | A + one sentence extracted/generated from the analysis | one cheap call | model tokens | high if the ride came from Strava | Phase 2, opt-in, non-Strava source only |
| **C. Full AI description** | 2–4 sentences of narrative | one call | model tokens | high | Not recommended; longer than the example and duplicates the app |

Option A matches the screenshot closest and is the least fragile. It also works
for rides imported from Strava, FIT, Wahoo or intervals.icu, because it only
needs the summary and intervals we already store.

---

## 5. Proposed architecture

```
Strava webhook / manual sync / intervals.icu import
        │
        ▼
importActivity() ──► queueAnalysis()          (existing)
        │
        └──────────► stravaDescriptionQueue.enqueue()   (new)
                              │
                              ▼
                    stravaDescription.render()           pure, deterministic
                              │
                              ▼
              stravaDescriptionPublisher.publish()      read-modify-write
                     │                    │
                     ▼                    ▼
          GET /activities/{id}     PUT /activities/{id}
                     │                    │
                     └────────► strava_description_sync table
                                        │
                                        ▼
                              GET /api/activities/:id
                              GET /api/strava/status
                                        │
                                        ▼
                              web: StravaDescriptionCard
```

### 5.1 Modules

| File | Owns |
| --- | --- |
| `apps/server/src/lib/stravaConnection.ts` | Move the Strava token row/store, provider, `OAuth2Flow` instance and `getValidToken` out of `routes/strava.ts` so the publisher and routes share one connection. Mirrors `intervalsIcuConnection.ts`. |
| `apps/server/src/lib/stravaDescription.ts` | Pure functions: derive the workout label, render the block, merge it into an existing description, truncate, detect athlete edits. No I/O. |
| `apps/server/src/lib/stravaDescriptionRepo.ts` | The `strava_description_sync` table: read state, mark pending/published/skipped/error. |
| `apps/server/src/lib/stravaDescriptionPublisher.ts` | `publishForActivity(userId, activityId, options)`: load activity + Strava id, GET remote, merge, PUT, persist. Injectable `StravaFetch` seam for tests. |
| `apps/server/src/lib/stravaDescriptionQueue.ts` | Per-Strava-activity serialization, debounce, retry/backoff, startup sweep of interrupted rows. |
| `apps/server/src/routes/strava.ts` | Add `canWrite` to `/status`; keep webhook handling. |
| `apps/server/src/routes/activities.ts` | Expose `stravaActivityId`, description state and preview on `GET /:id`. Add publish/remove endpoints. |
| `apps/web/src/components/StravaDescriptionCard.tsx` | Preview, edit, publish/update/remove, scope prompt. |
| `apps/web/src/components/StravaConnect.tsx` | Auto-publish setting, scope warning, re-authorize CTA. |

### 5.2 Why a separate table, not columns on `activities`

`importActivity` deletes and re-inserts the activity row when a ride is updated
(see `activityImporter.ts`), so the local `activities.id` changes on every
re-import. The Strava activity id is stable. Store sync state keyed by
`(user_id, strava_activity_id)` so a re-import, a restart or a re-analysis does
not lose the fact that we already published.

```sql
CREATE TABLE IF NOT EXISTS strava_description_sync (
  user_id             TEXT NOT NULL,
  strava_activity_id  TEXT NOT NULL,
  activity_id         TEXT NOT NULL,          -- current local row, for joins
  status              TEXT NOT NULL,          -- pending|published|skipped|error
  rendered_text       TEXT,                   -- last block we rendered
  published_text      TEXT,                   -- exact block we last wrote
  rendered_hash       TEXT,                   -- to skip unchanged renders
  remote_hash         TEXT,                   -- to detect athlete edits
  error               TEXT,
  published_at        TEXT,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, strava_activity_id)
);
```

A separate table also keeps the activity JSON payload small and makes the state
inspectable without parsing `summary`/`records`.

### 5.3 The description block

Use explicit, human-readable markers so the merge is unambiguous:

```text
[fit-analyzer]
4×8 min @ 240 W
1h15 · 27.7 km · NP 231 W · 902 kJ · HR 152
[/fit-analyzer]
```

Rules:

- Markers are required. Without them we cannot tell our block from athlete text.
- Line endings are `\r\n`.
- Total block stays under 900 characters. Drop the metrics line before
  truncating the headline; never cut a marker.
- No markdown, no HTML, no emoji by default. Plain text is what Strava
  renders. Emoji are allowed if we later add them, but they add noise.
- The block is appended after a blank line; existing text is never deleted.

### 5.4 Deriving the workout label

Inputs: the planned workout the ride executed (when there is one), plus
`summary`, `intervals` and the detected interval minutes.

1. **Plan first.** A ride that executed a planned workout is named by the plan:
   the same day, a ride sport (`Ride` / `VirtualRide`), closest planned start
   when the day holds several, within 3 h. The plan is the record of what the
   session was. A zone inferred from average power is not: it labelled every
   ride "Tempo", which is what forced this rule.
2. **Shape otherwise.** If there are at least 2 intervals with similar
   durations (within 15%) and similar average power (within 10%), render
   `<count>×<rounded minutes> min`. If there is one long interval, render
   `<rounded minutes> min`. Otherwise `steady`.
3. **Power.** Round to the nearest 5 W. Prefer the interval average over the
   ride average; for a steady ride, use normalized power. A ride that recorded
   no power gets the shape alone (`steady`).
4. **Metrics line.** Duration (`1h15` / `45m`), distance (`27.7 km`), NP,
   total work (`902 kJ`), average HR. Omit any missing value; never print
   `null`.

The result for an unplanned ride with the screenshot's intervals:

```text
[fit-analyzer]
4×8 min @ 240 W
1h15 · 27.7 km · NP 231 W · 902 kJ · HR 152
[/fit-analyzer]
```

The same ride inside a planned session would instead carry the plan's title,
e.g. `Sweet Spot 3×12`. This is illustrative; the renderer uses the stored
numbers, not the screenshot. Reading the plan costs a request to intervals.icu
or Google Calendar, so it is cached per user for a minute and given a 1.5 s
deadline; a missing or slow plan falls back to the ride's own label.

### 5.5 Merge algorithm

Given `current` (remote description), `lastPublished` (from the table) and
`rendered` (new block):

1. `current` empty → write `rendered`.
2. `lastPublished` is non-empty and `current` contains it exactly → replace that
   exact substring with `rendered`. This is the normal update path.
3. `current` contains our start/end markers but not `lastPublished` → the
   athlete (or another app) edited the block. **Skip** and mark
   `athlete_edited`, unless the caller passes `force`.
4. No markers → append `\r\n\r\n` + `rendered` to `current`. This preserves a
   description written by MyWhoosh / restortrain / the athlete.
5. If the resulting text exceeds 900 characters, shorten the metrics line, then
   the headline, then the markers last. If it still does not fit, skip and
   report rather than write a broken block.

Idempotency: if `rendered_hash === rendered_hash` in the table **and** the
remote still contains `lastPublished`, do nothing. No PUT, no webhook noise.

### 5.6 Publishing flow

`publishForActivity(userId, activityId, { force, text })`:

1. Load the activity row. If it has no `strava_activity_id`, find the ride on
   Strava: `GET /athlete/activities?after=<start - 1 h>&before=<start + 1 h>`
   and match on the start instant (±1 min, same ride type, closest start wins).
   Duration and distance are not used — they let a neighbouring ride match, and
   a description on the wrong ride is worse than none. A match is stored as the
   activity's `strava_activity_id`, so later publishes and the activity list
   reuse the link. No match, or no start time → `not_linked`. This is what lets
   a ride uploaded here from a head unit get a description even though it was
   not imported from Strava. A stored link is verified against the fetched
   activity's `start_date` before writing: if it is off by more than a minute it
   is dropped and matched again, so a link written by an earlier, looser rule
   cannot keep updating the wrong ride.
2. Load the token. If the scope lacks `activity:write`, return
   `scope_missing` without calling Strava. Parse the stored scope on both
   separators: the token endpoint returns `"read activity:read_all
   activity:write"`, the redirect returns `"read,activity:read_all,activity:write"`.
3. `GET /activities/{id}` to read the current `description` (and `name` only
   for diagnostics). If the activity is still processing (`resource_state`),
   retry once after a short delay.
4. Render (or use the athlete's edited `text` from the preview).
5. Merge as in §5.5.
6. `PUT /activities/{id}` with `{ description }`. Do **not** send `name` unless
   the user explicitly asks for title updates.
7. Persist `published_text`, `rendered_hash`, `remote_hash`,
   `published_at = now`, `status = published`.
8. On `401` / `403`: `scope_missing` (the athlete may have unchecked write).
   On `404`: `not_found` (deleted or private to another athlete). On `429` /
   `5xx`: retry with backoff, then `error`.

The publisher never throws into the import path; it records an error state. A
failed description must not fail an activity import.

### 5.7 Queue and triggers

- **On import (create):** enqueue with a 30–60 s debounce. The uploader
  (restortrain, MyWhoosh, Garmin) may write its own description moments after
  the activity appears; reading too early can race and either lose its text or
  be overwritten by it. A short delay lets the uploader settle.
- **On activity analysis done:** if the AI note is enabled, enqueue a second
  publish. The first deterministic publish remains the fallback if the analysis
  fails.
- **Manual:** the activity page's "Publish" button calls the endpoint directly
  and bypasses the debounce.
- **Re-import / update:** enqueue only if the rendered text changed. The
  separate table makes that decision possible across row replacement.
- **Startup:** rows left `pending` are re-enqueued; rows left `publishing` in a
  future version are treated as pending. This mirrors the analysis queue's
  restart behavior.

Serialize per `strava_activity_id` with an in-memory promise map so two
webhooks for the same ride cannot interleave GET/PUT. The queue is small; no
new job table is needed for v1.

### 5.8 Scope and re-authorization

- Change `stravaProvider.scope` in the new `stravaConnection.ts` to
  `read,activity:read_all,activity:write`.
- Add `canWrite` to `GET /api/strava/status`, derived from
  `token.scope.split(",").includes("activity:write")`.
- Add a `?force=1` (or `?reauthorize=1`) variant of `GET /api/strava/connect`
  that sets `approval_prompt=force`, so the settings page can send an existing
  user through the consent screen again. Strava should prompt automatically
  when a new scope is requested, but forcing it makes the UX deterministic.
- The settings Strava card shows a "Reconnect to enable descriptions" button
  when connected but `canWrite === false`. Do not silently fail on publish.

### 5.9 API surface

| Endpoint | Purpose |
| --- | --- |
| `GET /api/strava/status` | Add `canWrite` |
| `GET /api/activities/:id` | Add `stravaActivityId` and `stravaDescription` state (status, preview, publishedAt, error, athleteEdited) |
| `GET /api/activities/:id/strava-description` | Preview: rendered text, remote description, link/scope state |
| `POST /api/activities/:id/strava-description/publish` | Body `{ text?, force? }`; publish now |
| `DELETE /api/activities/:id/strava-description` | Remove our block (only when it matches `published_text`, unless `force`) |
| `PATCH /api/me/settings` | `stravaAutoDescription: "off" \| "compact" \| "detailed"` |

`compact` writes the headline only; `detailed` writes the headline + metrics
line. Default `off`; the athlete opts in.

### 5.10 Web UI

- **Activity page:** a `StravaDescriptionCard` below `ActivityAnalysis`, using
  the existing panel/card styling. It shows the preview in a textarea (editable
  before publishing), a primary "Publish to Strava" / "Update on Strava"
  button, a secondary "Remove", and a status line. Every ride gets the card;
  when it is not linked yet the status line says the Strava activity is matched
  at publish. The preview hides the marker lines — they are wire format, not
  content — and says so; editing shows the raw block because that is what gets
  sent. If write scope is missing, it shows "Reconnect Strava".
- **Settings → Strava:** a "Ride descriptions" fieldset with Off / Workout
  label / Label + metrics. A short note: "Plain text written by fit-analyzer.
  Existing description text is kept." The card also shows the write-scope
  state.
- **Mobile:** the card stacks; the textarea is full width; buttons are
  full-width on small screens, matching the existing settings cards.

### 5.11 Failure modes and handling

| Failure | Behavior |
| --- | --- |
| No matching Strava activity | `not_linked`; UI says no ride on Strava matched |
| Token lacks write | `scope_missing`; UI offers reconnect |
| Activity still processing | one retry after a short delay, then `error` |
| Description edited by athlete | `athlete_edited`; do not overwrite unless force |
| Another app overwrote the description | markers missing → append, never delete |
| 429 / 5xx | backoff retry; record the final error |
| 401 / 403 | no retry; scope prompt |
| 404 | no retry; activity deleted or not visible |
| Text too long | shorten; if still too long, skip and report |
| Process restart | pending rows re-enqueued at startup |

---

## 6. Test plan

Pure unit tests (`stravaDescription.test.ts`):

- `deriveWorkoutLabel`: planned title wins; blank plan title ignored; 4×8 min;
  3×12 min; steady; one long interval; no power.
- `findPlannedWorkoutForRide`: same day; other day; non-ride sport; two rides
  that day; virtual ride; a ride far from both planned starts.
- `renderBlock`: compact vs detailed; missing metrics; CRLF; 900-char cap;
  markers never cut.
- `mergeDescription`: empty; athlete text only; existing block; athlete-edited
  block; markers without lastPublished; force; no duplicate markers.
- `isAthleteEdited`: hash comparisons.

Repo/queue tests (`stravaDescriptionPublisher.test.ts`,
`stravaDescriptionQueue.test.ts`):

- fake Strava fetch: GET returns empty / athlete text / our block / edited
  block; PUT captures the body.
- no Strava id → no HTTP call.
- scope missing → no HTTP call.
- 401 → `scope_missing`; 429 then success → retries; 404 → `not_found`.
- two concurrent publishes for the same Strava id run serially.
- re-import replaces the activity row; the state row still prevents a duplicate
  write.
- startup sweep re-enqueues `pending`.

Route tests:

- `GET /api/activities/:id` includes `stravaActivityId` and the description
  state.
- publish/remove endpoints enforce user scoping and return the right errors.

Manual verification:

1. Reconnect Strava with the new scope in dev.
2. Import or open a ride that exists on Strava.
3. Publish, then verify on strava.com that the text appears and the existing
   description is intact.
4. Publish again → no duplicate block.
5. Edit the block on Strava, publish again → `athlete_edited`, no overwrite.
6. Put text around the block on Strava, publish → only the block changes.
7. Run `bun fmt`, `bun lint`, `bun typecheck`.

---

## 7. The AI-note decision (phase 2, optional)

If the athlete wants a sentence like "Held 240 W through all four blocks with a
steady cadence; the last interval was the strongest", the cheapest
implementation is a dedicated short prompt after `markDone`:

- input: the stored summary, intervals and the finished analysis text;
- output: one sentence, max 200 characters, plain text;
- model: the athlete's existing coach model;
- write: append the sentence inside the block, republish once.

But the policy section in §3 applies. Three ways to proceed:

1. **Don't.** Ship the deterministic label; it is what the screenshot shows.
2. **Generate only from non-Strava data.** If the same ride was also imported
   from a FIT file or intervals.icu, use that copy for the prompt and Strava
   only as the write target. This requires a source-preference rule and is more
   work than it sounds.
3. **Accept the risk for a personal, single-athlete instance** and document it.
   This is a decision for the athlete, not a default.

Recommendation: ship option 1, then decide on 2/3 after the deterministic
version has been used for a few weeks.

---

## 8. Task breakdown

| # | Task | Size | Depends on |
| --- | --- | --- | --- |
| 1 | Extract `stravaConnection.ts` from `routes/strava.ts` (token store, provider, flow, `getValidToken`); keep behavior identical | S | — |
| 2 | Add `activity:write` to the scope, `canWrite` to status, `?reauthorize=1` connect variant | S | 1 |
| 3 | Add `stravaDescription.ts` renderer/merger + unit tests | M | — |
| 4 | Add `strava_description_sync` migration + repo + tests | S | — |
| 5 | Add publisher with injectable fetch + tests | M | 1, 3, 4 |
| 6 | Add queue (debounce, serialization, retry, startup sweep) + tests | M | 5 |
| 7 | Wire triggers: import (debounced), analysis done (optional AI), manual | S | 6 |
| 8 | Add activity/description API routes and extend `GET /activities/:id` | S | 5 |
| 9 | Add `StravaDescriptionCard` to `AnalysisView` | M | 8 |
| 10 | Add the auto-publish setting to `StravaConnect` and `PATCH /me/settings` | S | 2, 9 |
| 11 | ADR: "Strava descriptions are a managed block" (markers, merge, never clobber) | S | 3 |
| 12 | Manual verification with a real ride; `bun fmt`, `bun lint`, `bun typecheck` | S | all |

Suggested first PR: **1 + 2 + 3 + 4** (connection refactor, scope, renderer,
state table) with no user-visible change except the scope prompt. Second PR:
**5 + 6 + 7 + 8**. Third PR: **9 + 10**. The ADR can ride with the first or
second PR.

---

## 9. Acceptance criteria

- A ride that exists on Strava and is linked to the local activity can receive a
  description without any manual copying.
- A ride that was uploaded here from a head unit, Wahoo or intervals.icu gets the
  block too: publishing finds its Strava activity by start date and time and
  stores the link, so the list button reports the state afterwards.
- A ride whose start time matches no Strava activity of the same type is never
  written to a candidate that merely started nearby.
- A ride with no Strava counterpart writes nothing and reports "no matching
  Strava activity".
- The description matches the screenshot's shape: a workout label and one
  metrics line, not the full analysis. A ride that executed a planned workout
  is named after the plan; an unplanned one states its interval shape and power
  instead of guessing a training zone.
- Existing description text (from restortrain, MyWhoosh or the athlete) is never
  removed or reordered.
- Publishing twice does not duplicate the block.
- An athlete edit to the block is detected and not overwritten unless the
  athlete explicitly forces it.
- A missing `activity:write` scope produces a clear reconnect prompt, not a
  failed write.
- Auto-publish is off by default and can be turned off at any time.
- `bun fmt`, `bun lint` and `bun typecheck` pass.

---

## 10. Open questions

1. **Title too?** `PUT` can also change `name`. Default: no. Updating titles is
   more invasive and the screenshot's title already carries the workout name.
2. **Language.** The Strava UI is German but the description is English. Follow
   the coach's reply language, or add a dedicated description language setting?
3. **Marker visibility.** `[fit-analyzer]` is honest but visible. Is a subtler
   footer (`— fit-analyzer`) acceptable, at the cost of a less robust merge?
4. **Auto-publish scope.** Only new rides, or also the last N days on first
   enable? A backfill could write dozens of descriptions at once; recommend
   "new rides only, with a manual publish button for old ones".
5. **AI note.** Decide between "never", "non-Strava source only", or "personal
   risk accepted" (§7).
6. **Re-import updates.** If a ride is re-imported with corrected data, should
   the description update automatically? Recommended: yes, if the rendered text
   changed and the athlete has not edited the block.

---

## 11. Sources

- [Strava API v3 reference — Activities](https://developers.strava.com/docs/reference/#api-Activities-updateActivity)
- [Strava API authentication and scopes](https://developers.strava.com/docs/authentication/)
- [Strava API getting started — subscription prerequisite](https://developers.strava.com/docs/getting-started/)
- [Strava API rate limits](https://developers.strava.com/docs/rate-limits/)
- [Strava API Agreement (2026)](https://www.strava.com/legal/api)
- [Strava API Policy (2026)](https://www.strava.com/legal/api_policy) — §5.3, §5.10
- [Community: updating activity descriptions via the API](https://communityhub.strava.com/developers-api-7/question-about-updating-activity-descriptions-using-the-strava-api-9125)
- [Community: line breaks in descriptions (CRLF)](https://communityhub.strava.com/developers-api-7/line-break-in-description-10304)
- [Community: emoji / UTF-8 in descriptions](https://communityhub.strava.com/developers-api-7/emoji-in-activity-descriptions-13349)
