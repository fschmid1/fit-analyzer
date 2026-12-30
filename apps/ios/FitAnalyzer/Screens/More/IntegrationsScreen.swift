import FitAPI
import FitCore
import FitStore
import SwiftUI

enum Integration: String, Hashable, CaseIterable, Identifiable {
    case strava, wahoo, intervalsIcu, igpsport, google, appleHealth

    var id: Self { self }

    var title: String {
        switch self {
        case .strava: "Strava"
        case .wahoo: "Wahoo"
        case .intervalsIcu: "intervals.icu"
        case .igpsport: "iGPSPORT"
        case .google: "Google Calendar"
        case .appleHealth: "Apple Health"
        }
    }

    var blurb: String {
        switch self {
        case .strava: "Rides, club events and ride descriptions"
        case .wahoo: "Indoor and outdoor workouts from the Wahoo cloud"
        case .intervalsIcu: "Coach-planned workouts and completed ride import"
        case .igpsport: "Planned rides on your bike computer"
        case .google: "The training plan in a calendar of its own"
        case .appleHealth: "Sleep, heart rate, HRV, weight and workouts from this phone"
        }
    }

    var icon: String {
        switch self {
        case .strava, .wahoo: "bicycle"
        case .intervalsIcu: "chart.xyaxis.line"
        case .igpsport: "location"
        case .google: "calendar"
        case .appleHealth: "heart.text.square"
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
            AppleHealthRow()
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
        IntegrationLink(integration: integration) { stateLabel }
        // Also runs when the athlete comes back from the screen behind it.
        .task(id: app.signIns) { await model.open(source) }
    }

    @ViewBuilder private var stateLabel: some View {
        if let status = model.value {
            IntegrationStateLabel(state: state(status), suffix: model.problem == nil ? "" : " · not up to date")
        } else if model.problem != nil {
            Text("Status unknown").foregroundStyle(.secondary)
        } else {
            Text("Checking…").foregroundStyle(.secondary)
        }
    }
}

struct IntegrationLink<Status: View>: View {
    let integration: Integration
    @ViewBuilder let status: Status

    var body: some View {
        NavigationLink(value: Route.more(.integration(integration))) {
            VStack(alignment: .leading, spacing: 4) {
                IconRow(title: integration.title, detail: integration.blurb, icon: integration.icon)
                status.font(.footnote).padding(.leading, 40)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct IntegrationStateLabel: View {
    let state: IntegrationState
    var suffix = ""

    var body: some View {
        HStack(spacing: 6) {
            switch state {
            case .connected: Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.good)
            case .attention: Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.gradient)
            case .off: Image(systemName: "circle").foregroundStyle(.secondary)
            }
            Text(state.title + suffix)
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
        case .appleHealth: AppleHealthScreen(connection: connection)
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
