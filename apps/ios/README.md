# FIT Analyzer for iOS

The native app of [the iOS plan](../../docs/ios-app-plan.md), for one phone and
installed with Sideloadly under a free Apple ID.

It has the screens of the web app (Phase 2). HealthKit sync, widgets, the share
extension and notifications are Phase 3. The probes from Phase 0 are still in the
app, under **More > Diagnostics** and on the sign-in screen, until the results
from the phone are in.

## Structure

| Path | Holds |
|---|---|
| `FitAnalyzer/App` | Sign-in state, tabs, navigation and deep links |
| `FitAnalyzer/Screens` | The tab contents and what they open, a folder per tab |
| `FitAnalyzer/Components` | What several screens show: cached content, markdown, tool cards, map, colours |
| `FitAnalyzer/Diagnostics` | The Phase 0 probes |
| `Packages/FitAPI` | Models, endpoints, login and token refresh, coach stream |
| `Packages/FitCore` | Logic without views: ride and plan maths, grouping, markdown, tool results |
| `Packages/FitStore` | The offline cache and what fills it |
| `Widgets`, `Shared` | The probe widget and the App Group file it reads |

[CONTEXT.md](./CONTEXT.md) explains the terms.

## Build

Needs Xcode, XcodeGen (`brew install xcodegen`) and, for the simulator, an iOS
runtime (`xcodebuild -downloadPlatform iOS`).

```bash
scripts/build-ipa.sh     # build/FitAnalyzer.ipa, for Sideloadly
xcodegen generate        # FitAnalyzer.xcodeproj, to open in Xcode
```

The `.xcodeproj` is generated and git-ignored; change `project.yml` instead.

## Test

```bash
scripts/test.sh                # packages on the Mac, then the app on "iPhone 17"
scripts/test.sh "iPhone Air"   # another simulator
scripts/test.sh --packages     # packages only
```

The Swift models are checked against JSON that the server tests export to
`Packages/FitAPI/Tests/FitAPITests/Fixtures`. When a shared type or a route
changes, `bun run test` fails until the fixtures are written again:

```bash
UPDATE_IOS_FIXTURES=1 bun test --isolate apps/server/src/iosContract.test.ts
```

`Packages/FitCore` ports some of the web app's maths. Its tests compare with
results that web tests export, which works the same way:

```bash
UPDATE_IOS_FIXTURES=1 bun test --isolate apps/web/src/lib/ios
```

Then run the package tests, and fix the Swift side if they fail.

## Links

| Link | Opens |
|---|---|
| `fitanalyzer://activities` | Activities |
| `fitanalyzer://activity/<id>` | One ride |
| `fitanalyzer://plan`, `plan?date=2026-12-29` | The plan, or the plan around a day |
| `fitanalyzer://coach`, `coach/<threadId>` | The chats, or one chat |
| `fitanalyzer://inbox`, `checkin/<id>` | The inbox, or one check-in |
| `fitanalyzer://more` | More |

`fitanalyzer://oauth/callback` belongs to the login and is not a place in the app.

## Setup checklist

Replace `auth.example.com`, `api.example.com` and the slug `fit-analyzer-ios`
with your own.

### 1. Authentik

- [ ] Create an application with an **OAuth2/OpenID provider**, slug `fit-analyzer-ios`.
- [ ] Client type: **Public**. The app always uses PKCE (S256).
- [ ] Redirect URI, exact match: `fitanalyzer://oauth/callback`
- [ ] **Signing key: select a certificate.** Without one Authentik signs with
      HS256 and the server rejects every token.
- [ ] Scope mappings: `openid`, `profile` and `offline_access`. Without the last
      one there is no refresh token.
- [ ] Keep **Include claims in id_token** on. Authentik uses the same setting to
      put `preferred_username` into the access token.
- [ ] Keep the issuer mode on **each provider has a different issuer**.
- [ ] Allow only your own user to open the application.
- [ ] Note the client ID, and the issuer: `https://auth.example.com/application/o/fit-analyzer-ios/`

### 2. Server

- [ ] Set these variables and redeploy this branch:

      OIDC_ISSUER=https://auth.example.com/application/o/fit-analyzer-ios/
      OIDC_AUDIENCE=<client id>
      # OIDC_PORT=3002   (default)

- [ ] The log shows `Token API listening on http://0.0.0.0:3002`.

The server refuses to start when only one of the first two is set.

### 3. Reverse proxy

The server has two ports. **3001** trusts `x-authentik-*` headers and belongs
behind Authentik, as today. **3002** ignores those headers and requires a valid
Bearer token for every request.

- [ ] Add the hostname `api.example.com` with TLS and **no** Authentik forward auth.
- [ ] Send it to container port **3002, never 3001**. The reverse proxy must be
      able to reach that port; it does not need to be published to the internet.
- [ ] Remove the `x-authentik-*` request headers on that route. The server is
      safe without this; it is a second layer.
