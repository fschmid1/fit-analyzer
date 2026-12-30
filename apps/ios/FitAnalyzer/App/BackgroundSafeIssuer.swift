import FitAPI
import UIKit

/// Keeps the app running until a token refresh is over. The provider rotates
/// refresh tokens, so an app suspended between its request and the answer
/// would lose the new token while the old one is already used up.
struct BackgroundSafeIssuer: TokenIssuer {
    let issuer: any TokenIssuer

    func refresh(_ tokens: TokenSet) async throws -> TokenSet {
        let assertion = await BackgroundAssertion(name: "Token refresh")
        defer {
            Task {
                // The session stores the tokens right after this returns.
                try? await Task.sleep(for: .seconds(1))
                await assertion.end()
            }
        }
        return try await issuer.refresh(tokens)
    }
}

/// Asks iOS for some more seconds after the app left the screen.
@MainActor
final class BackgroundAssertion {
    private var id = UIBackgroundTaskIdentifier.invalid

    init(name: String) {
        id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            // iOS calls this on the main thread and kills an app that does not
            // end the task before returning.
            MainActor.assumeIsolated { self?.end() }
        }
    }

    func end() {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
