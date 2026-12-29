# iOS

Native SwiftUI app for one athlete's phone. Owns the sign-in against Authentik, the typed API client, the offline cache and in-app navigation. Everything it shows lives on the server; terms of the training domain are defined in [Server](../server/CONTEXT.md).

## Language

### Access

**Session**:
The signed-in state of the app and the only holder of its access and refresh token. It refreshes ahead of expiry, one refresh at a time, because the provider replaces the refresh token on every use. It ends when the athlete signs out or the provider refuses the refresh token, never because something was unreachable.
_Avoid_: login (that is the act of signing in), connection

**Expired sign-in**:
A Session the provider ended. The app keeps showing Cached documents and asks to sign in again; only a deliberate sign-out, or another account signing in, clears the cache.
_Avoid_: signed out (that is deliberate and removes the data)

**Token API**:
The server's second port, where every request carries a Bearer token. The app never talks to the port behind the Authentik proxy.
_Avoid_: mobile API, app backend

**Web address**:
The hostname of the web app behind the Authentik proxy. The app opens it in a browser sheet to connect Strava, Wahoo or Google, because a browser cannot send the Bearer token. Everything else goes to the Token API.
_Avoid_: server URL, API URL (that is the Token API)

### Data

**Contract fixture**:
JSON the server tests export from the shared types and the real routes, which the Swift tests decode. It makes a change on either side fail a test instead of the app.
_Avoid_: mock, sample data

**Open enum**:
A string type with known values that keeps an unknown one instead of failing. The server is deployed on its own schedule, so the installed app can meet values newer than itself.

**Cached document**:
One server answer kept on the phone under a key: the activity list, a ride, the plan, the check-ins, the threads or a thread's history. A copy, never the original: what cannot be read is dropped and fetched again.
_Avoid_: entity, local record, offline edit (the app does not write offline)

**Library**:
What the screens read from: a Cached document at once, then the server's answer, which replaces it. A failed refresh changes nothing.
_Avoid_: repository, sync engine

### Coach

**Coach run stream**:
The app's view of a Coach run on the server. It replays the run from its first event, so a dropped connection is attached again without losing or repeating anything. Closing it only stops watching. An open chat outlives its screen, so a reply goes on while the athlete looks at another tab.
_Avoid_: chat request, generation (the run belongs to the server)

**Chat draft**:
Text another screen puts into the composer of a new chat, such as a check-in to discuss. Only the athlete sends it.
_Avoid_: prompt, message

### Navigation

**Deep link**:
A `fitanalyzer://` URL that names a place in the app. The server's in-app routes (`/activity/<id>`, `/plan?date=`) share its grammar. Untrusted input: a link that does not match exactly is ignored, and none of them changes data by itself, except that opening a check-in marks it read.
_Avoid_: universal link (not available on a free Apple ID)

**Login callback**:
`fitanalyzer://oauth/callback`. It belongs to the login sheet and is never a Deep link.

### Rides and plan

**Training log**:
The Activities list: rides and cross-training sessions together, newest first, in months.
_Avoid_: feed, history cache

**Lane**:
One metric of a ride drawn over the shared time axis. A lane has its own scale; two metrics never share a plot.
_Avoid_: series, axis

**Chart window**:
The part of a ride the lanes show. Zooming changes it; the selection and the scrubber work inside it.
_Avoid_: zoom level, range (that is what the athlete selects)

**Recorded ride**:
A ride shown on its day in the plan. It says that a ride happened, not that it was the planned workout.
_Avoid_: matched activity, completed workout

### Upkeep

**Probe**:
A check under Diagnostics that shows whether iOS allows something on this build, such as HealthKit after re-signing. It answers a question about the phone and is removed once that is answered.
_Avoid_: test (tests run on the Mac), health check
