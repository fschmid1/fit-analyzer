import AuthenticationServices
import SwiftUI
import UserNotifications
import WidgetKit

struct ProbeView: View {
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var model = ProbeModel()

    @AppStorage("issuer") private var issuer = ""
    @AppStorage("clientID") private var clientID = ""
    @AppStorage("apiURL") private var apiURL = ""

    @AppStorage(LogKey.healthLastWake) private var healthLastWake = "never"
    @AppStorage(LogKey.healthLastError) private var healthLastError = ""
    @AppStorage(LogKey.refreshLastRun) private var refreshLastRun = "never"

    private let signing = SigningInfo()

    var body: some View {
        NavigationStack {
            Form {
                configuration
                Section("Signing") { Text(signingSummary).font(.footnote).textSelection(.enabled) }
                probes
            }
            .navigationTitle("FIT Probe")
            .scrollDismissesKeyboard(.interactively)
            .toolbar { ShareLink(item: report) { Label("Share report", systemImage: "square.and.arrow.up") } }
        }
        .onOpenURL(perform: open)
    }

    private var configuration: some View {
        Section {
            TextField("Issuer: https://auth.example.com/application/o/app/", text: $issuer, axis: .vertical)
            TextField("Client ID", text: $clientID, axis: .vertical)
            TextField("API URL: https://api.example.com", text: $apiURL, axis: .vertical)
        } header: {
            Text("Configuration")
        } footer: {
            Text("The API URL is the hostname that bypasses Authentik.")
        }
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .keyboardType(.URL)
    }

    @ViewBuilder private var probes: some View {
        section(.login, button: "Sign in", action: signIn)
        section(.refresh, button: "Refresh the token") { try await client().refreshNow().summary() }
        section(.api, button: "Call /api/me") { try await client().getMe() }
        section(.health, button: "Read sleep and HRV") { try await HealthProbe.read() }
        section(.healthDelivery, button: "Enable", log: healthLog) {
            try await HealthProbe.enableBackgroundDelivery()
        }
        section(.widget, button: "Write a new value", action: writeWidgetValue)
        section(.backgroundRefresh, button: "Schedule", log: "Last background run: \(refreshLastRun)") {
            try await BackgroundRefresh.schedule()
        }
        section(.notification, button: "Notify in 5 seconds", action: notify)
        section(.deepLink, log: "Open fitanalyzer://checkin/test-1 from Safari, Notes or ntfy.")
    }

    private func section(
        _ probe: Probe, button: String? = nil, log: String? = nil,
        action: (@MainActor () async throws -> String)? = nil
    ) -> some View {
        Section(probe.rawValue) {
            if let button, let action {
                Button(button) { model.run(probe, action) }
                    .disabled(model.running.contains(probe))
            }
            if model.running.contains(probe) {
                ProgressView()
            } else if let result = model.results[probe] {
                VStack(alignment: .leading, spacing: 4) {
                    Label(
                        result.passed ? "PASS" : "FAIL",
                        systemImage: result.passed ? "checkmark.circle.fill" : "xmark.octagon.fill"
                    )
                    .font(.headline)
                    .foregroundStyle(result.passed ? .green : .red)
                    Text(result.text).font(.footnote).textSelection(.enabled)
                    Text(result.date, format: .dateTime).font(.caption2).foregroundStyle(.secondary)
                }
            } else {
                Text("Not run yet").foregroundStyle(.secondary)
            }
            if let log { Text(log).font(.footnote).foregroundStyle(.secondary) }
        }
    }

    // MARK: - Probes

    private func oidc() throws -> OIDCClient {
        OIDCClient(config: try OIDCConfig(issuer: issuer, clientID: clientID))
    }

    private func client() throws -> APIClient {
        APIClient(baseURL: apiURL, oidc: try oidc())
    }

    private func signIn() async throws -> String {
        let tokens = try await oidc().signIn { url in
            try await webAuthenticationSession.authenticate(
                using: url, callbackURLScheme: OIDCClient.callbackScheme)
        }
        try Keychain.save(tokens, account: APIClient.tokenAccount)
        guard let stored = try Keychain.load(TokenSet.self, account: APIClient.tokenAccount) else {
            throw ProbeError("Signed in, but the Keychain did not keep the tokens")
        }
        return "Tokens stored in the Keychain and read back.\n\(stored.summary())"
    }

    private func writeWidgetValue() async throws -> String {
        let value = String(Int.random(in: 1000...9999))
        let groupID = try SharedStore.write(value)
        WidgetCenter.shared.reloadAllTimelines()
        return "Wrote \(value) to \(groupID). The widget passes only if it shows \(value) too."
    }

    private func notify() async throws -> String {
        let center = UNUserNotificationCenter.current()
        guard try await center.requestAuthorization(options: [.alert, .sound, .badge]) else {
            throw ProbeError("Notification permission was denied")
        }
        let content = UNMutableNotificationContent()
        content.title = "FIT Probe"
        content.body = "Local notifications work."
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)
        try await center.add(UNNotificationRequest(identifier: "probe", content: content, trigger: trigger))
        return "Scheduled. It passes only if the notification appears."
    }

    private func open(_ url: URL) {
        let id = url.lastPathComponent
        let valid = url.host() == "checkin" && url.pathComponents.count == 2 && !id.isEmpty
        model.record(
            .deepLink, passed: valid,
            text: valid ? "Received check-in id: \(id)" : "Unexpected link: \(url.absoluteString)")
    }

    // MARK: - Report

    private var healthLog: String {
        "Last background wake: \(healthLastWake)" + (healthLastError.isEmpty ? "" : "\nLast error: \(healthLastError)")
    }

    private var signingSummary: String {
        guard signing.hasProfile else { return "Bundle: \(signing.bundleID)\nNo provisioning profile (simulator?)" }
        let entitlements = signing.entitlements
            .map { "\($0.key) = \($0.value)" }
            .sorted()
            .joined(separator: "\n")
        return """
            Bundle: \(signing.bundleID)
            Expires: \(signing.expires?.formatted() ?? "unknown")
            Entitlements in the profile:
            \(entitlements)
            """
    }

    private var report: String {
        let device = UIDevice.current
        let results = Probe.allCases.map { probe in
            guard let result = model.results[probe] else { return "## \(probe.rawValue): not run" }
            return "## \(probe.rawValue): \(result.passed ? "PASS" : "FAIL")\n\(result.text)"
        }
        return (["iOS \(device.systemVersion)", "## Signing\n\(signingSummary)"] + results + [
            "## Logs\n\(healthLog)\nLast background refresh: \(refreshLastRun)"
        ]).joined(separator: "\n\n")
    }
}
