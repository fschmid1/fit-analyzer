import FitAPI
import FitCore
import FitStore
import SwiftUI

/// What sets Strava and Wahoo apart; their screens are otherwise the same.
struct RideSyncProvider<Status: Codable & Sendable>: Sendable {
    let title: String
    let web: WebAddress.Provider
    let key: CacheKey<Status>
    let status: Endpoint<Status>
    let isConnected: @Sendable (Status) -> Bool
    /// Nil when the server does not know.
    let isWebhookOn: @Sendable (Status) -> Bool?
    let sync: @Sendable (SyncRange) -> Endpoint<SyncResult>
    let disconnect: Endpoint<NoContent>
    let registerWebhook: Endpoint<NoContent>
    let unregisterWebhook: Endpoint<NoContent>
    let syncNote: String
}

extension RideSyncProvider where Status == StravaStatus {
    static var strava: Self {
        Self(
            title: "Strava", web: .strava, key: .strava, status: API.Strava.status(), isConnected: \.connected,
            isWebhookOn: { _ in nil }, sync: API.Strava.sync, disconnect: API.Strava.disconnect(),
            registerWebhook: API.Strava.registerWebhook(), unregisterWebhook: API.Strava.unregisterWebhook(),
            syncNote: "Syncs rides, virtual rides and e-bike rides. Rides synced before are updated.")
    }
}

extension RideSyncProvider where Status == WahooStatus {
    static var wahoo: Self {
        Self(
            title: "Wahoo", web: .wahoo, key: .wahoo, status: API.Wahoo.status(), isConnected: \.connected,
            isWebhookOn: { $0.webhookEnabled ?? false }, sync: API.Wahoo.sync, disconnect: API.Wahoo.disconnect(),
            registerWebhook: API.Wahoo.registerWebhook(), unregisterWebhook: API.Wahoo.unregisterWebhook(),
            syncNote: "Syncs biking workouts: road, indoor, trainer, virtual and e-bike. Rides synced before are updated.")
    }
}

struct RideSyncScreen<Status: Codable & Sendable>: View {
    let connection: AppModel.Connection
    let provider: RideSyncProvider<Status>
    @State private var model = ScreenModel<Status>()
    @State private var runner = ActionRunner()
    @State private var range = SyncRange.all
    /// What the athlete set here, for a provider that does not tell.
    @State private var webhook: Bool?

    private var source: ScreenSource<Status> { .document(connection.library, provider.key, provider.status) }

    var body: some View {
        CachedScreen(source: source, shared: model) { status in
            List {
                if provider.isConnected(status) {
                    syncSection
                    webhookSection(webhook ?? provider.isWebhookOn(status))
                    if let strava = status as? StravaStatus {
                        StravaDescriptionSections(library: connection.library, status: strava, runner: runner) {
                            await model.refresh(source)
                        }
                    }
                    DisconnectSection(
                        title: provider.title, consequence: "Rides you already imported stay.", runner: runner
                    ) {
                        _ = try await connection.client.send(provider.disconnect)
                        webhook = nil
                        await model.refresh(source)
                        return ActionOutcome("\(provider.title) disconnected.")
                    }
                } else {
                    WebConnectSection(provider: provider.web, title: "Connect \(provider.title)") {
                        await model.refresh(source)
                    }
                }
            }
        }
        .outcomes(of: runner)
    }

    private var syncSection: some View {
        Section {
            Picker("Rides from", selection: $range) {
                Text("Last day").tag(SyncRange.days(1))
                Text("Last 7 days").tag(SyncRange.days(7))
                Text("Last 30 days").tag(SyncRange.days(30))
                Text("Last 90 days").tag(SyncRange.days(90))
                Text("All time").tag(SyncRange.all)
            }
            .disabled(runner.isBusy)
            ActionButton(
                title: runner.isRunning("sync") ? "Syncing…" : "Sync rides", icon: "arrow.triangle.2.circlepath",
                runner: runner, name: "sync"
            ) {
                runner.run("sync", mayLeave: true) {
                    let result = try await connection.client.send(provider.sync(range))
                    _ = try? await connection.library.refreshActivities()
                    return result.outcome
                }
            }
        } header: {
            Text("Sync")
        } footer: {
            Text(provider.syncNote)
        }
    }

