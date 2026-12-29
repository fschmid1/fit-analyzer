# Coach runs belong to the server

A coach run — a trainer chat reply or an activity analysis — used to belong to the browser tab that asked for it. The provider request was aborted when that tab's connection dropped, and the reply was stored only by the client that watched it finish. Closing the tab lost the reply, and a ride was analysed only when the athlete opened it and stayed on the page. We decided that every coach run is owned by the server: it starts, continues and settles whether or not a client is attached, the server stores the turns it produces, and clients only attach to watch. Importing a ride dated within the last seven days, today included, queues its analysis; an older ride is analysed only when the athlete opens it, and that explicit request runs immediately. The queue runs at most one analysis in flight per athlete within a global cap, and a run interrupted by a restart is put back in line.

## Considered Options

- **Keep the run tied to the request and store partial results on disconnect** — rejected: the athlete's question was stored only by the client, so a reply that finished after the page closed had nothing to attach to.
- **Store the reply only from the client that watched it finish** — rejected: this is the status quo, and it is exactly what loses replies.
- **A separate job table for queued analyses** — rejected: an activity waiting for its analysis carries that state on its own row, so the table already is the queue; a second one would have to be kept in step with it.
- **Analyse every queued ride at once** — rejected: a history import would send dozens of analyses to the provider at the same moment.

## Consequences

- The stream registry no longer aborts a run when a client detaches, so the reason ADR-0003 gave for driving the tool loop directly ("built around a client-attached stream and request abort signals") no longer holds. ADR-0003's decision is unchanged.
- A run that nobody is watching cannot be noticed stalling, so every run has a deadline: 15 minutes, for the hidden Training state call and the Plan refresh as well. A timed-out run ends with an error the client sees.
- Only a reply the provider marks as complete counts as finished. An error inside the stream or a dropped connection fails the run. A chat keeps the partial reply; an activity analysis keeps its previous report, also when the new one was cut off at the length limit.
- A run's chunks are kept for replay, so text and reasoning chunks carry only their delta, never the text so far.
- Only rides imported from the last seven days cost an analysis automatically; a history backfill costs nothing until the athlete opens one of its rides.
- A run in flight lives in memory. A restart loses that chat reply — the question is kept and can be retried — while an interrupted activity analysis is redone.
- The server is the only writer of a thread's history. A client never sends a history to store: it appends finished messages, deletes one message, or cuts the thread back to a message, each by id. Retrying a question keeps the question and its attachments, cuts what followed it, and runs the coach again.
- Cancelling a run does not end it at once, since a tool may still be executing. A run whose thread was cut, or whose question is being answered anew, is therefore marked as discarded and its late reply is not stored.
- A client that loses its connection attaches to the run again and skips the chunks it has already shown, so the registry has to replay a run's chunks unchanged from the first one.
- Detaching from a run no longer stops it. Stopping a coach reply is an explicit request to the server, and the stopped reply is kept as far as it got. A stopped activity analysis puts the ride back to its previous report. A ride without one is marked as stopped rather than idle, since clients start an analysis for an idle ride when it is opened.
- Every run that is over ends its stream with `[DONE]`, a stopped one without a `RUN_FINISHED` or `RUN_ERROR` before it. A stream that ends without `[DONE]` says nothing about the run, however cleanly it ended, since proxies close quiet connections.