- [ ] Turn response buffering off, or coach replies arrive in one piece.

nginx:

```nginx
location / {
    proxy_pass http://fit-analyzer:3002;
    proxy_set_header Host $host;
    proxy_set_header X-Authentik-Username "";
    proxy_set_header X-Authentik-Email "";
    proxy_set_header X-Authentik-Name "";
    proxy_buffering off;
    proxy_read_timeout 300s;
}
```

Traefik labels, for a router without the Authentik middleware:

```yaml
- traefik.http.routers.fit-api.rule=Host(`api.example.com`)
- traefik.http.routers.fit-api.service=fit-api
- traefik.http.routers.fit-api.middlewares=fit-api-strip
- traefik.http.services.fit-api.loadbalancer.server.port=3002
- traefik.http.middlewares.fit-api-strip.headers.customrequestheaders.X-Authentik-Username=
- traefik.http.middlewares.fit-api-strip.headers.customrequestheaders.X-Authentik-Email=
- traefik.http.middlewares.fit-api-strip.headers.customrequestheaders.X-Authentik-Name=
```

- [ ] **Security check.** Use your real username, from outside your network:

      curl -i -H 'x-authentik-username: YOUR_USERNAME' https://api.example.com/api/me

  It must answer `401` with `{"error":"Missing Bearer token"}`. If it answers
  `200`, take the hostname offline: the route points at port 3001 and anyone can
  act as any user. Any other `401` text means the request did not reach port 3002.

### 4. Sideload

- [ ] Install [Sideloadly](https://sideloadly.io) on the Mac and connect the
      iPhone by USB. In Finder: select the phone > General > **Show this iPhone
      when on Wi-Fi**.
- [ ] Drag in `build/FitAnalyzer.ipa`, enter the Apple ID, and turn on
      **automatic refresh**. Do **not** pick an option that removes PlugIns: the
      widget is one.
- [ ] On the phone: Settings > Privacy & Security > **Developer Mode** on, then
      Settings > General > VPN & Device Management > trust the Apple ID.
- [ ] Always use the same Apple ID and bundle ID, so an update replaces the app.
      A free account gets 3 installed apps and 10 app IDs per 7 days; this app
      uses 2 app IDs.

### 5. In the app

- [ ] Sign in with issuer, client ID and API URL.
- [ ] Under **More**, enter the **web address**: the `https` address of the web
      app, not the API URL. Connecting Strava, Wahoo or Google opens it in a
      browser sheet, where Authentik asks you to sign in once.

## Probe checklist

Enter issuer, client ID and API URL on the sign-in screen. The probes are under
**Diagnostics**, there and in the More tab. When done, tap the **share button**
there and send back the report. It holds no tokens, but does hold your
username and latest HRV and sleep times. Add the points marked "look".

- [ ] **Signing**: the entitlement list should name `healthkit`,
      `healthkit.background-delivery` and `application-groups`.
- [ ] **OIDC login**: `alg` should be RS256; `preferred_username` must equal your
      username in the web app; the refresh token should be `yes`.
- [ ] **Token refresh**: PASS.
- [ ] **API call /api/me**: PASS with your username.
- [ ] **HealthKit read**: switch on both types when asked, tap Continue, and on
      iOS 27 also choose how much history to share. "No samples" can mean denied
      access or no data. If it says "No source with bundle identifier" right
      after a reinstall, run it again.
- [ ] **HealthKit background delivery**: tap Enable, leave the app without
      force-quitting it, and look the next day whether "Last background wake"
      still says never.
- [ ] **App Group and widget**: tap the button, add the "FIT Probe" widget. *Look:*
      does it show PASS and the same number? Can it be added at all?
- [ ] **Background refresh**: tap Schedule, leave the app without force-quitting
      it, and look the next day for "Last background run".
- [ ] **Local notification**: *look* whether the banner appears after 5 seconds.
- [ ] **Deep link**: open `fitanalyzer://checkin/test-1` in Safari. The Inbox tab opens and
      says that the check-in was not found, which is right for a made-up id.
      Diagnostics then shows PASS with id `test-1`.
- [ ] **ntfy**: send this to your topic, then tap the notification:

      curl -H 'Title: Probe' -H 'Click: fitanalyzer://checkin/ntfy-1' \
        -d 'Tap me' https://NTFY_HOST/TOPIC

  *Look:* does FIT Analyzer open, and does Diagnostics show the id `ntfy-1`? (Add
  `-H 'Authorization: Bearer <token>'` if the server needs one.)
- [ ] **Auto-refresh**: note the "Expires" date under Signing. *Look* after 5 to 7
      days: it should have moved, without the USB cable.

In the simulator every probe passes except background refresh, which simulators
do not support. A failure on the phone therefore points at signing or setup.

If Signing lacks HealthKit or the App Group, or the install itself fails, report
that first: the next test is installing from Xcode with the same Apple ID.
