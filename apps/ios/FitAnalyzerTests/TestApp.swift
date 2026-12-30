import FitAPI
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

/// An app beside the running one, with a server where everyone has an account.
@MainActor
struct TestApp {
    let app: AppModel
    let server: ScriptedServer.Script

    init(openCache: @escaping () async throws -> FitStore = { try await FitStore.inMemory() }) throws {
        let (url, server) = try ScriptedServer.open()
        self.server = server
        let defaults = try #require(UserDefaults(suiteName: UUID().uuidString))
        defaults.set("\(url)/issuer", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("\(url)", forKey: SettingKey.apiURL)
        app = AppModel(
            defaults: defaults, tokenStorage: InMemoryTokenStorage(), makeURLSession: ScriptedServer.makeURLSession,
            openCache: openCache, exportFolder: temporaryFolder())
        server["GET issuer/.well-known/openid-configuration"] = .json(
            200, #"{"authorization_endpoint":"\#(url)/authorize","token_endpoint":"\#(url)/token"}"#)
        server["GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":0}"#)
    }

    func signIn(_ name: String) async throws {
        server["\(name) GET me"] = .json(200, #"{"username":"\#(name)","email":"a@example.com","name":"\#(name)"}"#)
        server["POST token"] = .json(
            200, #"{"access_token":"\#(name)","refresh_token":"\#(name)-refresh","expires_in":3600}"#)
        try await app.signIn { url in
            let state = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }
            return try #require(URL(string: "\(OIDCClient.redirectURI)?code=c&state=\(state?.value ?? "")"))
        }
    }

    /// The provider ends the sign-in.
    func expire() async throws {
        server["POST token"] = .json(400, #"{"error":"invalid_grant"}"#)
        await #expect(throws: APIError.signedOut) { try await connection().session.refresh(replacing: nil) }
        try await wait("The sign-in ends") { app.state == .expired }
    }

    /// An app lock that is closed and opens for everyone who asks.
    static func closedLock() async -> AppLock {
        struct Anyone: Authenticator {
            func authenticate(_ reason: String) async -> AppLock.Answer { .confirmed }
        }
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        _ = await AppLock(defaults: defaults, authenticator: Anyone()).turn(on: true)
        return AppLock(defaults: defaults, authenticator: Anyone())
    }

    func connection() throws -> AppModel.Connection { try #require(app.connection) }
}
