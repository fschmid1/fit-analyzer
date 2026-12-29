import Foundation
import Testing

@testable import FitAPI

private func tokens(_ name: String = "old", expiresIn seconds: TimeInterval, refresh: String? = "refresh") -> TokenSet {
    TokenSet(accessToken: name, refreshToken: refresh, expiresAt: .now + seconds)
}

private final class BrokenStorage: TokenStorage, @unchecked Sendable {
    struct Failure: Error {}
    var stored: TokenSet?
    var canLoad = true
    var canSave = true
    init(_ stored: TokenSet?) { self.stored = stored }
    func load() throws -> TokenSet? {
        guard canLoad else { throw Failure() }
        return stored
    }
    func save(_ tokens: TokenSet) throws {
        guard canSave else { throw Failure() }
        stored = tokens
    }
    func delete() { stored = nil }
}

private func firstEvent(_ session: Session) async -> Session.Event? {
    for await event in session.events { return event }
    return nil
}

@Suite struct SessionTests {
    @Test func usesAValidTokenWithoutRefreshing() async throws {
        let issuer = StubIssuer()
        let session = Session(issuer: issuer, storage: InMemoryTokenStorage(tokens(expiresIn: 61)))
        #expect(try await session.accessToken() == "old")
        #expect(await issuer.refreshed.isEmpty)
    }

    @Test func refreshesShortlyBeforeExpiryAndStoresTheRotatedTokens() async throws {
        let storage = InMemoryTokenStorage(tokens(expiresIn: 59))
        let session = Session(issuer: StubIssuer(), storage: storage)
        #expect(try await session.accessToken() == "fresh-1")
        #expect(storage.load()?.refreshToken == "refresh-1")
    }

    @Test func concurrentCallersShareOneRefresh() async throws {
        let issuer = StubIssuer(delay: .milliseconds(30))
        let session = Session(issuer: issuer, storage: InMemoryTokenStorage(tokens(expiresIn: -1)))
        let results = try await withThrowingTaskGroup(of: String.self) { group in
            for _ in 0..<50 { group.addTask { try await session.accessToken() } }
            return try await group.reduce(into: Set<String>()) { $0.insert($1) }
        }
        #expect(results == ["fresh-1"])
        #expect(await issuer.refreshed == ["refresh"])
    }

    @Test func aCancelledCallerDoesNotCancelTheRefresh() async throws {
        let issuer = StubIssuer(delay: .milliseconds(50))
        let session = Session(issuer: issuer, storage: InMemoryTokenStorage(tokens(expiresIn: -1)))
        let first = Task { try await session.accessToken() }
        try await Task.sleep(for: .milliseconds(10))
        first.cancel()
        #expect(try await session.accessToken() == "fresh-1")
        #expect(await issuer.refreshed.count == 1)
    }

    @Test func aStaleTokenGetsTheRefreshedOne() async throws {
        let issuer = StubIssuer()
        let session = Session(issuer: issuer, storage: InMemoryTokenStorage(tokens(expiresIn: 3600)))
        #expect(try await session.refresh(replacing: "old") == "fresh-1")
        #expect(try await session.refresh(replacing: "old") == "fresh-1")
        #expect(await issuer.refreshed.count == 1)
        #expect(try await session.refresh(replacing: nil) == "fresh-2")
    }

    @Test func keepsRotatedTokensInMemoryWhenSavingFails() async throws {
        let storage = BrokenStorage(tokens(expiresIn: -1))
        storage.canSave = false
        let session = Session(issuer: StubIssuer(), storage: storage)
        #expect(try await session.accessToken() == "fresh-1")
        #expect(storage.stored?.accessToken == "old")
        storage.canSave = true
        #expect(try await session.accessToken() == "fresh-1")
        #expect(storage.stored?.accessToken == "fresh-1")
    }

    @Test func aRefusedRefreshTokenEndsTheSession() async throws {
        let storage = InMemoryTokenStorage(tokens(expiresIn: -1))
        let session = Session(issuer: StubIssuer { _ in throw AuthError.refused("invalid_grant") }, storage: storage)
        await #expect(throws: APIError.signedOut) { try await session.accessToken() }
        #expect(storage.load() == nil)
        #expect(try await session.isSignedIn == false)
        #expect(await firstEvent(session) == .expired)
    }

    @Test(arguments: [
        URLError(.notConnectedToInternet) as any Error,
        AuthError.provider(step: "Token request", status: 502, detail: ""),
        AuthError.provider(step: "Token request", status: 401, detail: "invalid_client"),
    ])
    func otherFailuresKeepTheSession(_ failure: any Error) async throws {
        let storage = InMemoryTokenStorage(tokens(expiresIn: -1))
        let issuer = StubIssuer { count in
            if count == 1 { throw failure }
            return tokens("later", expiresIn: 3600)
        }
        let session = Session(issuer: issuer, storage: storage)
        await #expect(throws: (any Error).self) { try await session.accessToken() }
        #expect(try await session.isSignedIn)
        #expect(try await session.accessToken() == "later")
    }

    @Test func anEarlyRefreshThatFailsStillUsesTheValidToken() async throws {
        let session = Session(
            issuer: StubIssuer { _ in throw URLError(.timedOut) },
            storage: InMemoryTokenStorage(tokens(expiresIn: 30)))
        #expect(try await session.accessToken() == "old")
    }

