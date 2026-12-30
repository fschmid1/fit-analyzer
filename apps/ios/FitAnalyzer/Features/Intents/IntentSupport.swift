import AppIntents
import FitAPI
import FitStore

/// Said by Siri or shown by Shortcuts.
struct IntentProblem: Error, CustomLocalizedStringResourceConvertible {
    let text: String
    init(_ text: String) { self.text = text }

    var localizedStringResource: LocalizedStringResource { "\(text)" }

    static let signedOut = IntentProblem("You are not signed in. Open FIT Analyzer and sign in first.")
    static let notStarted = IntentProblem("FIT Analyzer could not open its data. Open the app and try again.")
}

extension AppModel {
    /// The account an intent works for. Intents can run without a scene, so
    /// this also starts the app.
    func connectionForIntent() async throws -> Connection {
        await start()
        if state == .starting { throw IntentProblem.notStarted }
        guard state == .signedIn, let connection else { throw IntentProblem.signedOut }
        return connection
    }
}

extension Error {
    var isSignedOut: Bool { self as? APIError == .signedOut }
}

/// Throws `CancellationError` when `work` takes longer: iOS gives an intent
/// about half a minute, and nobody wants to wait that long for a saved answer.
func within<Value: Sendable>(
    _ limit: Duration, _ work: @escaping @Sendable () async throws -> Value
) async throws -> Value {
    try await withThrowingTaskGroup(of: Value.self) { group in
        group.addTask(operation: work)
        group.addTask {
            try await Task.sleep(for: limit)
            throw CancellationError()
        }
        defer { group.cancelAll() }
        guard let first = try await group.next() else { throw CancellationError() }
        return first
    }
}