    private func webhookSection(_ isOn: Bool?) -> some View {
        Section {
            if isOn != true {
                ActionButton(title: "Turn on", icon: "bolt", runner: runner, name: "webhook") { setWebhook(true) }
            }
            if isOn != false {
                ActionButton(title: "Turn off", icon: "bolt.slash", runner: runner, name: "webhook") {
                    setWebhook(false)
                }
            }
        } header: {
            Text("Import new rides automatically")
        } footer: {
            switch isOn {
            case true?: Text("On. New rides are imported the moment they are saved.")
            case false?: Text("Off. Turn it on to import rides the moment they are saved.")
            case nil: Text("Imports rides the moment they are saved. The server does not say whether this is on.")
            }
        }
    }

    private func setWebhook(_ isOn: Bool) {
        runner.run("webhook") {
            _ = try await connection.client.send(isOn ? provider.registerWebhook : provider.unregisterWebhook)
            webhook = isOn
            await model.refresh(source)
            return ActionOutcome(isOn ? "New rides will sync automatically." : "Automatic import turned off.")
        }
    }
}

/// Lets the server write into the Strava descriptions of new rides.
private struct StravaDescriptionSections: View {
    let library: FitLibrary
    let status: StravaStatus
    let runner: ActionRunner
    let onReconnect: () async -> Void
    @State private var settings = ScreenModel<UserSettingsResponse>()

    var body: some View {
        Section {
            LoadedPart(model: settings) {
                await settings.refresh(.settings(library))
            } content: { saved in
                Picker(
                    "New rides get",
                    selection: Binding {
                        saved.stravaAutoDescription
                    } set: {
                        set($0)
                    }
                ) {
                    Text("Nothing").tag(StravaDescriptionMode.off)
                    Text("Workout label").tag(StravaDescriptionMode.compact)
                    Text("Label and metrics").tag(StravaDescriptionMode.detailed)
                }
                .disabled(runner.isBusy)
            }
        } header: {
            Text("Strava descriptions")
        } footer: {
            Text("Writes a short workout block into the Strava description. Your own text is never removed.")
        }
        .task { if settings.value == nil { await settings.open(.settings(library)) } }
        if status.canWrite == false {
            WebConnectSection(
                provider: .strava, title: "Reconnect Strava",
                note: "Strava has not granted write access, which the descriptions need.", reauthorize: true,
                onClose: onReconnect)
        }
    }

    private func set(_ mode: StravaDescriptionMode) {
        var patch = UserSettingsPatch()
        patch.stravaAutoDescription = mode
        runner.run("description") {
            try await settings.write { try await library.fetch(API.Me.updateSettings(patch), as: .settings) }
            return ActionOutcome(
                mode == .off
                    ? "Automatic Strava descriptions turned off."
                    : "New rides get a \(mode.rawValue) description automatically.")
        }
    }
}

struct GoogleCalendarScreen: View {
    let connection: AppModel.Connection
    @State private var model = ScreenModel<GoogleCalendarStatus>()
    @State private var runner = ActionRunner()

    private var source: ScreenSource<GoogleCalendarStatus> {
        .document(connection.library, .google, API.Google.status())
    }

    var body: some View {
        CachedScreen(source: source, shared: model) { status in
            List {
                if status.connected {
                    Section {
                        if let link = status.calendarUrl.flatMap(URL.init), link.scheme == "https" {
                            Link(destination: link) { Label("Open Training calendar", systemImage: "calendar") }
                        }
                        TimezoneLink(library: connection.library)
                    } footer: {
                        Text(
                            "Planned workouts land on your Training calendar. If intervals.icu is also connected it is "
                                + "the plan of record, and this calendar is refreshed from it.")
                    }
                    DisconnectSection(
                        title: "Google Calendar", consequence: "Your Training calendar and its events stay in place.",
                        runner: runner
                    ) {
                        _ = try await connection.client.send(API.Google.disconnect())
                        await model.refresh(source)
                        return ActionOutcome(
                            "Disconnected. Your Training calendar and its events were left in place.")
                    }
                } else {
                    WebConnectSection(
                        provider: .google, title: "Connect Google Calendar",
                        note: "Lets the coach put your planned workouts on a \"Training\" calendar of its own. Google "
                            + "warns that the app is not verified: choose Advanced, then \"Go to fit-analyzer\"."
                    ) { await model.refresh(source) }
                }
            }
        }
        .outcomes(of: runner)
    }
}

/// The training timezone, which every plan target shares, and the way to it.
struct TimezoneLink: View {
    let library: FitLibrary
    @State private var model = ScreenModel<TrainingTimezoneResponse>()

    var body: some View {
        NavigationLink(value: Route.more(.setting(.timezone))) {
            LabeledContent("Training timezone") {
                if let value = model.value {
                    Text(value.timezone?.replacingOccurrences(of: "_", with: " ") ?? "Not set")
                }
            }
        }
        .task { await model.open(.timezone(library)) }
    }
}
