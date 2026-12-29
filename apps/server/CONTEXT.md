# Server

Bun HTTP API and production web host. Owns SQLite access, activity persistence, cross-training session import, Strava integration, trainer chat streaming, attachment storage, and the training calendar.

## Language

### Coach

**Coach**:
The model that answers in trainer chat, analyses a single activity, writes the plan-refresh summary, and writes short proactive check-ins. The athlete's coach model is a per-user setting, overridable per trainer thread.
_Avoid_: trainer, assistant, bot, AI

**Tool card**:
The interactive card the web renders from a tool result. The coach's prompt states that every tool result reaches the athlete as a card, so the coach interprets and names the card instead of restating its contents.
_Avoid_: tool output, tool result box, widget

**Verbosity**:
The athlete's chosen level of detail for every coach reply — Concise, Standard or Detailed. It scales the reply shape (bullets, rationale, extra sections) and never changes an activity analysis's fixed sections.
_Avoid_: length, brevity, tone, detail level

**Coach instructions**:
The athlete's own free-form standing instructions, appended to every coach system prompt and subordinate to the built-in rules. Empty by default and capped at 2000 characters.
_Avoid_: system prompt, custom prompt (the athlete adds to the prompt, never replaces it)

**Coach run**:
One execution of the coach that produces one reply: a trainer chat answer, an activity analysis, a Plan refresh, or a Coach check-in. The server owns it end to end — it starts, continues and stores its result whether or not a page is open, and a page only attaches to watch it or stops it on the athlete's request. Every run shares the 15-minute run deadline.
_Avoid_: stream, generation, job, request (a stream is the view a client attaches to, not the run itself)

**Coach trigger**:
One durable reason for the coach to consider writing a check-in: a planned ride finished, fresh health arrived, or a planned day passed. A trigger carries identifiers only and is deduped by a stable key.
_Avoid_: event (events are calendar and Strava events)

**Coach check-in**:
One short message the coach writes from a trigger. The coach writes the markdown body; the server deterministically derives title, subject, action link and ntfy tags from the kind and subject. Carries read/dismissed state, Tool cards and push state.
_Avoid_: notification (that is the ntfy push of a check-in)

**Check-in kind**:
`ride_debrief`, `readiness`, or `missed_workout`.

**Ride reference**:
The stable identity of a ride across re-imports and source stamping (`strava:<id>`, `wahoo:<id>`, `intervals-icu:<id>`, or `fit:<startInstant>:<totalTimerTime>`), persisted as `activities.ride_ref` and preserved on updates. Used in trigger dedupe keys and check-in subjects because a ride that is deleted and restored gets a new `activities.id` (ADR-0010).

**Inbox**:
The page listing stored Coach check-ins newest first, grouped by the athlete's training-timezone local day.

**Push policy**:
Quiet hours and the daily push cap that decide whether a check-in also leaves the app through ntfy. In-app storage is always the source of truth.

### Athlete and activity

**Athlete**:
The person the coach trains and writes for. Distinct from the **Coach**, which writes: the athlete reads the replies, wears the sensors, and owns the profile, zones and goals.
_Avoid_: rider, client, trainee

**Activity**:
A recorded ride: the FIT-derived summary, records, laps and intervals the app stores and analyses. Distinct from a **Planned workout**, which is prescribed rather than recorded.
_Avoid_: session, workout (that word belongs to a Planned workout)

**Same ride**:
One recording delivered by several providers (Strava, Wahoo, intervals.icu) or a FIT upload. Two recordings are the same ride when they start within two minutes, overlap, and either their durations or their whole recorded spans, stops included, are about as long (`lib/sameRide.ts`). An import that matches a stored ride links its provider id to that row, whichever arrived first. The stored row keeps its data, analysis and Ride reference; only the source it was first imported from may update it later, or any source while the row has no records. A FIT upload, parsed by the web app or sent as a raw file by the iOS app, is always stored as its own row, so a client must not repeat an upload whose outcome it does not know.
_Avoid_: duplicate, merge (no data is combined)

