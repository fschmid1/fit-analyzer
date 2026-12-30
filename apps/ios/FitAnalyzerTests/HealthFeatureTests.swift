import FitAPI
import FitHealth
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

/// The permission and the observers, without HealthKit.
@MainActor
private final class FakeAccess: HealthAccess {
    var isAvailable = true
    var refusal: (any Error)?
    private(set) var onChange: (@MainActor (HealthKind, (any Error)?, HealthDelivery) -> Void)?

    func request() async throws { if let refusal { throw refusal } }
    func startObserving(_ onChange: @escaping @MainActor (HealthKind, (any Error)?, HealthDelivery) -> Void) {
        self.onChange = onChange
    }
    func stopObserving() { onChange = nil }
}

/// The same weight every day, or nothing.
private struct FakeSource: HealthSource {
    var weight: Double?
    func changes(of kind: HealthKind, since anchor: Data?, from start: Date) async throws -> HealthChanges {
        HealthChanges(anchor: Data())
    }
    func sleep(in interval: DateInterval) async throws -> [SleepSample] { [] }
    func dailyValues(of kind: HealthKind, in interval: DateInterval, zone: TimeZone) async throws -> [String: Double] {
        guard kind == .weight, let weight, interval.contains(.now) else { return [:] }
        return [Date.now.formatted(Date.ISO8601FormatStyle(timeZone: zone).year().month().day()): weight]
    }
    func wristTemperatures(in interval: DateInterval) async throws -> [NightlyValue] { [] }
    func averageHeartRate(during intervals: [DateInterval]) async throws -> Double? { nil }
    func lowestHeartRate(in interval: DateInterval) async throws -> Double? { nil }
    func workouts(in interval: DateInterval) async throws -> [WorkoutSample] { [] }
}

@MainActor
struct HealthFeatureTests {
    private let app: AppModel
    private let server: ScriptedServer.Script
    private let defaults: UserDefaults
    private let access = FakeAccess()
    private let folder = temporaryFolder()

    private static let route = "POST health/sync"

    init() async throws {
        let (url, server) = try ScriptedServer.open()
        self.server = server
        defaults = try #require(UserDefaults(suiteName: UUID().uuidString))
        defaults.set("\(url)/issuer", forKey: SettingKey.issuer)
        defaults.set("client", forKey: SettingKey.clientID)
        defaults.set("\(url)", forKey: SettingKey.apiURL)
        defaults.set(true, forKey: SettingKey.wasSignedIn)
        let tokens = TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)
        app = AppModel(
            defaults: defaults, tokenStorage: InMemoryTokenStorage(tokens),
            makeURLSession: ScriptedServer.makeURLSession, openCache: { try await FitStore.inMemory() },
            exportFolder: temporaryFolder())
        server[Self.route] = .json(200, #"{"lastSyncAt":"2026-12-29T10:00:00Z","newestDate":"2026-12-29"}"#)
        await app.start()
    }

    private func makeFeature(weight: Double? = 70) -> HealthFeature {
        let feature = HealthFeature(
            app: app, defaults: defaults, access: access,
            engine: HealthSyncEngine(source: FakeSource(weight: weight), store: HealthSyncStore(folder: folder)))
        app.features = [feature]
        return feature
    }

    private func files() -> [String] { (try? FileManager.default.contentsOfDirectory(atPath: folder.path())) ?? [] }

    @Test func nothingHappensBeforeItIsConnected() async throws {
        let feature = makeFeature()
        feature.resume()
        await app.updateFeatures(.active)
        #expect(access.onChange == nil)
        #expect(server.keys.isEmpty)
    }

