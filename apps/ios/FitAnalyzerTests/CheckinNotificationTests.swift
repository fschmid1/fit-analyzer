import FitAPI
import FitCore
import FitStore
import Foundation
import Testing
import UserNotifications

@testable import FitAnalyzer

@MainActor
struct CheckinNotificationTests {
    private final class Centre: NotificationCentre {
        var status = UNAuthorizationStatus.authorized
        var shown: [String: Date?] = [:]
        var log: [String] = []
        var badge = -1
        var fails = false

        func permission() async -> UNAuthorizationStatus { status }
        func askPermission() async { log.append("ask") }
        func show(_ notice: CheckinNotice, at date: Date?) async throws {
            if fails { throw URLError(.unknown) }
            log.append(notice.checkinId)
            shown[notice.checkinId] = .some(date)
        }
        func shownCheckins() async -> [String] { Array(shown.keys) }
        func remove(_ checkinIds: [String]) { for id in checkinIds { shown[id] = nil } }
        func removeAll() { shown = [:] }
        func setBadge(_ count: Int) async { badge = count }
    }

    private let app: AppModel
    private let server: ScriptedServer.Script
    private let defaults: UserDefaults
    private let centre = Centre()
    private let noon = try! Date("2026-12-29T12:00:00Z", strategy: .iso8601)

