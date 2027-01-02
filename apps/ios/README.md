# FIT Analyzer for iOS

The native app of [the iOS plan](../../docs/ios-app-plan.md), for one phone and
installed under a free Apple ID.

It has the screens of the web app, and what only a phone can do: Apple Health
sync, widgets, a Live Activity for coach runs, notifications for check-ins,
opening `.fit` files, shortcuts, Spotlight, an app lock, camera and dictation.
**More > Diagnostics** shows what iOS allows on this build and when it last woke
the app.

## Structure

| Path | Holds |
|---|---|
| `FitAnalyzer/App` | Sign-in state, tabs, navigation and deep links |
| `FitAnalyzer/Screens` | The tab contents and what they open, a folder per tab |
| `FitAnalyzer/Components` | What several screens show: cached content, markdown, tool cards, map, colours |
| `FitAnalyzer/Features` | What works beside the screens, a folder each: `Health`, `Widgets`, `LiveActivity`, `Notifications`, `Lock`, `Opening`, `Intents`, `Spotlight` |
| `FitAnalyzer/Diagnostics` | Probes, background refresh and its log |
| `Packages/FitAPI` | Models, endpoints, login and token refresh, coach stream |
| `Packages/FitCore` | Logic without views: ride and plan maths, grouping, markdown, tool results |
| `Packages/FitStore` | The offline cache and what fills it |
| `Packages/FitHealth` | Turns Apple Health samples into days and workouts, and decides what to send |
| `Widgets` | The widgets and the Live Activity |
| `Shared` | Compiled into both, with the Keychain item the widgets read |

A feature that keeps something of the account implements `AccountFeature` and is
listed in `AppModel.makeFeatures`, so that a sign-out reaches it.

[CONTEXT.md](./CONTEXT.md) explains the terms.

## Build

Needs Xcode, XcodeGen (`brew install xcodegen`) and, for the simulator, an iOS
runtime (`xcodebuild -downloadPlatform iOS`).

```bash
scripts/build-ipa.sh     # build/FitAnalyzer.ipa, for Sideloadly
xcodegen generate        # FitAnalyzer.xcodeproj, to open in Xcode
```

The `.xcodeproj` is generated and git-ignored; change `project.yml` instead.

## Release

Nothing runs by itself: a push or pull request starts no iOS checks or builds.
To make a release, run the workflow `.github/workflows/ios.yml` by hand on
`main`. It runs the package tests, builds the `.ipa` and publishes it as a GitHub
release. The newest release is always at:

    https://github.com/fschmid1/fit-analyzer/releases/latest/download/FitAnalyzer.ipa

The version comes from `project.yml`; the build number is the number of commits.
Other releases in this repository must not be marked "latest", or the link breaks.

## Test

```bash
scripts/test.sh                # packages on the Mac, then the app on "iPhone 17"
scripts/test.sh "iPhone Air"   # another simulator
scripts/test.sh --packages     # packages only
```

Turn the app lock off in the simulator first; some tests fail while it is on.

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
- [ ] Drag in the `.ipa` of the [newest release](#release) or your own
      `build/FitAnalyzer.ipa`, enter the Apple ID, and turn on
      **automatic refresh**. Do **not** pick an option that removes PlugIns: the
      widget is one.
- [ ] On the phone: Settings > Privacy & Security > **Developer Mode** on, then
      Settings > General > VPN & Device Management > trust the Apple ID.
- [ ] Always use the same Apple ID and bundle ID, so an update replaces the app.
      A free account gets 3 installed apps and 10 app IDs per 7 days; this app
      uses 2 app IDs.

Or install from Xcode, over the installed app: a Release build with your own
`DEVELOPMENT_TEAM` and `CODE_SIGN_STYLE=Automatic`, then
`xcrun devicectl device install app`. It also expires after 7 days.

A free Apple ID cannot have an App Group. App and widgets share a Keychain group
instead, which needs no setup. Sideloadly drops that group and signs with
`TEAMID.*`, which `SharedStore` then uses. Changing between Sideloadly and Xcode
changes the groups, so the app may ask you to sign in again.

### 5. In the app

- [ ] Sign in with issuer, client ID and API URL.
- [ ] Under **More**, enter the **web address**: the `https` address of the web
      app, not the API URL. Connecting Strava, Wahoo or Google opens it in a
      browser sheet, where Authentik asks you to sign in once.
- [ ] **More > Integrations > Apple Health**: connect, allow every type and
      choose all recorded data. The server has to be as new as the app.
- [ ] Keep **Background App Refresh** on in the iOS settings of the app.
- [ ] To upload several `.fit` files at once, use **+** in Activities. iOS passes
      on only one when several are shared with the app.

## Checks on the phone

The simulator cannot show these. The **share button** under Diagnostics makes a
report; it holds no tokens, but does hold your username.

- [ ] **Signing**: the entitlement list names `healthkit`,
      `healthkit.background-delivery` and `keychain-access-groups`.
- [ ] **OIDC login**, **Token refresh**, **API call /api/me**: PASS.
- [ ] **Shared Keychain and widget**: PASS, and a widget on the Home Screen shows
      the same numbers as the app.
- [ ] **Apple Health**: values and nights match the Health app. The next morning,
      "Last background wake" under Diagnostics has a time.
- [ ] **Background refresh**: leave the app without force-quitting it, and look
      the next day for "Last run".
- [ ] **Live Activity**: ask the coach something long and lock the phone.
- [ ] **App lock**: Face ID, and the passcode after it failed.
- [ ] **Shortcuts and search**: ask Siri for today's workout, find a ride in
      Spotlight. After a sign-out the rides are gone there.
- [ ] **Files**: open a `.fit` file from Files, AirDrop and the bike app.
- [ ] **Coach**: take a photo, dictate a message, feel the haptics on a chart.
- [ ] **ntfy**: send this to your topic, then tap the notification:

      curl -H 'Title: Probe' -H 'Click: fitanalyzer://checkin/ntfy-1' \
        -d 'Tap me' https://NTFY_HOST/TOPIC

  *Look:* does FIT Analyzer open, and does Diagnostics show the id `ntfy-1`? Then
  check-in notifications can open the app: change it in the settings under
  **Proactive coach**. (Add `-H 'Authorization: Bearer <token>'` if the server
  needs one.)
- [ ] **Auto-refresh**: note the "Expires" date under Signing. *Look* after 5 to 7
      days: with Sideloadly it should have moved, without the USB cable.
