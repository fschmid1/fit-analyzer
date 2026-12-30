import FitAPI
import FitStore
import Foundation
import Security
import Testing

@testable import FitAnalyzer

/// The app with a server where "alex" and "sam" have accounts. The name is also
/// their access token.
@MainActor
struct AppModelTests {
    private let app: AppModel
    private let server: ScriptedServer.Script
    private let exportFolder = temporaryFolder()

    init() async throws {
        let (url, server) = try ScriptedServer.open()
        self.server = server
        let defaults = try #require(UserDefaults(suiteName: UUID().uuidString))
        defaults.set("\(url)/issuer", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("\(url)", forKey: SettingKey.apiURL)
        app = AppModel(
            defaults: defaults, tokenStorage: InMemoryTokenStorage(), makeURLSession: ScriptedServer.makeURLSession,
            openCache: { try await FitStore.inMemory() }, exportFolder: exportFolder)
        server["GET issuer/.well-known/openid-configuration"] = .json(
            200, #"{"authorization_endpoint":"\#(url)/authorize","token_endpoint":"\#(url)/token"}"#)
        for name in ["alex", "sam"] {
            server["\(name) GET me"] = .json(200, #"{"username":"\#(name)","email":"a@example.com","name":"\#(name)"}"#)
        }
        server["GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":0}"#)
        server["alex GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":3}"#)
        server["GET activities"] = .json(200, #"{"activities":[]}"#)
        await app.start()
    }

    private func signIn(_ name: String) async throws {
        server["POST token"] = .json(
            200, #"{"access_token":"\#(name)","refresh_token":"\#(name)-refresh","expires_in":3600}"#)
        try await app.signIn { url in
            let state = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }
            return try #require(URL(string: "\(OIDCClient.redirectURI)?code=c&state=\(state?.value ?? "")"))
        }
    }

    /// The provider ends the sign-in.
    private func expire() async throws {
        server["POST token"] = .json(400, #"{"error":"invalid_grant"}"#)
        await #expect(throws: APIError.signedOut) { try await connection().session.refresh(replacing: nil) }
        try await wait("The sign-in ends") { app.state == .expired }
    }

    private func connection() throws -> AppModel.Connection { try #require(app.connection) }

    private func exportedFiles() -> [String] {
        (try? FileManager.default.subpathsOfDirectory(atPath: exportFolder.path())) ?? []
    }

    /// Leaves something of the account everywhere the app remembers it.
    private func leaveTraces() async throws -> ExportedFile {
        app.router.push(.activity("ride"))
        app.router.open(.plan(date: "2026-12-29"))
        app.router.chatDraft = "To discuss"
        app.highlights.add(ChartHighlight(activityId: "ride", startSeconds: 0, endSeconds: 60))
        app.probes.record(.api, passed: true, text: "Signed in to the server as alex")
        app.probes.record(.widget, passed: true, text: "Wrote 1")
        let coach = try connection().coach
        coach.chat("draft").composer.text = "Unsent"
        server["POST chat"] = .run([#"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"Ride"}"#], finished: false)
        coach.chat("running").composer.text = "How?"
        coach.chat("running").send()
        try await wait("The reply starts") { coach.chat("running").reply?.text == "Ride" }
        _ = try await connection().library.refreshActivities()
        return try connection().exports.write(Data(), name: "Chat.md")
    }

    private final class RecordingFeature: AccountFeature {
        private(set) var log: [String] = []
        var isCurrent: () -> Bool = { false }

        func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async { log.append("\(moment)") }
        func forgetAccount() async { log.append(isCurrent() ? "forgets too late" : "forget") }
    }

    @Test func featuresFollowTheAccount() async throws {
        let feature = RecordingFeature()
        app.features = [feature]
        await app.updateFeatures(.background)
        #expect(feature.log.isEmpty)

        try await signIn("alex")
        try await wait("The feature starts") { feature.log == ["forget", "active"] }
        let connection = try connection()
        feature.isCurrent = { [app] in app.isCurrent(connection) }
        #expect(app.isCurrent(connection))

        // The same account goes on, another one starts anew.
        try await expire()
        await app.updateFeatures(.background)
        try await signIn("alex")
        try await wait("It goes on") { feature.log == ["forget", "active", "active"] }
        try await signIn("sam")
        try await wait("It starts anew") { feature.log == ["forget", "active", "active", "forget", "forget", "active"] }
        #expect(!app.isCurrent(connection))
    }

    @Test func anotherAccountFindsNothingOfTheLast() async throws {
        try await signIn("alex")
        #expect(app.unreadCheckins == 3)
        let file = try await leaveTraces()
        let last = try connection()
        try await expire()

        try await signIn("sam")
        #expect(app.state == .signedIn)
        #expect(app.account == "sam")
        // The screens hang on it.
        #expect(try connection().id != last.id)
        #expect(app.router.tab == .activities)
        #expect(app.router.planDate == nil)
        #expect(app.router.chatDraft == nil)
        #expect(AppTab.allCases.allSatisfy { app.router[path: $0].isEmpty })
        #expect(app.highlights.highlights(of: "ride").isEmpty)
        #expect(app.unreadCheckins == 0)
        #expect(app.probes.results[.api] == nil)
        #expect(app.probes.results[.widget] != nil)
        #expect(try connection().coach.chat("draft").composer.isEmpty)
        #expect(try !connection().coach.chat("running").isRunning)
        #expect(!last.coach.chat("running").isRunning)
        #expect(try await connection().library.cached(.activities) == nil)
        #expect(!FileManager.default.fileExists(atPath: file.url.path()))
        #expect(exportedFiles().isEmpty)
    }

    @Test func theSameAccountGoesOnWhereItWas() async throws {
        try await signIn("alex")
        let file = try await leaveTraces()
        let last = try connection()
        let router = app.router
        try await expire()

        try await signIn("alex")
        #expect(app.state == .signedIn)
        #expect(try connection().id == last.id)
        #expect(app.router === router)
        #expect(app.router.tab == .plan)
        #expect(app.router.chatDraft == "To discuss")
        #expect(app.router[path: .activities] == [.activity("ride")])
        #expect(app.highlights.highlights(of: "ride").count == 1)
        #expect(try connection().coach.chat("draft").composer.text == "Unsent")
        #expect(try connection().coach.chat("running").isRunning)
        #expect(try await connection().library.cached(.activities) != nil)
        #expect(FileManager.default.fileExists(atPath: file.url.path()))
        // And it can ask the server again.
        _ = try await connection().library.refreshActivities()
        try await app.signOut()
    }

    @Test func whatStillRunsForTheLastAccountReachesNothingOfTheNext() async throws {
        try await signIn("alex")
        let last = try connection()
        for key in ["GET activities", "GET coach/checkins/unread-count", "PATCH me/settings"] {
            server["alex \(key)"] = .held
        }
        let list = Task { try await last.library.refreshActivities() }
        let count = Task { await app.refreshUnreadCheckins() }
        // The second one waits for the first and would be sent with whatever
        // token there is by then.
        let favorites = ["a", "b"].map { model in Task { try await last.coach.toggleFavorite(model) } }
        try await wait("They are on their way") {
            server.keys(of: "alex").contains("GET activities") && server.keys(of: "alex").contains("PATCH me/settings")
                && server.keys(of: "alex").filter { $0.hasSuffix("unread-count") }.count == 2
        }
        try await expire()
        try await signIn("sam")

        server["alex GET activities"] = .json(200, #"{"activities":[]}"#)
        server["alex GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":7}"#)
        server["alex PATCH me/settings"] = .json(200, "{}")
        _ = await list.result
        await count.value
        for favorite in favorites { _ = await favorite.result }
        await #expect(throws: APIError.signedOut) { try await last.library.refreshActivities() }

        #expect(try await connection().library.cached(.activities) == nil)
        #expect(app.unreadCheckins == 0)
        #expect(try connection().coach.favorites.isEmpty)
        #expect(Set(server.keys(of: "sam")) == ["GET me", "GET coach/checkins/unread-count"])
        #expect(throws: CancellationError.self) { try last.exports.write(Data(), name: "Late.md") }
        #expect(exportedFiles().isEmpty)
    }

    @Test func anAccountNobodyCouldNameChangesNothing() async throws {
        try await signIn("alex")
        let file = try await leaveTraces()
        try await expire()

        server["sam GET me"] = .json(502, "bad gateway")
        await #expect(throws: APIError.self) { try await signIn("sam") }
        #expect(app.state == .expired)
        #expect(app.account == "alex")
        #expect(app.router.tab == .plan)
        #expect(try connection().coach.chat("draft").composer.text == "Unsent")
        #expect(FileManager.default.fileExists(atPath: file.url.path()))
        await #expect(throws: APIError.signedOut) { try await connection().library.refreshActivities() }
        try await app.signOut()
    }

    @Test func signingOutDeletesTheExports() async throws {
        try await signIn("alex")
        _ = try await leaveTraces()
        #expect(exportedFiles().contains { $0.hasSuffix("Chat.md") })
        try await app.signOut()
        #expect(exportedFiles().isEmpty)
        #expect(app.router.chatDraft == nil)
        #expect(app.highlights.highlights(of: "ride").isEmpty)
    }

    @Test func aLinkFromBeforeTheSignInIsStillThePlaceAfterwards() async throws {
        app.router.open(.checkin("1"))
        try await signIn("alex")
        #expect(app.router[path: .inbox] == [.checkin("1")])
    }
}

/// What a start does when the phone cannot be read, as before the first unlock.
@MainActor
struct StartTests {
    /// A cache that fails, or keeps everyone waiting.
    @MainActor
    private final class Cache {
        var fails = false
        var isHeld = false
        private(set) var opened = 0

        func open() async throws -> FitStore {
            opened += 1
            while isHeld { try await Task.sleep(for: .milliseconds(5)) }
            if fails { throw CocoaError(.fileReadNoPermission) }
            return try await FitStore.inMemory()
        }
    }

    /// The Keychain of a phone that was not unlocked since it started.
    private struct LockedStorage: TokenStorage {
        func load() throws -> TokenSet? {
            throw AuthError.keychain(status: errSecInteractionNotAllowed, detail: "locked")
        }
        func save(_ tokens: TokenSet) throws {}
        func delete() throws {}
    }

    private let cache = Cache()
    private let defaults = UserDefaults(suiteName: UUID().uuidString)!
    private let tokens = InMemoryTokenStorage()

    private func makeApp(signedIn: Bool, storage: (any TokenStorage)? = nil) -> AppModel {
        defaults.set("https://issuer.test", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("https://api.test", forKey: SettingKey.apiURL)
        defaults.set(signedIn, forKey: SettingKey.wasSignedIn)
        if signedIn { tokens.save(TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)) }
        return AppModel(
            defaults: defaults, tokenStorage: storage ?? tokens, makeURLSession: ScriptedServer.makeURLSession,
            openCache: { [cache] in try await cache.open() }, exportFolder: temporaryFolder())
    }

    @Test func aFailedStartIsTriedAgain() async throws {
        let app = makeApp(signedIn: true)
        cache.fails = true
        await app.start()
        #expect(app.state == .starting)
        #expect(app.startProblem != nil)
        #expect(app.connection == nil)
        #expect(defaults.bool(forKey: SettingKey.wasSignedIn))
        #expect(tokens.load() != nil)
        await #expect(throws: IntentProblem.self) { try await app.connectionForIntent() }
        // Signing in would take everything of the account along.
        await #expect(throws: CocoaError.self) { try await app.signIn { $0 } }
        #expect(defaults.bool(forKey: SettingKey.wasSignedIn))

        cache.fails = false
        await app.start()
        #expect(app.state == .signedIn)
        #expect(app.startProblem == nil)
        let connection = try #require(app.connection)
        let opened = cache.opened
        await app.start()
        #expect(app.connection?.id == connection.id)
        #expect(cache.opened == opened)
    }

    @Test func whoeverAsksAtOnceSharesOneStart() async throws {
        let app = makeApp(signedIn: true)
        cache.fails = true
        for count in 1...2 {
            async let one: Void = app.start()
            async let two: Void = app.start()
            async let three: Void = app.start()
            _ = await (one, two, three)
            #expect(cache.opened == count)
            cache.fails = false
        }
        #expect(app.state == .signedIn)
    }

    @Test func whoeverNeverSignedInCanSignIn() async {
        let app = makeApp(signedIn: false)
        cache.fails = true
        await app.start()
        #expect(app.state == .signedOut)
    }

    @Test func withoutAConfigurationTheSignInScreenAsksForIt() async {
        for key in [SettingKey.issuer, SettingKey.apiURL] {
            let app = makeApp(signedIn: true)
            defaults.removeObject(forKey: key)
            await app.start()
            #expect(app.state == .signedOut)
        }
    }

    @Test func beforeTheFirstUnlockMissingSettingsSayNothing() async {
        let app = makeApp(signedIn: false, storage: LockedStorage())
        defaults.removeObject(forKey: SettingKey.issuer)
        await app.start()
        #expect(app.state == .starting)
        #expect(app.startProblem != nil)
    }

    @Test func aLateStartDoesNotReplaceASignIn() async throws {
        let test = try TestApp(openCache: { [cache] in try await cache.open() })
        cache.isHeld = true
        let start = Task { await test.app.start() }
        try await wait("The start waits") { cache.opened == 1 }
        let signIn = Task { try await test.signIn("alex") }
        try await Task.sleep(for: .milliseconds(50))
        cache.isHeld = false
        try await signIn.value
        await start.value
        await test.app.start()
        #expect(test.app.state == .signedIn)
        #expect(test.app.account == "alex")
        #expect(try await test.connection().session.isSignedIn)
    }
}
