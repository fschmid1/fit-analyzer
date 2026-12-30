import FitAPI
import FitStore
import Foundation
import Observation
import Security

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
    /// The one of the running app. Background tasks and App Intents start
    /// without a scene, so it does not belong to the view tree.
    static let shared: AppModel = {
        let app = AppModel()
        app.features = makeFeatures(app)
        return app
    }()

    enum State {
        /// Also after a start that failed, see `startProblem`.
        case starting
        case signedOut
        case signedIn
        /// The provider ended the sign-in. What is cached stays readable.
        case expired
    }

    /// Everything built from one configuration.
    struct Connection {
        /// A new one for every account, but not when the same one signs in again.
        let id = UUID()
        let session: Session
        let client: APIClient
        let library: FitLibrary
        let coachRuns: CoachRuns
        let coach: CoachStore
        let exports: ExportedFiles
    }

    private(set) var router = Router()
    let probes: ProbeModel
    /// Files on their way to the server. Set before the start, too.
    @ObservationIgnored lazy var uploads = RideUploads(app: self)
    private(set) var highlights = ChartHighlights()
    private(set) var state = State.starting
    /// Why the last start failed although somebody may be signed in. The next
    /// one tries again.
    private(set) var startProblem: (any Error)?
    private(set) var connection: Connection?
    /// The username the server knows, once it has told.
    private(set) var account: String?
    /// Goes up with every sign-in, so that screens load again.
    private(set) var signIns = 0
    private(set) var unreadCheckins = 0
    /// Goes up when the profile or the zones changed, also when the coach did
    /// it, so that whatever depends on them loads again.
    private(set) var profileChanges = 0

    /// Goes up when the coach changed the plan, which the cached one does not
    /// have yet.
    @ObservationIgnored private(set) var planChanges = 0

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let tokenStorage: any TokenStorage
    @ObservationIgnored private let makeURLSession: () -> URLSession
    @ObservationIgnored private let openCache: () async throws -> FitStore
    @ObservationIgnored private let exportFolder: URL
    @ObservationIgnored private var store: FitStore?
    @ObservationIgnored private var sessionEvents: Task<Void, Never>?
    @ObservationIgnored private var isSigningOut = false
    @ObservationIgnored private var starting: Task<Void, Never>?
    /// Set once, before the start.
    @ObservationIgnored var features: [any AccountFeature] = []

    /// The parameters are for tests.
    init(
        defaults: UserDefaults = .standard, tokenStorage: any TokenStorage = KeychainTokenStorage(),
        makeURLSession: @escaping () -> URLSession = { APIClient.makeURLSession() },
        openCache: @escaping () async throws -> FitStore = AppModel.openCache,
        exportFolder: URL = ExportedFiles.defaultFolder
    ) {
        self.defaults = defaults
        probes = ProbeModel(defaults: defaults)
        self.tokenStorage = tokenStorage
        self.makeURLSession = makeURLSession
        self.openCache = openCache
        self.exportFolder = exportFolder
    }

    /// Picks up where the last launch ended. Whoever comes later waits for the
    /// same start: a scene, a background task and an intent can all ask. Does
    /// nothing once it is known whether somebody is signed in.
    func start() async {
        guard state == .starting else { return }
        let start = starting ?? Task {
            await performStart()
            starting = nil
        }
        starting = start
        await start.value
    }

    private func performStart() async {
        startProblem = nil
        account = defaults.string(forKey: SettingKey.account)
        let wasSignedIn = defaults.bool(forKey: SettingKey.wasSignedIn)
        do {
            let connection = try await connect()
            // An unreadable Keychain says nothing about the sign-in.
            let isSignedIn = (try? await connection.session.isSignedIn) ?? wasSignedIn
            state = isSignedIn ? .signedIn : wasSignedIn ? .expired : .signedOut
        } catch where mayBeSignedIn(error, wasSignedIn: wasSignedIn) {
            startProblem = error
        } catch {
            state = .signedOut
        }
        if state == .signedIn {
            defaults.set(true, forKey: SettingKey.wasSignedIn)
        }
    }

    /// Whether a start that failed with `error` says nothing about the sign-in.
    private func mayBeSignedIn(_ error: any Error, wasSignedIn: Bool) -> Bool {
        var hasTokens = false
        do {
            hasTokens = try tokenStorage.load() != nil
        } catch AuthError.keychain(status: errSecInteractionNotAllowed, detail: _) {
            // Before the first unlock the settings may be missing just as well.
            return true
        } catch {}
        switch error {
        // Only the sign-in screen can change that.
        case AuthError.invalidConfiguration, APIError.invalidConfiguration: return false
        default: return wasSignedIn || hasTokens
        }
    }

    /// Fetches the little that is shown outside the screens.
    func activate() async {
        uploads.loadLeftOver()
        await start()
        guard state == .signedIn, let connection else { return }
        if account == nil, let me = try? await connection.client.send(API.Me.get()),
            connection.id == self.connection?.id
        {
            setAccount(me.username)
        }
        await refreshUnreadCheckins()
        await updateFeatures(.active)
    }

    /// For the moments nobody looks at a screen, and at the end of `activate`.
    func updateFeatures(_ moment: UpdateMoment) async {
        guard state == .signedIn, !isSigningOut, let connection else { return }
        await withTaskGroup(of: Void.self) { group in
            for feature in features { group.addTask { await feature.update(connection, moment) } }
        }
    }

    /// Whether `connection` still is the one of the account that is signed in.
    /// No longer from the moment a sign-out begins.
    func isCurrent(_ connection: Connection) -> Bool { !isSigningOut && connection.id == self.connection?.id }

    /// For links from outside: another app, or a notification.
    func open(_ url: URL) {
        if uploads.open(url) { return }
        let link = DeepLink(url: url)
        probes.recordDeepLink(url, link)
        if let link { router.open(link) }
    }

    func profileChanged() { profileChanges += 1 }
    func planChanged() { planChanges += 1 }

    func refreshUnreadCheckins() async {
        guard let connection else { return }
        if let count = try? await connection.library.unreadCheckinCount() {
            showUnreadCheckins(count, from: connection.id)
        } else if let cached = await connection.library.cached(.checkins) {
            // Offline, what was known last.
            showUnreadCheckins(cached.value.unreadCount, from: connection.id)
        }
    }

    /// `connection` is the one that was asked. An answer for another account
    /// than the one signed in by now is dropped.
    func showUnreadCheckins(_ count: Int, from connection: UUID?) {
        if connection == self.connection?.id { unreadCheckins = count }
    }

    /// `authenticate` shows the login page and returns the callback URL.
    ///
    /// The same account goes on where it was when its sign-in ended. Another
    /// one starts as after a sign-out.
    func signIn(authenticate: (URL) async throws -> URL) async throws {
        // A start that ends later would replace the new connection and state.
        await start()
        if state == .starting, let startProblem { throw startProblem }
        let before = connection?.id
        let oidc = try makeOIDCClient()
        let received = try await oidc.signIn(authenticate: authenticate)
        // Asked with a session of its own: whatever still waits to be sent for
        // the last account must not get hold of the new tokens.
        let session = Session(issuer: BackgroundSafeIssuer(issuer: oidc), storage: InMemoryTokenStorage(received))
        var username: String?
        do {
            username = try await makeClient(session).send(API.Me.get()).username
        } catch where state == .signedOut && error as? APIError != .signedOut {
            // There is nothing here to give to the wrong account. `activate`
            // asks again.
        }
        // They were replaced if they had to be refreshed already.
        guard let tokens = try await session.tokens else { throw APIError.signedOut }
        guard before == connection?.id else { throw CancellationError() }

        if state != .signedOut, username == account, let connection {
            try await connection.session.signIn(with: tokens)
        } else {
            // Takes everything of the last account along. The Keychain is
            // written again below, so failing to clear it does not matter.
            if state != .signedOut { try? await signOut() }
            let connection = try await connect()
            // Signed out, the server may be another one by now.
            await wipe()
            try await connection.session.signIn(with: tokens)
            setAccount(username)
        }
        defaults.set(true, forKey: SettingKey.wasSignedIn)
        state = .signedIn
        signIns += 1
        await refreshUnreadCheckins()
        Task { await updateFeatures(.active) }
    }

    /// Forgets the account and everything of it: the cache, the open screens
    /// and chats, and the files it exported. The connection is given up with
    /// its session, so that what still runs for the account can neither send
    /// nor show anything later.
    func signOut() async throws {
        isSigningOut = true
        defer {
            isSigningOut = false
            sessionEvents?.cancel()
            connection?.coach.reset()
            connection?.exports.close()
            connection = nil
            setAccount(nil)
            defaults.set(false, forKey: SettingKey.wasSignedIn)
            unreadCheckins = 0
            router = Router()
            highlights = ChartHighlights()
            probes.forgetAccount()
            state = .signedOut
        }
        // First the session, so that no request can start after the wipe.
        let session = connection?.session
        do {
            try await session?.signOut()
        } catch {
            await wipe()
            throw error
        }
        await wipe()
    }

    private func wipe() async {
        await store?.wipe()
        for feature in features { await feature.forgetAccount() }
    }

    private func setAccount(_ username: String?) {
        account = username
        defaults.set(username, forKey: SettingKey.account)
    }

    private func connect() async throws -> Connection {
        let session = Session(issuer: BackgroundSafeIssuer(issuer: try makeOIDCClient()), storage: tokenStorage)
        let client = try makeClient(session)
        let store = try await openStore()
        let library = FitLibrary(client: client, store: store)
        let coachRuns = CoachRuns(client: client)
        let exports = ExportedFiles(folder: exportFolder)
        let coach = CoachStore(client: client, library: library, runs: coachRuns, exports: exports)
        coach.onToolFinished = { [weak self] in self?.toolFinished($0) }
        let connection = Connection(
            session: session, client: client, library: library, coachRuns: coachRuns, coach: coach, exports: exports)
        self.connection = connection
        sessionEvents?.cancel()
        sessionEvents = Task { [weak self] in
            for await event in session.events where event == .expired {
                // One that was on its way when the account changed is late.
                if connection.id == self?.connection?.id { self?.state = .expired }
            }
        }
        return connection
    }

    private func setting(_ key: String) -> String { defaults.string(forKey: key) ?? "" }

    private func makeOIDCClient() throws -> OIDCClient {
        OIDCClient(
            config: try OIDCConfig(issuer: setting(SettingKey.issuer), clientID: setting(SettingKey.clientID)),
            urlSession: makeURLSession())
    }

    private func makeClient(_ session: Session) throws -> APIClient {
        APIClient(
            baseURL: try APIClient.parseBaseURL(setting(SettingKey.apiURL)), session: session,
            urlSession: makeURLSession())
    }

    private func openStore() async throws -> FitStore {
        if let store { return store }
        let opened = try await openCache()
        store = opened
        return opened
    }

    nonisolated static func openCache() async throws -> FitStore {
        // Not in Caches, which iOS empties when it likes, and not in backups.
        var directory = URL.applicationSupportDirectory.appending(path: "Cache", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        let file = directory.appending(path: "cache.store")
        // `FitStore` replaces what it cannot open, but before the first unlock
        // nothing is wrong with it.
        do {
            try FileHandle(forReadingFrom: file).close()
        } catch where error.isNoSuchFile {}
        return try await FitStore.open(at: file)
    }
}
