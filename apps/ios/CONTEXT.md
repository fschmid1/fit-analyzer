# iOS

Native SwiftUI app for one athlete's phone. Owns the sign-in against Authentik, the typed API client, the offline cache and in-app navigation. It is also the only source of Apple Health data. Everything it shows lives on the server; terms of the training domain are defined in [Server](../server/CONTEXT.md).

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

**Account feature**:
Something beside the screens that keeps a part of the account on the phone, such as the widgets or the search index. The app updates them all together and a sign-out clears them all.
_Avoid_: service, manager

**Widget snapshot**:
The small copy of today that the app leaves for the widgets in a shared Keychain group. Widgets only read it; they hold no token and never ask the server.
_Avoid_: widget cache, App Group (not available on a free Apple ID)

### Health

**Health sync**:
Sending Apple Health data to the server, once the athlete connected it. Its place in Apple Health moves on only after the server accepted the data, so an interrupted sync repeats rather than skips.
_Avoid_: import, export

**Backfill**:
The first Health sync, a year in batches.

**Night**:
The longest sleep that ended on a day. Shorter sleep in the daytime is a nap and is left out.

**Cleared value**:
A value the server got and whose samples were deleted in Apple Health since. The sync names it, and the server removes it. A value that is only absent is never cleared, because without permission Apple Health also gives nothing.
_Avoid_: missing value, null

**Twin workout**:
One workout two apps recorded. It is sent once.
_Avoid_: duplicate

### From outside

**Announcement**:
A local notification for a check-in that ntfy did not deliver. Each check-in is announced once, by one of the two.
_Avoid_: push (not available on a free Apple ID)

**App lock**:
Asks for Face ID or the passcode. Whatever comes from outside, such as a link, a file or a shortcut, waits until it is open.
_Avoid_: sign-in (the Session goes on behind it)

**Waiting ride**:
A `.fit` file another app handed over, kept until it is uploaded or refused. An upload whose outcome is unknown is never repeated by itself, because every upload becomes a ride of its own.

### Coach

**Run activity**:
The Live Activity of a Coach run or ride analysis. It shows the run; ending it does not stop the run.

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
A check under Diagnostics that shows whether iOS allows something on this build, such as the shared Keychain group after re-signing.
_Avoid_: test (tests run on the Mac), health check
