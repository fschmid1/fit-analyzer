import FitAPI
import FitStore
import Foundation
import Observation

/// UserDefaults keys. The first three are as old as the Phase 0 probe app, so
/// its configuration and login carry over.
enum SettingKey {
    static let issuer = "issuer"
    static let clientID = "clientID"
    static let apiURL = "apiURL"
    static let webURL = "webURL"
    static let account = "account"
    static let wasSignedIn = "wasSignedIn"
}

/// The sign-in and everything that hangs on it. There is one `Session`, and it
/// is the only holder of tokens, because two would use up each other's
/// refresh token.
@MainActor @Observable
final class AppModel {
    enum State {
        case starting
        case signedOut
        case signedIn
        /// The provider ended the sign-in. What is cached stays readable.
        case expired
    }

    /// Everything built from one configuration.
    struct Connection {
        let oidc: OIDCClient
        let session: Session
        let client: APIClient
        let library: FitLibrary
        let coachRuns: CoachRuns
        let coach: CoachStore
    }

    let router = Router()
    let probes = ProbeModel()
    let highlights = ChartHighlights()
    private(set) var state = State.starting
    private(set) var connection: Connection?
    /// The username the server knows, once it has told.
    private(set) var account: String?
    /// Goes up with every sign-in, so that screens load again.
    private(set) var signIns = 0
    var unreadCheckins = 0
    /// Goes up when the profile or the zones changed, also when the coach did
    /// it, so that whatever depends on them loads again.
    private(set) var profileChanges = 0

    @ObservationIgnored private let defaults = UserDefaults.standard
    @ObservationIgnored private var store: FitStore?
    @ObservationIgnored private var sessionEvents: Task<Void, Never>?

    /// Picks up where the last launch ended. Later calls do nothing.
    func start() async {
        guard state == .starting else { return }
        account = defaults.string(forKey: SettingKey.account)
        let wasSignedIn = defaults.bool(forKey: SettingKey.wasSignedIn)
        do {
            let connection = try await connect()
            // An unreadable Keychain says nothing about the sign-in.
            let isSignedIn = (try? await connection.session.isSignedIn) ?? wasSignedIn
            state = isSignedIn ? .signedIn : wasSignedIn ? .expired : .signedOut
        } catch {
            state = .signedOut
        }
        if state == .signedIn {
            defaults.set(true, forKey: SettingKey.wasSignedIn)
            await activate()
        }
    }

    /// Fetches the little that is shown outside the screens.
    func activate() async {
        guard state == .signedIn, let connection else { return }
        if account == nil, let me = try? await connection.client.send(API.Me.get()) { setAccount(me.username) }
        await refreshUnreadCheckins()
    }

    func profileChanged() { profileChanges += 1 }

    func refreshUnreadCheckins() async {
        guard let library = connection?.library else { return }
        if let count = try? await library.unreadCheckinCount() {
            unreadCheckins = count
        } else if let cached = await library.cached(.checkins) {
            // Offline, what was known last.
            unreadCheckins = cached.value.unreadCount
        }
    }

    /// `authenticate` shows the login page and returns the callback URL.
    func signIn(authenticate: (URL) async throws -> URL) async throws {
        // Signed out, the configuration may have been edited since.
        let connection = if state != .signedOut, let connection { connection } else { try await connect() }
        try await connection.session.signIn(with: connection.oidc.signIn(authenticate: authenticate))
        await claimCache(connection)
        defaults.set(true, forKey: SettingKey.wasSignedIn)
        state = .signedIn
        signIns += 1
        await refreshUnreadCheckins()
    }

    /// Forgets the account and everything cached for it.
    func signOut() async throws {
        defer {
            sessionEvents?.cancel()
            connection?.coach.reset()
            connection = nil
            setAccount(nil)
            defaults.set(false, forKey: SettingKey.wasSignedIn)
            unreadCheckins = 0
            router.reset()
            highlights.reset()
            state = .signedOut
        }
        // First the session, so that no request can start after the wipe.
        let session = connection?.session
        do {
            try await session?.signOut()
        } catch {
            await store?.wipe()
            throw error
        }
        await store?.wipe()
    }

    /// Keeps the cache only when the same account signs in again after its
    /// sign-in ended. Signed out, the server may be another one by now.
    private func claimCache(_ connection: Connection) async {
        let username = try? await connection.client.send(API.Me.get()).username
        if state == .signedOut || username == nil || username != account {
            connection.coach.reset()
            await store?.wipe()
        }
        setAccount(username)
    }

    private func setAccount(_ username: String?) {
        account = username
        defaults.set(username, forKey: SettingKey.account)
    }

    private func connect() async throws -> Connection {
        func setting(_ key: String) -> String { defaults.string(forKey: key) ?? "" }
        let oidc = OIDCClient(
            config: try OIDCConfig(issuer: setting(SettingKey.issuer), clientID: setting(SettingKey.clientID)))
        let session = Session(issuer: BackgroundSafeIssuer(issuer: oidc))
        let client = APIClient(baseURL: try APIClient.parseBaseURL(setting(SettingKey.apiURL)), session: session)
        let store = try await openStore()
        let library = FitLibrary(client: client, store: store)
        let coachRuns = CoachRuns(client: client)
        let coach = CoachStore(client: client, library: library, runs: coachRuns)
        coach.onToolFinished = { [weak self] in self?.toolFinished($0) }
        let connection = Connection(
            oidc: oidc, session: session, client: client, library: library, coachRuns: coachRuns, coach: coach)
        self.connection = connection
        sessionEvents?.cancel()
        sessionEvents = Task { [weak self] in
            for await event in session.events where event == .expired { self?.state = .expired }
        }
        return connection
    }

    private func openStore() async throws -> FitStore {
        if let store { return store }
        // Not in Caches, which iOS empties when it likes, and not in backups.
        var directory = URL.applicationSupportDirectory.appending(path: "Cache", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        let opened = try await FitStore.open(at: directory.appending(path: "cache.store"))
        store = opened
        return opened
    }
}