**Activity tombstone**:
The record that the athlete deleted a provider ride here, one per provider id the ride carried, with the time it was recorded. Every import skips it, also from a provider that delivers the Same ride only later, so a deleted ride does not come back. A FIT upload restores it: the new row takes over the provider ids and the tombstones go.
_Avoid_: soft delete, archive, blocklist

**Activity analysis**:
The coach's structured report on one Activity, with its fixed sections. The server queues it when a ride dated within the last seven days (today included) is imported; an older ride is analysed only when the athlete opens it. It runs as a coach run without a client, and the activity row holds its state (waiting, running, done, failed) and the finished report.
_Avoid_: ride summary, ride report, AI analysis, review (the summary is the recorded data, not the coach's reading of it)

**Ride metrics**:
The values derived once from an Activity's per-second records — peak powers, normalized power, distance — and stored on its row. Lists and statistics read them instead of the records; a version number forces a recompute when the maths changes.
_Avoid_: summary (that is what the importer stored), cache

**Training load**:
Daily TSS from rides plus the load intervals.icu reports for cross-training sessions (Apple Health workouts have none and are left out), and the fitness (CTL), fatigue (ATL) and form (TSB) averages over it. Measured against the athlete's own FTP, or the estimate when none is set.
_Avoid_: training stress, volume

**Cross-training session**:
A completed non-ride training session — strength, run, swim, yoga — imported from intervals.icu or **Apple Health** as a summary: date, sport, duration, heart rate, and from intervals.icu also training load, kilograms lifted, notes and tags. A workout known from both shows once, as the intervals.icu one. The coach reads it as load and scheduling context and never analyses it like an **Activity**, which is a recorded ride. Distinct from a **Planned workout**, which is prescribed.
_Avoid_: activity, workout, gym log, session (bare "session" is ambiguous)

**Health sync**:
An upload from the iOS app with what **Apple Health** holds: summarised days and finished non-ride workouts. Checked whole and stored whole. When it brings today's sleep, resting heart rate or HRV it can set off a readiness check-in, and its time tells whether a missing workout means anything.
_Avoid_: health import, webhook, polling

**Managed description block**:
The plain-text block between `[fit-analyzer]` markers that the app writes into a Strava activity description. The athlete's and the uploader's text around it is never touched; a block the athlete edited is skipped unless they force a replace.
_Avoid_: Strava description (the whole field), caption, note

**Workout label**:
The managed block's headline: the **Planned workout**'s title when the Activity executed one (same day, ride sport, closest planned start), otherwise the recorded intervals' shape and power (`4×8 min @ 240 W`). Never a training zone inferred from average power — that named every ride "Tempo".
_Avoid_: focus, zone, ride type

**Description sync**:
The per-(athlete, Strava activity) record of the managed description block: rendered and last published text, hashes, status and error. Keyed by the Strava activity id because a ride that is deleted and restored gets a new local id.
_Avoid_: description cache, publish state (bare "sync" is Plan sync or provider import)

**Strava match**:
The Strava activity behind a local Activity that was not imported from Strava — same start date and time, and a ride type, uploaded from a head unit or MyWhoosh instead. The Strava import links it when it recognises the Same ride; otherwise a publish resolves the match before writing and stores the id on the activity, so later publishes reuse it without asking Strava again. Duration and distance are not match keys; they used to pick a neighbouring ride.
_Avoid_: link, pairing, strava link

### Training state

**Training state**:
The per-athlete store of everything the coach needs between conversations: constraints, feedback and the weekly narrative. A chat thread holds no durable state, so any thread can be deleted without the coach losing anything.
_Avoid_: memory, context (the prompt context of one turn), thread history

**Training note**:
One entry of Training state: a type (constraint, feedback or narrative), text, an optional until-date, the date written and its author (coach or athlete). Distinct from a profile value such as FTP or zones, which is changed only after the athlete confirms.
_Avoid_: memory entry, note (bare "note" is ambiguous with activity notes)

**Refresh log**:
The list on the Plan page of past Plan refreshes, one entry per Plan week, each with the coach's summary and its Plan sync card.
_Avoid_: refresh history, thread (the refresh writes to no thread)

### Trainer chat

**Attachment**:
An image the user adds to a trainer chat message as visual input for the coach model. Input-only: the coach never generates attachments. Bytes live in SQLite, referenced by id.
_Avoid_: photo, picture, upload (as a noun for the stored object)

**Attachment GC**:
The transactional sweep after messages or a thread are deleted that removes attachment rows no message references anymore. An attachment is spared for its first 24 hours, because it is uploaded before the message that carries it; after that the sweep also covers uploads that were never sent.
_Avoid_: orphan cleanup, blob pruning

**Attachment travel rule**:
When building a provider payload, attachments ride with the history slice as-is: every included message carries its own attachments, and compaction ages them out together with the text they belong to. There is no separate image window or replay policy.
_Avoid_: image memory, re-sending images

**Upload-first**:
The flow where attachment bytes are POSTed to a dedicated endpoint before the chat message is sent; the message itself stays JSON and references attachments by id.
_Avoid_: inline upload, multipart chat send

### Training calendar

**Planned workout**:
A future training session the coach prescribes: date, start time, duration, focus, and description. Distinct from an **Activity**. Planned workouts exist as events on the training calendar; the app keeps no separate plan store.
_Avoid_: scheduled ride, appointment, training plan (the plan as a whole)

**Training calendar**:
The dedicated Google Calendar the app creates and owns for planned workouts, separated from the user's personal calendars by construction.
_Avoid_: fitness calendar, subscribed feed

**Calendar connection**:
The per-user authorization that lets the server act on the user's Google Calendar. One per user: connected or not.
_Avoid_: google login, google account link

**Plan sync**:
The whole-plan upsert that makes every plan target match the plan the coach emits: creates, updates in place, and deletes the app's future planned-workout events. On the primary target it never touches events that have already started or that the athlete edited since the last sync; on a projection it re-asserts the coach's plan.
_Avoid_: calendar import, one-way export

**Primary plan target**:
The plan target the coach reads back and whose athlete edits are honoured: the IntervalsIcu calendar when connected, otherwise the Training calendar. When it is disconnected, the next connected target becomes primary.
_Avoid_: source of truth, default calendar

**Projection**:
A plan target that receives the plan but is not read back. Re-asserted on every Plan sync; an athlete edit there is reported and then overwritten.
_Avoid_: mirror, replica, export

**Device mirror**:
The one-way copy of the coming week's intervals.icu rides into the athlete's iGPSPORT workout library, for the bike computer. It reads the calendar itself, including workouts and edits the athlete made there, and only changes iGPSPORT workouts it created. Not a plan target: the coach neither writes to it nor reads it back (ADR-0012).
_Avoid_: projection, plan target, export

**Sync key**:
The deterministic key the server computes for each planned workout and stamps into the calendar event, so Plan sync can recognise its own events across runs without duplicating them.
_Avoid_: plan id, workout id (there is no stored plan entity)

**Plan week**:
The Mon–Sun calendar week in the athlete's training timezone; the unit a Plan refresh keeps current.
_Avoid_: rolling week, next 7 days

**Plan refresh**:
The regeneration and Plan sync of the coach's forward plan that makes the upcoming Plan week current, whether it runs on the weekly schedule or on demand. Always a Plan sync, so an unchanged plan writes nothing new. It reads Training state, never a chat thread, and writes its summary to the Refresh log.
_Avoid_: replan, reschedule

**Refresh watermark**:
The per-user marker of the Plan week most recently refreshed, which keeps Plan refresh idempotent across ticks and self-heals missed runs. It records when a refresh happened, not what the plan contains — the calendar remains the plan.
_Avoid_: plan version, last sync (that name belongs to **Health sync**)
