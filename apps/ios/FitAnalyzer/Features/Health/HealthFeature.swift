import FitAPI
import FitHealth
import Foundation
import HealthKit
import Observation
import UIKit

/// Keeps the server up to date with Apple Health, once the athlete turned it on.
@MainActor @Observable
final class HealthFeature: AccountFeature {
    enum Problem: Equatable {
        /// No data, or no permission. iOS does not tell which.
        case nothingFound
        case notAsked
        case failed(String)
    }

    /// What is remembered between launches, for one account.
    private struct Saved: Codable {
        var isOn = false
        var lastSync: Date?
        var newestDay: String?
    }

    private static let key = "healthSync"
    /// iOS allows about half a minute in the background.
    private static let backgroundSeconds = 25

    private var saved: Saved {
        didSet { defaults.set(try? JSONEncoder().encode(saved), forKey: Self.key) }
    }
    private(set) var problem: Problem?
    /// Of a long sync, such as the first one.
    private(set) var progress: HealthSyncEngine.Progress?
    private var syncs = 0

    var isOn: Bool { saved.isOn }
    var isSyncing: Bool { syncs > 0 }
    /// When the server last had everything.
    var lastSync: Date? { saved.lastSync }
    /// Newest day with sleep, resting heart rate or HRV on the server.
    var newestDay: String? { saved.newestDay }
    var isAvailable: Bool { access.isAvailable }

    @ObservationIgnored private weak var app: AppModel?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let access: any HealthAccess
    @ObservationIgnored private let engine: HealthSyncEngine
    @ObservationIgnored private var isWaking = false
    /// The server got values the widgets do not have yet.
    @ObservationIgnored private var hasUploaded = false

