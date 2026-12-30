import FitAPI
import FitCore
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

/// The app, signed in as "alex", with what a feature needs.
@MainActor
struct SignedInApp {
    let app: AppModel
    let server: ScriptedServer.Script

    init() async throws {
        let (url, server) = try ScriptedServer.open()
        self.server = server
        let defaults = try #require(UserDefaults(suiteName: UUID().uuidString))
        defaults.set("\(url)/issuer", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("\(url)", forKey: SettingKey.apiURL)
        defaults.set("alex", forKey: SettingKey.account)
        let tokens = TokenSet(accessToken: "alex", refreshToken: nil, expiresAt: .now + 3600)
        app = AppModel(
            defaults: defaults, tokenStorage: InMemoryTokenStorage(tokens), makeURLSession: ScriptedServer.makeURLSession,
            openCache: { try await FitStore.inMemory() }, exportFolder: temporaryFolder())
        await app.start()
    }

    func connection() throws -> AppModel.Connection { try #require(app.connection) }
}

@MainActor
struct WidgetFeatureTests {
    @MainActor private final class Shelf {
        var data: Data?
        var reloads = 0
        var isLocked = false

        var snapshot: WidgetSnapshot? { data.flatMap { try? JSONDecoder().decode(WidgetSnapshot.self, from: $0) } }
        var store: WidgetFeature.Store {
            struct Locked: Error {}
            return WidgetFeature.Store(
                read: { if self.isLocked { throw Locked() } else { self.data } }, write: { self.data = $0 },
                reloadWidgets: { self.reloads += 1 })
        }
    }

    private let signedIn: SignedInApp
    private let shelf = Shelf()
    private var server: ScriptedServer.Script { signedIn.server }
    private var app: AppModel { signedIn.app }

    init() async throws {
        signedIn = try await SignedInApp()
        app.features = [WidgetFeature(app, store: shelf.store)]
        answer(unread: 2)
        server["GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":2}"#)
    }

    private func answer(unread: Int, workout: String = "Threshold") {
        server["GET today"] = .json(
            200,
            """
            {"date":"2026-12-29","timezone":"Europe/Berlin","unreadCheckins":\(unread),
             "plan":{"status":"ready","tomorrow":[],"workouts":[{"id":"1","title":"\(workout)","sport":"Ride",
             "startTime":"17:00","durationMinutes":60,"target":null}]}}
            """)
    }

    private var requests: Int { server.keys.filter { $0 == "GET today" }.count }

    @Test func redrawsTheWidgetsOnlyForNews() async throws {
        await app.updateFeatures(.active)
        #expect(shelf.snapshot?.today?.unreadCheckins == 2)
        #expect(shelf.reloads == 1)
        await app.updateFeatures(.active)
        #expect(requests == 1)
        await app.updateFeatures(.background)
        #expect(requests == 2)
        #expect(shelf.reloads == 1)
        answer(unread: 3)
        await app.updateFeatures(.background)
        #expect(shelf.snapshot?.today?.unreadCheckins == 3)
        #expect(shelf.reloads == 2)
    }

    @Test func aReadCheckinShowsOnceTheAppIsLeft() async throws {
        await app.updateFeatures(.active)
        server["GET coach/checkins/unread-count"] = .json(200, #"{"unreadCount":1}"#)
        await app.refreshUnreadCheckins()
        await app.updateFeatures(.leaving)
        #expect(shelf.snapshot?.today?.unreadCheckins == 1)
        #expect(requests == 1)
    }

    @Test func aChangedPlanIsFetchedOnLeaving() async throws {
        await app.updateFeatures(.active)
        answer(unread: 2, workout: "Easy")
        app.planChanged()
        await app.updateFeatures(.leaving)
        #expect(shelf.snapshot?.today?.plan.workouts.map(\.title) == ["Easy"])

        // A plan the app loaded later than the summary may differ from it.
        server["GET plan"] = .json(200, #"{"connected":true,"workouts":[],"targets":[]}"#)
        _ = try await signedIn.connection().library.refreshPlan()
        answer(unread: 2, workout: "Long")
        await app.updateFeatures(.leaving)
        #expect(shelf.snapshot?.today?.plan.workouts.map(\.title) == ["Long"])
        #expect(requests == 3)
    }

    @Test func offlineTheWidgetsKeepWhatIsKnown() async throws {
        await app.updateFeatures(.active)
        let known = shelf.snapshot
        server["GET today"] = .offline
        await app.updateFeatures(.background)
        #expect(shelf.snapshot == known)
        #expect(shelf.reloads == 1)

        shelf.isLocked = true
        await app.updateFeatures(.background)
        #expect(shelf.snapshot == known)
    }

    @Test func signingOutLeavesNothing() async throws {
        await app.updateFeatures(.active)
        server["GET today"] = .held
        let late = Task { await app.updateFeatures(.background) }
        try await wait("It asks") { requests == 2 }
        try await app.signOut()
        let signedOut = try #require(shelf.snapshot)
        #expect(signedOut.today == nil)
        #expect(shelf.reloads == 2)
        answer(unread: 5)
        await late.value
        #expect(shelf.snapshot == signedOut)
    }

    /// Such as from a server that does not have the route yet.
    @Test func withoutAnAnswerItDoesNotSaySignedOut() async throws {
        shelf.data = try JSONEncoder().encode(WidgetSnapshot(today: nil, updatedAt: .now))
        server["GET today"] = .json(404, #"{"error":"Not found"}"#)
        await app.updateFeatures(.active)
        #expect(shelf.data == nil)
    }
}
