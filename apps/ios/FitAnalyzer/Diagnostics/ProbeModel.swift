import Foundation
import Observation

enum Probe: String, CaseIterable, Codable {
    case login = "OIDC login"
    case refresh = "Token refresh"
    case api = "API call /api/me"
    case health = "HealthKit read"
    case healthDelivery = "HealthKit background delivery"
    case widget = "Shared Keychain and widget"
    case backgroundRefresh = "Background refresh"
    case notification = "Local notification"
    case deepLink = "Deep link"
}

struct ProbeResult: Codable {
    var passed: Bool
    var text: String
    var date = Date.now
}

/// Runs probes and keeps their last results across launches.
@MainActor @Observable
final class ProbeModel {
    private static let key = "probeResults"

    private(set) var results: [Probe: ProbeResult]
    private(set) var running: Set<Probe> = []

    /// What these say names the account or something of it.
    private static let aboutAccount: Set<Probe> = [.login, .refresh, .api, .deepLink]
    /// Goes up when one is forgotten.
    @ObservationIgnored private var accounts = 0

    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let data = defaults.data(forKey: Self.key) ?? Data()
        results = (try? JSONDecoder().decode([Probe: ProbeResult].self, from: data)) ?? [:]
    }

    func run(_ probe: Probe, _ work: @escaping @MainActor () async throws -> String) {
        guard running.insert(probe).inserted else { return }
        let account = accounts
        Task {
            defer { running.remove(probe) }
            do {
                let text = try await work()
                // The login itself may have been the change of account.
                guard account == accounts || probe == .login || !Self.aboutAccount.contains(probe) else { return }
                record(probe, passed: true, text: text)
            } catch {
                record(probe, passed: false, text: describe(error))
            }
        }
    }

    /// For a sign-out. What the probes found out about the phone stays.
    func forgetAccount() {
        accounts += 1
        results = results.filter { !Self.aboutAccount.contains($0.key) }
        save()
    }

    /// Notes which place a link from outside the app leads to.
    func recordDeepLink(_ url: URL, _ link: DeepLink?) {
        // The login's callback carries a code that must not end up in a report.
        guard url.host() != "oauth" else { return }
        switch link {
        case .checkin(let id): record(.deepLink, passed: true, text: "Received check-in id: \(id)")
        case let link?: record(.deepLink, passed: true, text: "Received \(link)")
        case nil: record(.deepLink, passed: false, text: "Unexpected link: \(url.absoluteString.prefix(200))")
        }
    }

    func record(_ probe: Probe, passed: Bool, text: String) {
        results[probe] = ProbeResult(passed: passed, text: text)
        save()
    }

    private func save() {
        defaults.set(try? JSONEncoder().encode(results), forKey: Self.key)
    }
}