    @Test func withoutARefreshTokenTheAccessTokenIsUsedUntilItExpires() async throws {
        let issuer = StubIssuer { _ in throw AuthError.refused("there is no refresh token") }
        let session = Session(
            issuer: issuer, storage: InMemoryTokenStorage(tokens(expiresIn: 30, refresh: nil)))
        #expect(try await session.accessToken() == "old")
        #expect(await issuer.refreshed.isEmpty)
        let expired = Session(issuer: issuer, storage: InMemoryTokenStorage(tokens(expiresIn: -1, refresh: nil)))
        await #expect(throws: APIError.signedOut) { try await expired.accessToken() }
    }

    @Test func signingOutDuringARefreshWins() async throws {
        let storage = InMemoryTokenStorage(tokens(expiresIn: -1))
        let session = Session(issuer: StubIssuer(delay: .milliseconds(40)), storage: storage)
        let pending = Task { try await session.accessToken() }
        try await Task.sleep(for: .milliseconds(10))
        try await session.signOut()
        await #expect(throws: APIError.signedOut) { try await pending.value }
        #expect(storage.load() == nil)
    }

    @Test func signingInDuringARefreshWins() async throws {
        let storage = InMemoryTokenStorage(tokens(expiresIn: -1))
        let session = Session(
            issuer: StubIssuer(delay: .milliseconds(40)) { _ in throw AuthError.refused("invalid_grant") },
            storage: storage)
        let pending = Task { try await session.accessToken() }
        try await Task.sleep(for: .milliseconds(10))
        try await session.signIn(with: tokens("new", expiresIn: 3600))
        #expect(try await pending.value == "new")
        #expect(storage.load()?.accessToken == "new")
    }

    @Test func anUnreadableKeychainIsNotASignOut() async throws {
        let storage = BrokenStorage(tokens(expiresIn: 3600))
        storage.canLoad = false
        let session = Session(issuer: StubIssuer(), storage: storage)
        await #expect(throws: BrokenStorage.Failure.self) { try await session.accessToken() }
        storage.canLoad = true
        #expect(try await session.accessToken() == "old")
    }
}

@Suite struct OIDCClientTests {
    /// Discovery needs https in the config, so requests are rerouted to the stub.
    private func client(_ server: StubServer) throws -> OIDCClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [Reroute.self]
        configuration.httpAdditionalHeaders = ["X-Stub": server.baseURL.absoluteString]
        return OIDCClient(
            config: try OIDCConfig(issuer: "https://auth.test/app", clientID: "client"),
            urlSession: URLSession(configuration: configuration))
    }

    private func server(status: Int = 200, _ answer: String) async throws -> StubServer {
        try await StubServer { request in
            request.target.hasSuffix("/.well-known/openid-configuration")
                ? .json(
                    #"{"authorization_endpoint":"https://auth.test/authorize?x=1","token_endpoint":"https://auth.test/token"}"#
                )
                : .json(answer, status: status)
        }
    }

    private static let answer = #"{"access_token":"a","refresh_token":"r+/","expires_in":300}"#

    @Test @MainActor func signsInWithPKCE() async throws {
        let server = try await server(Self.answer)
        nonisolated(unsafe) var query: [String: String] = [:]
        let tokens = try await client(server).signIn { url in
            for item in URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems! {
                query[item.name] = item.value
            }
            return URL(string: "fitanalyzer://oauth/callback?code=c%2F1&state=\(query["state"]!)")!
        }
        #expect(tokens.accessToken == "a")
        #expect(query["x"] == "1")
        #expect(query["code_challenge_method"] == "S256")
        #expect(query["scope"] == "openid profile offline_access")
        let body = String(decoding: try #require(await server.requests.last).body, as: UTF8.self)
        #expect(body.contains("code=c%2F1"))
        #expect(body.contains("client_id=client"))
        #expect(body.contains("code_verifier="))
    }

    @Test @MainActor func rejectsACallbackWithAnotherState() async throws {
        let server = try await server(Self.answer)
        await #expect(throws: AuthError.self) {
            try await client(server).signIn { _ in URL(string: "fitanalyzer://oauth/callback?code=c&state=x")! }
        }
    }

    @Test func keepsTheRefreshTokenWhenItIsNotRotated() async throws {
        let server = try await server(#"{"access_token":"a","expires_in":300}"#)
        #expect(try await client(server).refresh(tokens(expiresIn: 0)).refreshToken == "refresh")
    }

    @Test(arguments: [
        (400, "invalid_grant", true), (401, "invalid_client", false), (503, "invalid_grant", false),
    ])
    func tellsARefusalFromOtherErrors(_ status: Int, _ code: String, _ refused: Bool) async throws {
        let server = try await server(status: status, #"{"error":"\#(code)"}"#)
        let error = await #expect(throws: AuthError.self) {
            try await client(server).refresh(tokens(expiresIn: 0))
        }
        let isRefusal = if case .refused = error { true } else { false }
        #expect(isRefusal == refused)
    }
}

/// Sends requests for https://auth.test to the stub named in `X-Stub`.
private final class Reroute: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host() == "auth.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        var forwarded = URLRequest(
            url: URL(string: request.value(forHTTPHeaderField: "X-Stub")! + request.url!.path())!)
        forwarded.httpMethod = request.httpMethod
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 8192)
            let count = stream.read(&buffer, maxLength: buffer.count)
            forwarded.httpBody = Data(buffer.prefix(max(0, count)))
        }
        URLSession.shared.dataTask(with: forwarded) { data, response, error in
            if let error { return self.client!.urlProtocol(self, didFailWithError: error) }
            self.client!.urlProtocol(self, didReceive: response!, cacheStoragePolicy: .notAllowed)
            self.client!.urlProtocol(self, didLoad: data ?? Data())
            self.client!.urlProtocolDidFinishLoading(self)
        }.resume()
    }
}
