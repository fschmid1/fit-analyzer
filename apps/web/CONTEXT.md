# Web

React/Vite client for FIT analysis. Owns FIT file parsing in the browser, charting and interval UX, activity history, trainer chat UI, Strava connect flows, and user-facing settings.

## Language

### Coach

**Coach**:
The model whose replies the web renders as markdown in trainer chat, activity analysis and Inbox check-ins. The athlete picks which model plays the coach in Settings.
_Avoid_: trainer, assistant, bot, AI

**Tool card**:
The interactive card the web renders from one coach tool call (zone breakdown, power curve, weather, calendar sync), collapsed to a labelled header until the athlete expands it. The coach's prompt states these are already on screen, so a reply interprets a card instead of restating it.
_Avoid_: tool output, tool result box, widget

**Verbosity**:
The athlete's chosen level of detail for every coach reply — Concise, Standard or Detailed. It scales the reply shape (bullets, rationale, extra sections) and never changes an activity analysis's fixed sections.
_Avoid_: length, brevity, tone, detail level

**Coach instructions**:
The athlete's own free-form standing instructions, appended to every coach system prompt and subordinate to the built-in rules. Empty by default and capped at 2000 characters.
_Avoid_: system prompt, custom prompt (the athlete adds to the prompt, never replaces it)

**Coach trigger**:
One durable reason for the coach to consider writing a check-in (a ride finished, health arrived, a planned day passed); shown to the athlete only through the resulting check-in.

**Coach check-in**:
One short message the coach writes from a trigger, shown in the Inbox and inline on the Activity or Plan page. Carries read/dismissed state, Tool cards, a primary subject link and a "Discuss with coach" action.
_Avoid_: notification (that is the ntfy push of a check-in)

**Check-in kind**:
`ride_debrief`, `readiness`, or `missed_workout`.

**Ride reference**:
The stable identity of a ride across re-imports and source stamping, used by check-in subjects so a ride that was deleted and restored still resolves.

**Inbox**:
The page listing stored Coach check-ins newest first, grouped by training-timezone local day, with kind filters and dismiss.

**Push policy**:
Quiet hours and the daily push cap that decide whether a check-in also leaves the app through ntfy.

### Athlete and activity

**Athlete**:
The person the coach trains and writes for. Distinct from the **Coach**, which writes: the athlete reads the replies, wears the sensors, and owns the profile, zones and goals.
_Avoid_: rider, client, trainee

**Activity**:
A recorded ride: the FIT-derived summary, records, laps and intervals the app stores and analyses. Distinct from a **Planned workout**, which is prescribed rather than recorded.
_Avoid_: session, workout (that word belongs to a Planned workout)

**Activity analysis**:
The coach's structured report on one Activity, with its fixed sections. The web only shows it: either the stored report, or the coach run still producing it, which the page attaches to and can stop or ask to redo.
_Avoid_: ride summary, ride report, AI analysis, review (the summary is the recorded data, not the coach's reading of it)

**Cross-training session**:
A completed non-ride training session — strength, run, swim, yoga — imported from intervals.icu or Apple Health as a summary and shown in Activity History beside the rides, with its notes and tags. Read-only and never charted; the coach uses it as load and scheduling context. Distinct from an **Activity**, which is a ride.
_Avoid_: activity, workout, gym log

### Training state

**Training state**:
The per-athlete store shown on the Plan page: the coach's weekly narrative, the athlete's constraints and feedback, and the Refresh log. A chat thread holds no durable state, so any thread can be deleted without the coach losing anything.
_Avoid_: memory, context, thread history

**Training note**:
One entry of Training state. The athlete can delete any note, and can add or edit constraints and feedback by hand; the narrative is written by the coach.
_Avoid_: memory entry, note (bare "note" is ambiguous with activity notes)

**Refresh log**:
The list on the Plan page of past Plan refreshes, one entry per Plan week.
_Avoid_: refresh history, thread

### Trainer chat

**Attachment**:
An image the user adds to a trainer chat message as visual input for the coach model. Input-only: the coach never generates attachments.
_Avoid_: photo, picture, upload (as a noun for the stored object)

**Attachment travel rule**:
When building a provider payload, attachments ride with the history slice as-is: every included message carries its own attachments, and compaction ages them out together with the text they belong to. There is no separate image window or replay policy.
_Avoid_: image memory, re-sending images

**Upload-first**:
The flow where attachment bytes are POSTed to a dedicated endpoint before the chat message is sent; the message itself stays JSON and references attachments by id.
_Avoid_: inline upload, multipart chat send