# Training state is stored, and chat threads are throwaway

The plan, the profile and the Refresh watermark were already stored outside
chat (ADR-0002, ADR-0005), but the coach's durable knowledge of the athlete was
not. The weekly Plan refresh read its feedback context from the newest general
trainer thread and wrote its summary back there (ADR-0003). Deleting, forking or
compacting that thread silently erased what the coach knew about the athlete.

We decided that **no durable state lives only in a chat thread**. Threads are
conversations the athlete can start and throw away at any time. Everything the
coach needs between conversations lives in **Training state**, a per-athlete
store in SQLite.

## Decision

- A **Training note** is one entry of Training state: a type (`constraint`,
  `feedback` or `narrative`), free text, an optional until-date, the date it was
  written and its author (the coach or the athlete).
- **The coach files notes** by calling `record_training_note` in the same turn
  as its reply, like any other tool. The call is silent: it produces no Tool
  card, and its result only says whether the note was saved.
- **Feedback and constraints are filed without asking.** Profile values (FTP,
  zones, goal event) are not notes and keep their confirmation rule: the coach
  still asks before `update_profile`.
- **Narrative is one note per Plan week**, updated in place as the week
  unfolds. The Plan refresh writes the opening narrative for the upcoming Plan
  week — it runs before the week starts — and the coach updates it in place as
  the week unfolds; earlier weeks are read-only. The coach's prompt carries the
  last 8 weeks.
- A note whose until-date has passed **drops out of the prompt** and stays in
  the store.
- The single-Activity analysis files notes through a **second, hidden model
  call** after the report, on the athlete's global coach model. It runs only
  when there is something to file and is never shown.
- **The Plan refresh reads no thread.** Its context is Training state, the
  plan, recent Activity and health data. It uses the athlete's global coach
  model, not a thread's override.
- The refresh writes its summary and tool card to a **Refresh log** on the
  Plan page, one entry per Plan week. The notification on a new plan is
  unchanged.
- The Plan page shows the Refresh log, the narrative and the feedback list.
  The athlete can delete any note and add or edit constraints and feedback by
  hand. Hand-written notes are marked as athlete-authored and are never
  overwritten by the coach.
- **Compare mode is removed.** Filing twice from two models on one turn would
  duplicate notes, and the mode existed only to compare replies.
- A one-time migration runs at server start. It deletes the threads listed in
  each user's `compare_thread_ids`, then drops the Compare settings and
  columns. It extracts Training state from each user's general threads, which
  then remain as ordinary chats.
  _Update 2026-12: the migration has run everywhere and its code is removed. A
  database that never ran it must first start a release from before then._

## Considered options

- **Keep a privileged thread as the store of the coach's durable knowledge** —
  rejected: one thread that must not be deleted is a store with a worse
  interface, and forks, compaction and history replacement can still change it.
- **Store-only extraction after each turn, with no tool** — rejected: a second
  request per turn costs latency or a background job that can be lost, and
  the coach already has the context in hand.
- **Extraction proposes, the athlete approves** — rejected: it turns every
  chat into a review queue.
- **One narrative note per turn, condensed at the refresh** — rejected: interim
  notes accumulate until the refresh, and a failed refresh leaves the week
  uncondensed.
- **No until-date, the coach retracts stale notes** — rejected: it depends on
  the coach noticing, which is the failure that thread-bound state already
  had.
- **A tool loop around the single-Activity analysis** — rejected: the analysis
  has a fixed section contract (ADR-0004), and a tool loop around it risks
  changing the report's shape.
- **Remove Compare mode from the UI only** — rejected: unused server routes and
  columns are code that still has to be maintained.
- **Keep the compare threads as ordinary chats** — rejected by the athlete:
  the threads exist only for a mode that no longer exists.

## Consequences

- Filing is prompt-enforced, like Verbosity and Coach instructions (ADR-0004,
  ADR-0007). When the coach forgets to call `record_training_note`, the note is
  not filed and nothing catches it.
- Training state changes in every turn that files a note, so the Training
  state block sits in the prompt tail after the fixed base prompt, like the
  plan guidance. The cacheable prefix is unaffected.
- Deleting a thread deletes its messages and attachments only. The athlete
  cannot delete Training state by deleting a chat; each note is deleted on its
  own.
- `record_training_note` is the one exception to "every tool result is a Tool
  card" (ADR-0004).
- The migration deletes data: the compare threads and their messages cannot
  be recovered after it runs. A failed per-user extraction is logged and
  skipped; that athlete starts with empty Training state and their threads
  stay readable.
- Every future coach surface that can yield feedback has to offer
  `record_training_note`, or feedback given there is lost with the thread.