    init(app: AppModel, defaults: UserDefaults, access: any HealthAccess, engine: HealthSyncEngine) {
        self.app = app
        self.defaults = defaults
        self.access = access
        self.engine = engine
        saved = defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(Saved.self, from: $0) } ?? Saved()
    }

    convenience init(app: AppModel) {
        let store = HKHealthStore()
        self.init(
            app: app, defaults: .standard, access: PhoneHealthAccess(store: store),
            engine: HealthSyncEngine(
                source: HealthKitSource(store: store),
                store: HealthSyncStore(
                    folder: .applicationSupportDirectory.appending(path: "Health", directoryHint: .isDirectory))))
    }

    // MARK: - Account

    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
        // Leaving the app is too short for it, and new data wakes the app anyway.
        if moment != .leaving { await sync(connection) }
    }

    func forgetAccount() async {
        saved = Saved()
        problem = nil
        progress = nil
        hasUploaded = false
        for key in [LogKey.healthLastSync, LogKey.healthLastError] { defaults.removeObject(forKey: key) }
        access.stopObserving()
        await engine.reset()
    }

    // MARK: - Actions

    /// Has to be called while the app launches: iOS starts it for new data and
    /// expects the observers to be there.
    func resume() {
        // The probe of an earlier version also asked to be woken.
        let probeKey = "healthDeliveryEnabled"
        if isOn {
            observe()
        } else if defaults.bool(forKey: probeKey) {
            access.stopObserving()
        }
        defaults.removeObject(forKey: probeKey)
    }

    /// Asks for the permission, turns the sync on and sends what there is.
    func connect(_ connection: AppModel.Connection, onAnswer: () -> Void = {}) async throws {
        try await access.request()
        onAnswer()
        guard isCurrent(connection) else { return }
        saved.isOn = true
        problem = nil
        observe()
        await sync(connection)
    }

    func turnOff() async {
        saved.isOn = false
        problem = nil
        access.stopObserving()
        await engine.stop()
    }

    func sendEverythingAgain(_ connection: AppModel.Connection) async {
        await engine.startOver()
        await sync(connection)
    }

    func refreshStatus(_ connection: AppModel.Connection) async {
        guard let status = try? await connection.client.send(API.Health.syncStatus()) else { return }
        show(status, connection)
    }

    func sync(_ connection: AppModel.Connection) async {
        guard isOn, isCurrent(connection) else { return }
        syncs += 1
        let client = connection.client
        let outcome = await engine.sync { [weak self] progress in
            await self?.show(progress, connection)
        } upload: { [weak self] body in
            let status = try await Self.send(body, client)
            await self?.show(status, connection)
            await self?.noteUpload()
            return status
        }
        syncs -= 1
        if syncs == 0 { progress = nil }
        guard isOn, isCurrent(connection) else { return }
        finish(outcome)
        // The widgets may have asked before the server had the new values.
        if hasUploaded {
            hasUploaded = false
            await app?.feature(WidgetFeature.self)?.todayChanged(connection)
        }
    }

    // MARK: - Internal

    private func isCurrent(_ connection: AppModel.Connection) -> Bool { app?.isCurrent(connection) == true }

    nonisolated private static func send(_ body: HealthSyncBody, _ client: APIClient) async throws -> HealthSyncStatus {
        do {
            return try await client.send(API.Health.sync(body))
        } catch let error as APIError where error.status == 404 {
            throw ProbeError("The server is too old for Apple Health data. Update it, then sync again.")
        }
    }

    private func show(_ progress: HealthSyncEngine.Progress, _ connection: AppModel.Connection) {
        guard isCurrent(connection), isOn else { return }
        // A few days are done before anybody could read it.
        self.progress = progress.totalDays > 60 && progress.sentDays < progress.totalDays ? progress : nil
    }

    private func noteUpload() { hasUploaded = true }

    private func show(_ status: HealthSyncStatus, _ connection: AppModel.Connection) {
        if isCurrent(connection) { saved.newestDay = status.newestDate }
    }

    private func finish(_ outcome: HealthSyncEngine.Outcome) {
        switch outcome {
        case .done:
            problem = nil
            saved.lastSync = .now
        case .nothingFound: problem = .nothingFound
        case .notAsked: problem = .notAsked
        case .failed(let message):
            problem = .failed(message)
            log(message, LogKey.healthLastError)
        // Nothing is wrong: the next occasion goes on with it.
        case .locked, .interrupted: break
        }
        log(Self.summary(outcome), LogKey.healthLastSync)
    }

    private static func summary(_ outcome: HealthSyncEngine.Outcome) -> String {
        let place = UIApplication.shared.applicationState == .background ? "in the background" : "in the app"
        let result =
            switch outcome {
            case .done: "complete"
            case .nothingFound: "Apple Health gave nothing"
            case .locked: "the phone was locked"
            case .notAsked: "permission was not asked for"
            case .interrupted: "interrupted"
            case .failed: "failed"
            }
        return "\(result), \(place)"
    }

    private func log(_ text: String, _ key: String) { EventLog.record(text, key: key, defaults: defaults) }

    private func observe() {
        access.startObserving { [weak self] kind, error, delivery in
            guard let self else { return delivery.finish() }
            self.changed(kind, error, delivery)
        }
    }

    private func changed(_ kind: HealthKind, _ error: (any Error)?, _ delivery: HealthDelivery) {
        // Without the permission or while locked. It comes again.
        guard error == nil, isOn, let app else { return delivery.finish() }
        let isBackground = UIApplication.shared.applicationState == .background
        if isBackground { log("new \(kind.rawValue)", LogKey.healthLastWake) }
        let assertion = BackgroundAssertion(name: "Apple Health")
        let work = Task {
            await app.start()
            if isBackground, !isWaking {
                // One wake-up serves everything that waits for one.
                isWaking = true
                await app.updateFeatures(.background)
                isWaking = false
            } else if app.state == .signedIn, let connection = app.connection {
                await sync(connection)
            }
        }
        let limit = Task {
            try await Task.sleep(for: .seconds(Self.backgroundSeconds))
            // Not later, whatever the work does with its cancellation. In the
            // front there is time.
            if UIApplication.shared.applicationState == .background { work.cancel() }
            delivery.finish()
            assertion.end()
        }
        Task {
            await work.value
            limit.cancel()
            delivery.finish()
            assertion.end()
        }
    }
}

extension AppModel {
    /// Nil only in tests.
    var health: HealthFeature? { feature(HealthFeature.self) }
}