    init() async throws {
        let (url, server) = try ScriptedServer.open()
        self.server = server
        defaults = try #require(UserDefaults(suiteName: UUID().uuidString))
        defaults.set("\(url)/issuer", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("\(url)", forKey: SettingKey.apiURL)
        app = AppModel(
            defaults: defaults,
            tokenStorage: InMemoryTokenStorage(
                TokenSet(accessToken: "alex", refreshToken: nil, expiresAt: .now + 3600)),
            makeURLSession: ScriptedServer.makeURLSession, openCache: { try await FitStore.inMemory() },
            exportFolder: temporaryFolder())
        await app.start()
    }

    /// The feature as after a launch.
    private func launch(at time: Date? = nil) -> CheckinNotifications {
        let feature = CheckinNotifications(app, centre: centre, defaults: defaults, now: { [noon] in time ?? noon })
        app.features = [feature]
        return feature
    }

    private func answer(_ checkins: [(id: String, time: String, push: String, status: String)]) {
        let list = checkins.map {
            #"{"id":"\#($0.id)","kind":"ride_debrief","title":"T","body":"B","toolCalls":[],"subject":{"type":"date","date":"2026-12-29"},"#
                + #""status":"\#($0.status)","pushStatus":"\#($0.push)","createdAt":"2026-12-29T\#($0.time):00.000Z","localDate":"2026-12-29"}"#
        }
        let unread = checkins.count { $0.status == "unread" }
        server["GET coach/checkins"] = .json(
            200, #"{"checkins":[\#(list.joined(separator: ","))],"unreadCount":\#(unread),"timezone":"Europe/Berlin"}"#)
    }

    @Test func announcesOnceAlsoAfterALaunch() async throws {
        let feature = launch()
        await feature.turn(on: true)
        answer([("new", "12:30", "none", "unread"), ("busy", "12:20", "pending", "unread"), ("old", "11:00", "none", "unread")])
        await app.updateFeatures(.background)
        #expect(centre.log == ["ask", "new"])
        #expect(centre.badge == 3 && app.unreadCheckins == 3)

        _ = launch()
        answer([("new", "12:30", "none", "unread"), ("busy", "12:20", "error", "unread")])
        await app.updateFeatures(.active)
        await app.updateFeatures(.background)
        #expect(centre.log == ["ask", "new", "busy"])
    }

    @Test func tappingLeadsToTheCheckinAlsoBeforeTheStart() throws {
        let checkin = CoachCheckin(
            id: "a1b2-c3", kind: .readiness, title: "T", body: "B", toolCalls: [], subject: .date("2026-12-29"),
            status: .unread, pushStatus: .none, createdAt: Timestamp(noon), localDate: "2026-12-29")
        let link = try #require(SystemNotifications.link(of: SystemNotifications.content(CheckinNotice(checkin))))
        let starting = AppModel(defaults: defaults, tokenStorage: InMemoryTokenStorage())
        #expect(starting.state == .starting)
        starting.open(link)
        #expect(starting.router.isShowing(checkin: "a1b2-c3"))
        #expect(SystemNotifications.link(of: UNMutableNotificationContent()) == nil)
    }

    @Test func overlappingRunsAnnounceOnce() async throws {
        await launch().turn(on: true)
        answer([("new", "12:30", "none", "unread")])
        async let one: Void = app.updateFeatures(.background)
        async let two: Void = app.updateFeatures(.active)
        _ = await (one, two)
        #expect(centre.log == ["ask", "new"])
    }

    @Test func waitsForTheEndOfQuietHours() async throws {
        await launch().turn(on: true)
        answer([("late", "22:10", "error", "unread")])
        // The settings cannot be read, so the server's first ones apply.
        _ = launch(at: try Date("2026-12-29T22:15:00Z", strategy: .iso8601))
        await app.updateFeatures(.background)
        #expect(centre.shown["late"] == .some(try Date("2026-12-30T06:00:00Z", strategy: .iso8601)))
    }

    @Test func takesBackWhatWasReadAndFollowsTheCount() async throws {
        await launch().turn(on: true)
        answer([("a", "12:30", "none", "unread"), ("b", "12:40", "none", "unread")])
        await app.updateFeatures(.background)
        #expect(Set(centre.shown.keys) == ["a", "b"])

        // Read in the app.
        let read = #"{"id":"a","kind":"ride_debrief","title":"T","body":"B","toolCalls":[],"subject":{"type":"date","date":"2026-12-29"},"status":"read","pushStatus":"none","createdAt":"2026-12-29T12:30:00.000Z","localDate":"2026-12-29"}"#
        server["POST coach/checkins/a/read"] = .json(200, #"{"checkin":\#(read)}"#)
        server["GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":1}"#)
        try await #require(app.connection).library.markCheckinRead("a")
        await app.refreshUnreadCheckins()
        try await wait("The badge follows") { centre.badge == 1 && Set(centre.shown.keys) == ["b"] }

        // Dismissed somewhere else.
        answer([])
        await app.updateFeatures(.background)
        #expect(centre.shown.isEmpty && centre.badge == 0)
    }

    @Test func whatIsBlockedOrFailsIsNotLostOrCaughtUp() async throws {
        let feature = launch()
        centre.status = .denied
        await feature.turn(on: true)
        #expect(feature.isBlocked)
        answer([("new", "12:30", "none", "unread")])
        await app.updateFeatures(.background)
        #expect(centre.shown.isEmpty)

        centre.status = .authorized
        centre.fails = true
        await app.updateFeatures(.background)
        centre.fails = false
        await app.updateFeatures(.background)
        #expect(Array(centre.shown.keys) == ["new"])
    }

    @Test func asksAgainWhenTheQuestionGotLost() async throws {
        centre.status = .notDetermined
        let feature = launch()
        await feature.turn(on: true)
        answer([])
        await app.updateFeatures(.background)
        #expect(centre.log == ["ask"])
        await app.updateFeatures(.active)
        #expect(centre.log == ["ask", "ask"])
    }

    @Test func signingOutLeavesNothing() async throws {
        await launch().turn(on: true)
        answer([("a", "12:30", "none", "unread")])
        await app.updateFeatures(.background)
        try await app.signOut()
        #expect(centre.shown.isEmpty && centre.badge == 0)
        #expect(defaults.data(forKey: "announcedCheckins") == nil)
        await app.updateFeatures(.background)
        #expect(centre.shown.isEmpty)
        // The switch belongs to the phone.
        #expect(launch().isOn)
    }

    @Test func switchedOffItShowsNothing() async throws {
        let feature = launch()
        await feature.turn(on: true)
        answer([("a", "12:30", "none", "unread")])
        await app.updateFeatures(.background)
        await feature.turn(on: false)
        await app.updateFeatures(.background)
        #expect(centre.shown.isEmpty && centre.badge == 0)
    }
}

@MainActor
struct BackgroundRefreshTests {
    private final class Time: BackgroundTime {
        var expire: () -> Void = {}
        var completed: [Bool] = []
        func onExpiration(_ action: @escaping @MainActor () -> Void) { expire = action }
        func complete(success: Bool) { completed.append(success) }
    }

    private final class Slow: AccountFeature {
        var release: CheckedContinuation<Void, Never>?
        func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
            await withCheckedContinuation { release = $0 }
        }
        func forgetAccount() async {}
    }

    private let defaults = UserDefaults(suiteName: UUID().uuidString)!

    private func makeApp(
        signedIn: Bool, openCache: @escaping () async throws -> FitStore = { try await FitStore.inMemory() }
    ) throws -> AppModel {
        defaults.set("https://issuer.test", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("https://api.test", forKey: SettingKey.apiURL)
        let tokens = TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)
        return AppModel(
            defaults: defaults, tokenStorage: signedIn ? InMemoryTokenStorage(tokens) : InMemoryTokenStorage(),
            makeURLSession: ScriptedServer.makeURLSession, openCache: openCache, exportFolder: temporaryFolder())
    }

    private var lastRun: String { defaults.string(forKey: LogKey.refreshLastRun) ?? "" }

    @Test func startsTheAppAndCompletes() async throws {
        for signedIn in [true, false] {
            let time = Time()
            var cancelled = 0
            defaults.set(signedIn, forKey: SettingKey.wasSignedIn)
            let app = try makeApp(signedIn: signedIn)
            await BackgroundRefresh.run(time, of: app, defaults: defaults, cancelNext: { cancelled += 1 }).value
            #expect(time.completed == [true])
            #expect(cancelled == (signedIn ? 0 : 1))
            #expect(lastRun.contains(signedIn ? "finished after" : "not signed in"))
        }
    }

    @Test func aStartThatFailsKeepsTheNextRun() async throws {
        let time = Time()
        defaults.set(true, forKey: SettingKey.wasSignedIn)
        let app = try makeApp(signedIn: true, openCache: { throw CocoaError(.fileReadNoPermission) })
        var cancelled = 0
        await BackgroundRefresh.run(time, of: app, defaults: defaults, cancelNext: { cancelled += 1 }).value
        #expect(cancelled == 0)
        #expect(time.completed == [false])
        #expect(app.state == .starting)
        #expect(lastRun.contains("could not start"))
    }

    @Test func completesOnceWhenTheTimeIsTakenBack() async throws {
        let (time, slow, app) = (Time(), Slow(), try makeApp(signedIn: true))
        app.features = [slow]
        let run = BackgroundRefresh.run(time, of: app, defaults: defaults)
        try await wait("The work starts") { slow.release != nil }
        time.expire()
        #expect(time.completed == [false])
        #expect(lastRun.contains("iOS ended the time"))
        slow.release?.resume()
        await run.value
        #expect(time.completed == [false])
        #expect(lastRun.contains("iOS ended the time"))
    }
}
