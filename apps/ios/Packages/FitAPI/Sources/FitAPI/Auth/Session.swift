import Foundation

/// The user's sign-in: hands out a valid access token and refreshes it.
///
/// Authentik rotates refresh tokens, so using one twice would end the sign-in.
/// All callers therefore share one refresh, which runs to its end even when the
/// caller that started it is cancelled.
public actor Session {
    public enum Event: Sendable, Equatable {
        case signedIn
        /// The user signed out.
        case signedOut
        /// The provider refused the refresh token; a new sign-in is needed.
        case expired
    }

    /// Changes of the sign-in, for one consumer.
    public nonisolated let events: AsyncStream<Event>

    private static let refreshMargin: TimeInterval = 60

    private let issuer: any TokenIssuer
    private let storage: any TokenStorage
    private let now: @Sendable () -> Date
    private let emit: AsyncStream<Event>.Continuation

    private var current: TokenSet?
    private var isLoaded = false
    /// The current tokens are newer than the stored ones.
    private var needsSave = false
    /// Counts sign-ins and sign-outs, so a refresh can tell it was overtaken.
    private var generation = 0
    private var inFlight: Task<TokenSet, any Error>?

    public init(
        issuer: any TokenIssuer, storage: any TokenStorage = KeychainTokenStorage(),
        now: @escaping @Sendable () -> Date = { .now }
    ) {
        self.issuer = issuer
        self.storage = storage
        self.now = now
        (events, emit) = AsyncStream.makeStream()
    }

    deinit { emit.finish() }

    /// Throws when the Keychain cannot be read, such as before the first unlock
    /// after a restart. That says nothing about the sign-in.
    public var tokens: TokenSet? {
        get throws {
            if !isLoaded {
                current = try storage.load()
                isLoaded = true
            }
            return current
        }
    }

    public var isSignedIn: Bool {
        get throws { try tokens != nil }
    }

    /// A token that is valid now. Throws `APIError.signedOut` without a sign-in.
    public func accessToken() async throws -> String {
        guard let tokens = try tokens else { throw APIError.signedOut }
        saveIfNeeded()
        let isValid = tokens.expiresAt > now()
        if tokens.expiresAt > now() + Self.refreshMargin || (isValid && tokens.refreshToken == nil) {
            return tokens.accessToken
        }
        let started = generation
        do {
            return try await refreshShared(tokens).accessToken
        } catch {
            // The refresh was early, so the old token still does.
            if generation == started, tokens.expiresAt > now() { return tokens.accessToken }
            throw error
        }
    }

    /// A token other than `staleAccessToken`, which the server refused. Refreshes
    /// only when nobody else has done so already. Nil always refreshes.
    public func refresh(replacing staleAccessToken: String?) async throws -> String {
        guard let tokens = try tokens else { throw APIError.signedOut }
        if let staleAccessToken, tokens.accessToken != staleAccessToken { return tokens.accessToken }
        return try await refreshShared(tokens).accessToken
    }

    public func signIn(with tokens: TokenSet) throws {
        try storage.save(tokens)
        replace(with: tokens)
        emit.yield(.signedIn)
    }

    public func signOut() throws {
        replace(with: nil)
        emit.yield(.signedOut)
        try storage.delete()
    }

    private func replace(with tokens: TokenSet?) {
        generation += 1
        inFlight = nil
        current = tokens
        isLoaded = true
        needsSave = false
    }

    private func refreshShared(_ tokens: TokenSet) async throws -> TokenSet {
        if let inFlight { return try await inFlight.value }
        let started = generation
        let task = Task { try await self.performRefresh(tokens, generation: started) }
        inFlight = task
        return try await task.value
    }

    private func performRefresh(_ tokens: TokenSet, generation started: Int) async throws -> TokenSet {
        let result: Result<TokenSet, any Error>
        do {
            result = .success(try await issuer.refresh(tokens))
        } catch {
            result = .failure(error)
        }

        // Signed out or in again meanwhile: that wins over whatever came back.
        guard started == generation else {
            guard let current else { throw APIError.signedOut }
            return current
        }
        inFlight = nil

        switch result {
        case .success(let refreshed):
            current = refreshed
            needsSave = true
            saveIfNeeded()
            return refreshed
        case .failure(AuthError.refused):
            replace(with: nil)
            // If this fails, the next launch asks the provider once more.
            try? storage.delete()
            emit.yield(.expired)
            throw APIError.signedOut
        case .failure(let error):
            throw error
        }
    }

    /// The old refresh token is used up, so failing to store the new ones must
    /// not lose them: they stay in memory and are saved on the next call.
    private func saveIfNeeded() {
        guard needsSave, let current else { return }
        if (try? storage.save(current)) != nil { needsSave = false }
    }
}
