# Native iOS app plan

A SwiftUI app in `apps/ios` that sits beside the web UI and talks to the existing Bun server. It is installed on one phone with [Sideloadly](https://sideloadly.io) or Xcode using a free Apple ID.

Status: Phases 0 to 3 are built. What only a real phone can show is listed in [the app's README](../apps/ios/README.md).

## Decisions

| Decision | Choice | Consequence |
|---|---|---|
| UI stack | SwiftUI, native | The UI is re-implemented, including the 16 coach tool cards. In return HealthKit, widgets, Live Activities and App Intents are first-class. |
| Signing | Free Apple ID via Sideloadly | The app expires after 7 days (Sideloadly auto-refresh over Wi-Fi renews it). No APNs push, no Siri entitlement, no remote Live Activity updates. At most 3 sideloaded apps and 10 app IDs per week; the app plus each extension counts as one ID. |
| Reachability | Server is public behind Authentik | No VPN handling needed. |
| Auth | OIDC with PKCE against Authentik; the server validates the JWT | Small server change in `getUserId`, plus a route for the app that bypasses the proxy's cookie check. The web UI keeps the proxy header. |
| FIT parsing | Server-side | The app uploads raw `.fit` bytes; the server parses with `packages/shared/src/parseFit.ts`. No second parser in Swift. |
| Notifications | ntfy for instant delivery, plus the app's own background fetch with local notifications | No APNs needed. Each check-in is announced by exactly one of the two, see Notifications. |

## Constraints of a free, sideloaded build

A build signed by Xcode with the free profile carries HealthKit, background delivery and Keychain groups. An App Group is refused. Re-signing by Sideloadly has not been tried.

| Feature | Expected on free signing |
|---|---|
| HealthKit read and background delivery | The entitlements are granted; when iOS wakes the app has to be seen on the phone |
| App Group | Not available |
| Widgets | Work; they share data through a Keychain group (`apps/ios/Shared/SharedStore.swift`) |
| Live Activities | Only started and updated locally by the app |
| Shortcuts / App Intents | Work; the Siri entitlement itself is not available |
| Custom URL scheme (`fitanalyzer://`) | Works |
| Universal links (associated domains) | Not available |
| File handler, Spotlight, Face ID, haptics | Work |
| APNs push | Not available |

## Authentication

The app authenticates with OIDC against Authentik, and the server validates the token itself.

Today the server reads the user from the `x-authentik-username` header set by the Authentik proxy (`apps/server/src/lib/getUserId.ts`). That flow depends on browser cookies and stays as it is for the web UI. The app gets a second, token-based path.

**Authentik**

- New OAuth2/OpenID provider and application for the iOS app: public client, authorization code flow with PKCE, redirect URI `fitanalyzer://oauth/callback`, scopes `openid profile offline_access`.
- Access tokens are JWTs signed with the provider's key; the server reads the keys from the provider's JWKS endpoint.

**App**

- Sign in with `ASWebAuthenticationSession` using the provider's discovery document.
- Store access and refresh token in the Keychain; refresh silently before expiry and once on a 401.
- Send `Authorization: Bearer <access token>` on every request, including the SSE stream and attachment uploads.

**Server**

- New module `apps/server/src/lib/oidcAuth.ts`: fetches and caches the JWKS, verifies signature, issuer, audience and expiry, and returns the `preferred_username` claim. That claim must equal what the proxy puts in `x-authentik-username`, so both paths resolve to the same user id.
- New module `apps/server/src/lib/tokenListener.ts`: a second port that verifies the token and hands the request to the same app with the verified identity. Verification is async and `getUserId` is not, so it happens before the routes run.
- `getUserId` accepts either identity source. `/api/me` used to read the headers itself and now goes through the same code (`getIdentity`).
- New env vars in `apps/server/src/env.ts`: `OIDC_ISSUER`, `OIDC_AUDIENCE` (the app's client id) and `OIDC_PORT` (default 3002). Without the first two the second port is not opened.
- An unreachable Authentik answers 503, not 401, so the app does not sign the user out.
- The Authentik provider needs a signing key (otherwise it signs with HS256, which cannot be verified against a JWKS) and "Include claims in id_token" (otherwise the access token has no `preferred_username`).

**Routing**

Bearer requests must reach the server without the proxy redirecting them to a login page. The app therefore uses a path that bypasses the forward-auth check, a separate hostname such as `api.<domain>`, routed to the server's second port.

On that path the server must not trust `x-authentik-username`, or anyone could impersonate a user. The port decides this, not anything in the request: the token port ignores the header and requires a valid Bearer token on every route, and the main port ignores Bearer tokens. The reverse proxy also strips the header, as a second layer. What the server cannot detect is the hostname being routed to the main port; the app's calls then fail with 401, and `apps/ios/README.md` has a `curl` check for it. This is the one security-critical piece of the setup and is covered by `tokenListener.test.ts`.

## Repo layout

```
apps/ios/
  project.yml            XcodeGen spec; the .xcodeproj is generated and git-ignored
  FitAnalyzer/           app target (SwiftUI views, navigation)
  Packages/
    FitAPI/              API client, Codable models, SSE client, auth
    FitStore/            SwiftData cache, sync
    FitHealth/           HealthKit reads and upload
    FitCore/             logic without views: ride and plan maths, markdown, tool results
  Shared/                compiled into the app and the widgets
  Widgets/               WidgetKit extension + Live Activity
  scripts/build-ipa.sh   builds an unsigned .ipa for Sideloadly
  CONTEXT.md
  docs/adr/
```

Biome ignores `apps/ios`. Swift gets `swiftformat` and `swiftlint`, run by root scripts next to `bun fmt` and `bun lint`.

## Phase 0: prove the risky parts

Goal: find out on the real phone what Sideloadly signing allows before building on it.

- Scaffold `apps/ios` with XcodeGen and `scripts/build-ipa.sh` (`xcodebuild archive` with signing disabled, an ad-hoc signature that carries the entitlements, then zip `Payload/`).
- Authentik OIDC provider, the bypass route and server-side token validation (`oidcAuth.ts`), since everything else depends on them.
- Throwaway app containing: one HealthKit read (sleep, HRV), one widget reading from an App Group, the OIDC login, one authenticated call to `/api/me`.
- Sideload it and record what works. Update the constraints table above with the results.
- Set up Sideloadly auto-refresh so the 7-day expiry is handled.

Exit criteria: authenticated request succeeds from the phone; HealthKit and widget status are known.

## Phase 1: foundation

- **API client.** `async/await` on `URLSession`, typed endpoints for the routes in `apps/server/src/index.ts` (`/api/activities`, `/api/coach`, `/api/trainer`, `/api/plan`, `/api/health`, `/api/sessions`, `/api/training-state`, `/api/me`, `/api/heatmap`, and the integration routes).
- **Models.** Codable structs mirroring `packages/shared/src/types.ts`. The server tests export JSON fixtures; Swift tests decode them, so contract drift fails a test.
- **SSE client.** Consumes the trainer chat stream with `URLSession.bytes`, handles reconnects, partial streams and resuming a running coach run.
- **Local cache.** SwiftData store for activities, plan, check-ins and threads, so the app opens instantly and works offline for reading.
- **Server change.** `POST /api/activities/fit` accepting raw FIT bytes, parsing with the shared parser and going through the existing importer (`apps/server/src/lib/activityImporter.ts`).
- **App shell.** Tab bar (Activities, Plan, Coach, Inbox, More), deep-link router for `fitanalyzer://`.

What building it showed, for the later phases:

- A FIT upload always becomes its own row, so the app must not repeat one whose outcome it does not know.
- Posting to analyze after the run ended starts a new one, so a client that lost its connection could start an analysis nobody asked for. Phase 2 therefore added `GET /api/trainer/analyze/:activityId`, which only attaches, and `DELETE`, which stops the run.
- CI checks the server side of the contract fixtures on Linux, and runs the Swift package tests on a Mac when `apps/ios` changes. The app tests run only locally, with `apps/ios/scripts/test.sh`.

## Phase 2: feature parity with the web app

| Area | Web source | Native approach |
|---|---|---|
| Activity history | `ActivityHistory.tsx`, `history/*` | List with search, cross-training sessions inline, pull to refresh |
| Activity detail | `ActivityPage.tsx`, `ActivityChart.tsx`, `IntervalList.tsx`, `AutoDetectIntervals.tsx` | Swift Charts with scrubbing and interval selection; summary cards; laps and intervals |
| Route map | `RouteMap.tsx`, `HeatmapMap.tsx` | MapKit polyline, linked to the chart scrubber; heatmap as overlay |
| Activity analysis | `ActivityAnalysis.tsx` | Stored report, attach to a running coach run, stop and redo |
| Coach chat | `components/trainer/*` | Threads, streaming markdown, thinking blocks, model picker, photo attachments (upload-first via `/api/trainer/attachments`) |
| Tool cards | `trainer/toolDisplays/*` | One SwiftUI view per tool, collapsed header by default; a generic fallback card for unknown tools |
| Inbox | `InboxPage.tsx`, `CheckinCard.tsx` | Check-ins grouped by day, kind filters, dismiss, "Discuss with coach" |
| Training plan | `TrainingPlanPage.tsx`, `PlanWeekCalendar.tsx` | Week view with planned workouts and the rides recorded on each day |
| Stats, zones, events | `StatsPage.tsx`, `ZonesCard.tsx`, `EventsPage.tsx` | Swift Charts; event route map |
| Settings | `pages/settings/*` | Native forms for profile, zones, coach model, verbosity, instructions, proactive coach, push policy |
| Integrations | `StravaConnect.tsx`, `GoogleCalendarConnect.tsx`, `IntervalsIcuConnect.tsx`, `WahooConnect.tsx`, `IgpsportConnect.tsx` | Status shown natively; OAuth connect opens the existing web flow in an in-app browser sheet, on the web hostname behind Authentik, because a browser cannot send the app's Bearer token |

Order: history and detail first, then coach chat, then inbox and plan, then the rest.

What differs from the table and from the web app:

- Shared views stayed in the app target (`FitAnalyzer/Components`) instead of a `FitUI` package. The package that was needed is `FitCore`: logic without views, which `swift test` runs on the Mac. Where it ports TypeScript, web tests export the expected results (`apps/web/src/lib/ios*.test.ts`).
- The chart has one lane per metric over a shared time axis instead of several scales in one plot. It opens on the whole ride, not on the first 30 minutes, and "Show all" replaces the zoom history.
- Neither app matches a planned workout with a ride. The plan shows the rides recorded on the same day and says no more than that.
- The plan page of the web app has no calendar, Wahoo or iGPSPORT actions besides "Refresh now", and the training state shows no fitness, fatigue or form. The app follows it.
- The web app cannot add or edit events, so neither can the app. The goal event is part of the athlete profile.
- Connecting Strava, Wahoo or Google needs the web app's address in the app's configuration, next to the API URL.
- The heatmap route now also says where each ride begins (`rideStarts`), so that roads ridden often get darker. Against an older server the app draws one track.
- Settings are saved with a button; the web app saves some switches at once.
- Taking a photo for the coach stays in Phase 3; picking one from the library or from Files works.

## Phase 3: native features

1. **HealthKit sync.** Read sleep, HRV, resting heart rate, weight and workouts; upload to the server. The app is the only health source: Health Auto Export and OpenWearables are gone ([ADR 0013](adr/0013-apple-health-comes-from-the-ios-app.md)). Background delivery keeps it current without opening the app.
2. **Widgets.** Today's planned workout, training load and readiness, unread check-ins. Home Screen and Lock Screen sizes.
3. **"Open in FIT Analyzer".** Document type for `.fit`, so files from Files, AirDrop or the iGPSPORT app upload directly.
4. **Notifications.** ntfy plus background fetch, see the Notifications section below.
5. **App Intents.** "Ask coach", "Today's workout", "Log a training note" for Shortcuts, Spotlight and the Action Button.
6. **Live Activity.** Progress of a running coach run or activity analysis in the Dynamic Island and on the Lock Screen, updated locally while the app is active.
7. **Smaller touches.** Spotlight indexing of activities, haptics on chart scrubbing and interval snapping, Face ID lock, camera capture for chat attachments, dictation in the chat composer.

What building it showed:

- iOS hands an app only one file when several are shared with it. Taking all of them needs a share extension, which was left out; the picker in Activities takes several.
- The server answers `GET /api/today` for the widgets, so they need only one request.
- A Live Activity is updated only while iOS lets the app run. When the app is suspended, it stays as it was until the app wakes.
- Body composition and blood pressure came only from OpenWearables and are gone.
- Server and app of this phase belong together: the version before it does not know the changed settings.

## Notifications

APNs push is not available on a free Apple ID, so two free channels are combined.

**Channel 1: ntfy (instant)**

- The server keeps pushing check-ins through ntfy as today (`apps/server/src/lib/ntfy.ts`, `proactivePush.ts`), under the existing push policy (quiet hours, daily cap).
- Change: the click URL becomes `fitanalyzer://checkin/<id>`, so tapping the ntfy notification opens the check-in in the app. Whether the ntfy iOS app opens custom URL schemes on tap is not known yet, so this is a setting and the web URL is the default.
- These notifications appear under ntfy's name and icon.

**Channel 2: background fetch with local notifications (best effort)**

- The app registers a `BGAppRefreshTask`. When iOS wakes it, it fetches new check-ins, updates the cache, the app badge and the widgets, and posts local notifications under the app's own name.
- iOS decides when the task runs. Expect delays from minutes to hours, and no runs after the app was force-quit until it is opened again.
- HealthKit background delivery (Phase 3, item 1) gives the same code path a second wake-up source.

**One notification per check-in**

The app cannot see what ntfy showed, so the server's `push_status` on the check-in decides (`apps/server/src/lib/coachCheckinRepo.ts`):

| `push_status` | Meaning | App posts a local notification |
|---|---|---|
| `sent` | ntfy delivered it | No |
| `skipped` | Push policy suppressed it (quiet hours, cap) | No; it only shows in the badge and Inbox |
| `pending`, `sending` | ntfy delivery in progress | No; re-checked on the next fetch |
| `error`, `none` | ntfy failed or is not configured | Yes, if the check-in is unread |

The app remembers which check-in ids it has already announced, so a check-in is never announced twice across fetches. The check-in list endpoint must expose `pushStatus` to the client.

**Settings**

The existing ntfy topic and push policy settings stay. The app adds the iOS notification permission prompt and a toggle for its own notifications.

## Phase 4: polish and upkeep

- Unit tests for the API client, SSE parser and model decoding; snapshot tests for tool cards.
- `apps/ios/CONTEXT.md` and ADRs: auth approach, server-side FIT parsing, free-signing constraints.
- Add the iOS context to `CONTEXT-MAP.md` and the package roles in `AGENTS.md`.
- Document the build-and-sideload steps in `apps/ios/README.md`.

## Risks

| Risk | Mitigation |
|---|---|
| Sideloadly re-signing drops the HealthKit or Keychain entitlements | Install from Xcode directly with the same free Apple ID, which has the same 7-day limit. |
| The bypass route trusts a spoofed `x-authentik-username` header | Strip the header at the reverse proxy on that route; the server requires a Bearer token there; covered by a test. |
| Model drift between TypeScript and Swift | Fixture-based decode tests in CI. |
| Tool cards are a lot of UI | Generic fallback card first, then port cards by how often the coach uses them. |
| 7-day expiry lapses while away from the Mac | Web app remains fully usable; the app keeps no data that is not on the server. |

## Open points

- Whether the ntfy iOS app opens `fitanalyzer://` links.
- Minimum iOS version; iOS 17 is assumed for SwiftData and interactive widgets.
