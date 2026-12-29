import AuthenticationServices
import FitAPI
import SwiftUI
import UserNotifications
import WidgetKit

/// Shows what this build may do on this phone: the Phase 0 probes, kept until
/// their results are in.
struct ProbeView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    @AppStorage(LogKey.healthLastWake) private var healthLastWake = "never"
    @AppStorage(LogKey.healthLastError) private var healthLastError = ""
    @AppStorage(LogKey.refreshLastRun) private var refreshLastRun = "never"

    private let signing = SigningInfo()

    var body: some View {
        Form {
            Section("Signing") { Text(signingSummary).font(.footnote).textSelection(.enabled) }
            probes
        }
        .navigationTitle("Diagnostics")
        .toolbar { ShareLink(item: report) { Label("Share report", systemImage: "square.and.arrow.up") } }
    }

    private var model: ProbeModel { app.probes }

    @ViewBuilder private var probes: some View {
        section(.login, button: "Sign in", action: signIn)
        section(.refresh, button: "Refresh the token") { try await refreshToken() }
        section(.api, button: "Call /api/me") { try await callMe() }
        section(.health, button: "Read sleep and HRV") { try await HealthProbe.read() }
        section(.healthDelivery, button: "Enable", log: healthLog) {
            try await HealthProbe.enableBackgroundDelivery()
        }
        section(.widget, button: "Check", action: checkSharedKeychain)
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

    private func connection() throws -> AppModel.Connection {
        guard let connection = app.connection else { throw ProbeError("Not signed in. Run the login probe first.") }
        return connection
    }

    private func signIn() async throws -> String {
        try await app.signIn(using: webAuthenticationSession)
        // Asks the Keychain itself; the session would answer from memory.
        guard let stored = try KeychainTokenStorage().load() else {
            throw ProbeError("Signed in, but the Keychain did not keep the tokens")
        }
        return "Tokens stored in the Keychain and read back.\n\(stored.summary())"
    }

    /// Forces the refresh path, which otherwise only runs near expiry.
    private func refreshToken() async throws -> String {
        let session = try connection().session
        _ = try await session.refresh(replacing: nil)
        guard let tokens = try await session.tokens else { throw ProbeError("Signed out during the refresh") }
        return tokens.summary()
    }

    private func callMe() async throws -> String {
        let client = try connection().client
        let me = try await client.send(API.Me.get())
        return "Signed in to the server as \(me.username)\nGET \(client.baseURL.absoluteString)/api/me → 200"
    }

    private func checkSharedKeychain() async throws -> String {
        let value = Data(UUID().uuidString.utf8)
        try SharedStore.write(value, for: "probe")
        defer { try? SharedStore.write(nil, for: "probe") }
        guard try SharedStore.read("probe") == value else { throw ProbeError("Read back something else") }
        WidgetCenter.shared.reloadAllTimelines()
        let snapshot = try SharedStore.read(widgetSnapshotKey)
        return "\(SharedStore.group) works. The widgets have \(snapshot.map { "\($0.count) bytes" } ?? "nothing") to show."
    }

    private func notify() async throws -> String {
        let center = UNUserNotificationCenter.current()
        guard try await center.requestAuthorization(options: [.alert, .sound, .badge]) else {
            throw ProbeError("Notification permission was denied")
        }
        let content = UNMutableNotificationContent()
        content.title = "FIT Analyzer"
        content.body = "Local notifications work."
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)
        try await center.add(UNNotificationRequest(identifier: "probe", content: content, trigger: trigger))
        return "Scheduled. It passes only if the notification appears."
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
        return
            (["iOS \(device.systemVersion)", "## Signing\n\(signingSummary)"] + results + [
                "## Logs\n\(healthLog)\nLast background refresh: \(refreshLastRun)"
            ]).joined(separator: "\n\n")
    }
}
