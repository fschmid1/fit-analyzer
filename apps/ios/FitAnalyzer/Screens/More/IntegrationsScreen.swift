import FitAPI
import FitCore
import FitStore
import SwiftUI

enum Integration: String, Hashable, CaseIterable, Identifiable {
    case strava, wahoo, intervalsIcu, igpsport, google, openWearables, healthAutoExport

    var id: Self { self }

    var title: String {
        switch self {
        case .strava: "Strava"
        case .wahoo: "Wahoo"
        case .intervalsIcu: "intervals.icu"
        case .igpsport: "iGPSPORT"
        case .google: "Google Calendar"
        case .openWearables: "OpenWearables"
        case .healthAutoExport: "Health Auto Export"
        }
    }

    var blurb: String {
        switch self {
        case .strava: "Rides, club events and ride descriptions"
        case .wahoo: "Indoor and outdoor workouts from the Wahoo cloud"
        case .intervalsIcu: "Coach-planned workouts and completed ride import"
        case .igpsport: "Planned rides on your bike computer"
        case .google: "The training plan in a calendar of its own"
        case .openWearables: "Resting heart rate, sleep and HRV for the coach"
        case .healthAutoExport: "Apple Health data pushed from your phone"
        }
    }

    var icon: String {
        switch self {
        case .strava, .wahoo: "bicycle"
        case .intervalsIcu: "chart.xyaxis.line"
        case .igpsport: "location"
        case .google: "calendar"
        case .openWearables: "applewatch"
        case .healthAutoExport: "heart.text.square"
        }
    }
}

/// How an integration is doing, in one word.
enum IntegrationState {
    case connected, attention, off

    init(_ isConnected: Bool) { self = isConnected ? .connected : .off }

    var title: String {
        switch self {
        case .connected: "Connected"
        case .attention: "Action needed"
        case .off: "Off"
        }
    }
}

extension ScreenSource {
    /// One document of the library.
    static func document(
        _ library: FitLibrary, _ key: CacheKey<Value>, _ endpoint: Endpoint<Value>
    ) -> Self where Value: Codable {
        Self(cached: { await library.cached(key) }, refresh: { try await library.fetch(endpoint, as: key) })
    }
}

struct IntegrationsScreen: View {
    let library: FitLibrary

    var body: some View {
        List {
            IntegrationRow(.strava, .document(library, .strava, API.Strava.status())) { .init($0.connected) }
            IntegrationRow(.wahoo, .document(library, .wahoo, API.Wahoo.status())) { .init($0.connected) }
            IntegrationRow(.intervalsIcu, .document(library, .intervalsIcu, API.IntervalsIcu.status())) {
                $0.connected && $0.keyValid == false ? .attention : .init($0.connected)
            }
            IntegrationRow(.igpsport, .document(library, .igpsport, API.Igpsport.status())) {
                $0.connected && ($0.lastError != nil || $0.credentialsValid == false) ? .attention : .init($0.connected)
            }
            IntegrationRow(.google, .document(library, .google, API.Google.status())) { .init($0.connected) }
            IntegrationRow(.openWearables, .settings(library)) { .init($0.openwearables.owUserId != nil) }
            IntegrationRow(.healthAutoExport, .document(library, .healthAutoExport, API.HealthAutoExport.status())) {
                .init($0.configured)
            }
        }
        .navigationTitle("Integrations")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct IntegrationRow<Status: Sendable>: View {
    let integration: Integration
    let source: ScreenSource<Status>
    let state: (Status) -> IntegrationState

    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel<Status>()

    init(_ integration: Integration, _ source: ScreenSource<Status>, state: @escaping (Status) -> IntegrationState) {
        self.integration = integration
        self.source = source
        self.state = state
    }

    var body: some View {
        NavigationLink(value: Route.more(.integration(integration))) {
            VStack(alignment: .leading, spacing: 4) {
                IconRow(title: integration.title, detail: integration.blurb, icon: integration.icon)
                stateLabel.font(.footnote).padding(.leading, 40)
            }
        }
        .accessibilityElement(children: .combine)
        // Also runs when the athlete comes back from the screen behind it.
        .task(id: app.signIns) { await model.open(source) }
    }

    @ViewBuilder private var stateLabel: some View {
        if let status = model.value {
            let state = state(status)
            let suffix = model.problem == nil ? "" : " · not up to date"
            HStack(spacing: 6) {
                switch state {
                case .connected: Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.good)
                case .attention: Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.gradient)
                case .off: Image(systemName: "circle").foregroundStyle(.secondary)
                }
                Text(state.title + suffix)
            }
        } else if model.problem != nil {
            Text("Status unknown").foregroundStyle(.secondary)
        } else {
            Text("Checking…").foregroundStyle(.secondary)
        }
    }
}

struct IntegrationScreen: View {
    let connection: AppModel.Connection
    let integration: Integration

    var body: some View {
        content
            .navigationTitle(integration.title)
            .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private var content: some View {
        switch integration {
        case .strava: RideSyncScreen(connection: connection, provider: .strava)
        case .wahoo: RideSyncScreen(connection: connection, provider: .wahoo)
        case .intervalsIcu: IntervalsIcuScreen(connection: connection)
        case .igpsport: IgpsportScreen(connection: connection)
        case .google: GoogleCalendarScreen(connection: connection)
        case .openWearables:
            SettingsForm(library: connection.library, saved: "OpenWearables updated.") { OpenWearablesFields(draft: $1) }
        case .healthAutoExport: HealthAutoExportScreen(connection: connection)
        }
    }
}

/// Starts a provider's login in the web app, or says what is missing for it.
struct WebConnectSection: View {
    let provider: WebAddress.Provider
    let title: String
    var note: String?
    var reauthorize = false
    /// The login may have changed the status.
    let onClose: () async -> Void

    @AppStorage(SettingKey.webURL) private var webURL = ""
    @AppStorage(SettingKey.apiURL) private var apiURL = ""
    @State private var sheet: WebSheet?

    var body: some View {
        let address = try? WebAddress(webURL, apiURL: apiURL)
        Section {
            Button {
                if let address { sheet = WebSheet(url: address.connect(provider, reauthorize: reauthorize)) }
            } label: {
                ActionLabel(title: title, icon: "link")
            }
            .disabled(address == nil)
            // On the button, not the section: a modifier there applies to
            // every row, and each would present its own.
            .webSheet($sheet) { Task { await onClose() } }
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                if let note { Text(note) }
                Text(
                    address == nil
                        ? "Enter the web address below first."
                        : "Opens the web app in a browser, where you may have to sign in. Tap Done when it says "
                            + "that you are connected.")
            }
        }
        // Also with an address: a half-typed one is valid already, and a wrong one
        // can be corrected where it fails.
        WebAddressSection()
    }
}

/// Asks before it disconnects.
struct DisconnectSection: View {
    let title: String
    let consequence: String
    let runner: ActionRunner
    let disconnect: @MainActor () async throws -> ActionOutcome?
    @State private var isConfirming = false

    var body: some View {
        Section {
            ActionButton(
                title: "Disconnect", icon: "personalhotspot.slash", runner: runner, name: "disconnect", role: .destructive
            ) { isConfirming = true }
            .confirmationDialog("Disconnect \(title)?", isPresented: $isConfirming, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) { runner.run("disconnect", disconnect) }
            } message: {
                Text(consequence)
            }
        }
    }
}