    @Test func connectingSendsAndIsRemembered() async throws {
        let feature = makeFeature()
        try await feature.connect(try #require(app.connection))
        #expect(feature.isOn)
        #expect(feature.problem == nil)
        #expect(feature.lastSync != nil)
        #expect(feature.newestDay == "2026-12-29")
        #expect(server.bodies(Self.route).count == 1)
        #expect(access.onChange != nil)

        access.stopObserving()
        let relaunched = makeFeature()
        relaunched.resume()
        #expect(relaunched.isOn)
        #expect(relaunched.newestDay == "2026-12-29")
        #expect(access.onChange != nil)
    }

    /// They ask for today beside the sync, so possibly before the upload is there.
    @Test func theWidgetsAskAgainOnceTheUploadArrived() async throws {
        server["GET today"] = .json(
            200,
            #"{"date":"2026-12-29","timezone":"Europe/Berlin","unreadCheckins":0,"plan":{"status":"ready","tomorrow":[],"workouts":[]}}"#)
        let feature = makeFeature()
        var shown: Data?
        app.features.append(
            WidgetFeature(app, store: .init(read: { shown }, write: { shown = $0 }, reloadWidgets: {})))
        let connection = try #require(app.connection)
        try await feature.connect(connection)
        #expect(server.keys == [Self.route, "GET today"])
        #expect(shown != nil)

        // Nothing new was sent.
        await feature.sync(connection)
        #expect(server.keys.filter { $0 == "GET today" }.count == 1)
    }

    @Test func aRefusedSheetChangesNothing() async throws {
        let feature = makeFeature()
        access.refusal = URLError(.unknown)
        await #expect(throws: URLError.self) { try await feature.connect(try #require(app.connection)) }
        #expect(!feature.isOn)
        #expect(server.keys.isEmpty)
    }

    @Test func saysWhyThereIsNothing() async throws {
        let empty = makeFeature(weight: nil)
        try await empty.connect(try #require(app.connection))
        #expect(empty.problem == .nothingFound)
        #expect(server.keys.isEmpty)

        let feature = makeFeature()
        server[Self.route] = .json(404, "404 Not Found")
        await app.updateFeatures(.background)
        guard case .failed(let message) = feature.problem else {
            Issue.record("No problem was shown")
            return
        }
        #expect(message.contains("too old"))
        server[Self.route] = .json(200, #"{"lastSyncAt":null,"newestDate":null}"#)
        await app.updateFeatures(.active)
        #expect(feature.problem == nil)
    }

    @Test func aDeliveryIsAlwaysFinished() async throws {
        let feature = makeFeature()
        try await feature.connect(try #require(app.connection))
        var finished = 0
        let onChange = try #require(access.onChange)
        onChange(.sleep, URLError(.unknown), HealthDelivery { finished += 1 })
        #expect(finished == 1)
        onChange(.sleep, nil, HealthDelivery { finished += 1 })
        onChange(.hrv, nil, HealthDelivery { finished += 1 })
        try await wait("Both are finished") { finished == 3 }
        try await app.signOut()
        // One that was on its way when the account left.
        onChange(.sleep, nil, HealthDelivery { finished += 1 })
        #expect(finished == 4)
    }

    @Test func signingOutLeavesNothing() async throws {
        let feature = makeFeature()
        try await feature.connect(try #require(app.connection))
        #expect(files().count == 1)
        server[Self.route] = .held
        let late = Task { await feature.sendEverythingAgain(try #require(app.connection)) }
        try await wait("The upload is on its way") { server.bodies(Self.route).count == 2 }

        try await app.signOut()
        server[Self.route] = .json(200, #"{"lastSyncAt":null,"newestDate":"2026-12-28"}"#)
        _ = await late.result
        #expect(!feature.isOn)
        #expect(!feature.isSyncing)
        #expect(feature.newestDay == nil)
        #expect(feature.lastSync == nil)
        #expect(access.onChange == nil)
        #expect(files().isEmpty)
        #expect(!makeFeature().isOn)
    }

    @Test func turningItOffKeepsThePlace() async throws {
        let feature = makeFeature()
        try await feature.connect(try #require(app.connection))
        await feature.turnOff()
        await app.updateFeatures(.active)
        #expect(server.bodies(Self.route).count == 1)
        #expect(access.onChange == nil)
        try await feature.connect(try #require(app.connection))
        // The day is known to the server already.
        #expect(server.bodies(Self.route).count == 1)
        #expect(feature.lastSync != nil)
    }
}
