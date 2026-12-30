import FitAPI
import FitCore
import FitStore
import Foundation
import OSLog
import WidgetKit

private let logger = Logger(subsystem: "app.fitanalyzer.ios", category: "widgets")

/// Leaves the widgets what they show. They only read it, so whatever is new in
/// the app has to be written here before the app is suspended.
@MainActor
final class WidgetFeature: AccountFeature {
    /// Where the snapshot goes. Tests use one of their own.
    struct Store {
        var read: @MainActor () throws -> Data? = { try SharedStore.read(widgetSnapshotKey) }
        var write: @MainActor (Data?) throws -> Void = { try SharedStore.write($0, for: widgetSnapshotKey) }
        var reloadWidgets: @MainActor () -> Void = { WidgetCenter.shared.reloadAllTimelines() }
    }

    private static let staleAfter: TimeInterval = 60

    private weak var app: AppModel?
    private let store: Store
    /// The last plan change the server was asked about.
    private var knownPlanChanges = 0

    init(_ app: AppModel, store: Store = Store()) {
        self.app = app
        self.store = store
    }

    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
        guard let app else { return }
        let library = connection.library
        if await needsServer(library, moment) {
            // First what is here: asking may take longer than iOS allows.
            if moment == .leaving { await leaveSnapshot(connection) }
            await refresh(connection, app)
        }
        await leaveSnapshot(connection)
    }

    /// The server has something new for today that did not come from here.
    func todayChanged(_ connection: AppModel.Connection) async {
        guard let app else { return }
        await refresh(connection, app)
        await leaveSnapshot(connection)
    }

    private func refresh(_ connection: AppModel.Connection, _ app: AppModel) async {
        let changes = app.planChanges
        do {
            _ = try await connection.library.refreshToday()
            knownPlanChanges = changes
        } catch {
            logger.notice("Today is not up to date: \(error)")
        }
    }

    func forgetAccount() async {
        knownPlanChanges = 0
        leave(WidgetSnapshot(today: nil, updatedAt: .now))
    }

    /// Leaving, there is only time for what the athlete just changed. The other
    /// changes are in the cache already.
    private func needsServer(_ library: FitLibrary, _ moment: UpdateMoment) async -> Bool {
        guard let app, let today = await library.cached(.today) else { return true }
        if app.planChanges != knownPlanChanges { return true }
        switch moment {
        case .active: return today.updatedAt < .now - Self.staleAfter
        case .background: return true
        case .leaving:
            guard let plan = await library.cached(.plan) else { return false }
            return plan.updatedAt > today.updatedAt
        }
    }

    private func leaveSnapshot(_ connection: AppModel.Connection) async {
        let today = await connection.library.cached(.today)
        guard app?.isCurrent(connection) == true else { return }
        // Signed in, but never got an answer: "signed out" would be wrong.
        leave(today.map { WidgetSnapshot(today: $0.value, updatedAt: $0.updatedAt) })
    }

    private func leave(_ snapshot: WidgetSnapshot?) {
        do {
            let stored = try store.read()
            let shown = stored.flatMap { try? JSONDecoder().decode(WidgetSnapshot.self, from: $0) }
            guard let snapshot = snapshot?.keepingPlan(of: shown) else {
                guard stored != nil else { return }
                try store.write(nil)
                return store.reloadWidgets()
            }
            guard snapshot.isWorthShowing(after: shown) else { return }
            try store.write(JSONEncoder().encode(snapshot))
            store.reloadWidgets()
        } catch {
            logger.error("Widgets keep what they have: \(error)")
        }
    }
}
