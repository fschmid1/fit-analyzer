import CoreSpotlight
import FitCore
import FitStore
import OSLog
import SwiftUI

private let logger = Logger(subsystem: "app.fitanalyzer.ios", category: "spotlight")

/// Keeps the rides of the cached log in the search of iOS. It asks no server
/// and compares with what it indexed last, so that mostly nothing is to do.
@MainActor
final class SpotlightIndex: AccountFeature {
    /// In Application Support beside the cache.
    nonisolated static let defaultFile = URL.applicationSupportDirectory.appending(path: "spotlight.json")

    private let writer: Writer
    private var job: Task<Void, Never>?

    init(
        index: any SearchIndex = SystemSearchIndex(), file: URL = SpotlightIndex.defaultFile,
        limit: Duration = .seconds(10)
    ) {
        writer = Writer(index: index, file: file, limit: limit)
        job = Task { [writer] in await writer.finishClearing() }
    }

    /// For tests.
    func finishClearing() async { await job?.value }

    /// It asks nothing of the server, so every moment is a good one.
    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
        await update(connection, now: .now)
    }

    func update(_ connection: AppModel.Connection, now: Date) async {
        let previous = job
        let job = Task { [writer] in
            await previous?.value
            guard !Task.isCancelled, let log = await connection.library.cachedLog() else { return }
            await writer.write(log.value, now: now)
        }
        self.job = job
        await withTaskCancellationHandler {
            await job.value
        } onCancel: {
            job.cancel()
        }
    }

    /// Waits for the last job, which ends early, so that nothing it still
    /// writes comes after the index was emptied.
    func forgetAccount() async {
        job?.cancel()
        await job?.value
        job = nil
        await writer.clear()
    }

    /// The work, off the main thread. Only one call at a time, see above.
    private struct Writer: Sendable {
        /// What this app has put into the index.
        struct Known: Codable {
            /// The fingerprints by id. Every id that may be in the index is here;
            /// the fingerprint is empty while nobody knows what is there.
            var entries: [String: String]
            /// When everything was last indexed.
            var builtAt = Date.distantPast
            /// The account is gone, but maybe not its entries.
            var isForgotten = false
        }

        private static let chunk = 200
        /// iOS may lose an index and does not tell, so all of it is written
        /// again from time to time, which takes a moment for hundreds of rides.
        private static let rebuildAfter: TimeInterval = 7 * 86_400
        let index: any SearchIndex
        let file: URL
        /// For one call to the index.
        let limit: Duration

        /// Does what is left of the last sign-out.
        nonisolated func finishClearing() async {
            if load()?.isForgotten == true { await clear() }
        }

        nonisolated func write(_ log: TrainingLog, now: Date) async {
            do {
                var known = load() ?? Known(entries: [:])
                if !(0..<Self.rebuildAfter).contains(now.timeIntervalSince(known.builtAt)) {
                    known = Known(entries: known.entries.mapValues { _ in "" }, builtAt: now)
                }
                let wanted = [SearchEntry](log).map { (id: $0.id, fingerprint: $0.fingerprint, entry: $0) }
                let fingerprints = Dictionary(
                    wanted.map { ($0.id, $0.fingerprint) }, uniquingKeysWith: { _, last in last })
                let changes = IndexChanges(from: known.entries, to: wanted)
                if changes.isEmpty { return }

                try Task.checkCancellation()
                // First what may be there, so that no end in between loses an id.
                known.isForgotten = false
                for entry in changes.changed { known.entries[entry.id] = "" }
                try save(known)
                if !changes.deleted.isEmpty { try await call { try await $0.delete(changes.deleted) } }
                for start in stride(from: 0, to: changes.changed.count, by: Self.chunk) {
                    try Task.checkCancellation()
                    let chunk = Array(changes.changed[start..<min(start + Self.chunk, changes.changed.count)])
                    try await call { try await $0.add(chunk) }
                }
                try Task.checkCancellation()
                try save(Known(entries: fingerprints, builtAt: known.builtAt))
            } catch is CancellationError {
            } catch {
                // The next update does the rest.
                logger.error("The search index is not up to date: \(error)")
            }
        }

        nonisolated func clear() async {
            guard let known = load() else { return }
            // Without the texts. The next launch goes on when this fails.
            try? save(Known(entries: known.entries.mapValues { _ in "" }, isForgotten: true))
            let ids = known.entries.keys.sorted()
            do {
                if !ids.isEmpty { try await call { try await $0.delete(ids) } }
                try FileManager.default.removeItem(at: file)
            } catch {
                logger.error("The search index may not be empty, the next launch tries again: \(error)")
            }
        }

        private func load() -> Known? {
            (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Known.self, from: $0) }
        }

        private func save(_ known: Known) throws { try JSONEncoder().encode(known).write(to: file, options: .atomic) }

        private nonisolated func call<Value: Sendable>(
            _ work: @escaping @Sendable (any SearchIndex) async throws -> Value
        ) async throws -> Value {
            // Not cancelled with the caller, who must know that it is over.
            let task = Task { [index, limit] in try await answering(within: limit) { try await work(index) } }
            return try await task.value
        }
    }
}

extension View {
    /// Opens the ride of a search result, also when that launched the app.
    func opensSearchResults(_ app: AppModel) -> some View {
        onContinueUserActivity(CSSearchableItemActionType) { activity in
            guard let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
                let link = DeepLink(route: "/activity/\(id)")
            else { return }
            app.router.open(link)
        }
    }
}
