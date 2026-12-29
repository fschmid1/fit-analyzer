import Foundation
import OSLog
import SQLite3
import SwiftData

private let logger = Logger(subsystem: "app.fitanalyzer.ios", category: "cache")

/// The local cache. It only ever holds copies of what is on the server, so
/// anything unreadable is thrown away instead of repaired, and no failure here
/// reaches the user as more than a missing cached value.
@ModelActor
public actor FitStore {
    static let detailLimit = 50

    /// Counts the wipes. A write carries the epoch its request started in, so
    /// an answer for a signed-out account cannot land after the wipe.
    public private(set) var epoch = 0

    /// Opens the cache at `url`. A store that cannot be opened is deleted and
    /// created again; as a last resort the cache lives in memory.
    public static func open(at url: URL) async throws -> FitStore {
        // Off the caller's actor: a model context works on the queue it was
        // created on, which must not be the main one.
        try await Task.detached {
            do {
                return try FitStore(modelContainer: container(ModelConfiguration(url: url)))
            } catch {
                logger.error("Cache cannot be opened, creating a new one: \(error)")
            }
            deleteFiles(at: url)
            do {
                return try FitStore(modelContainer: container(ModelConfiguration(url: url)))
            } catch {
                logger.error("Cache cannot be created, keeping it in memory: \(error)")
                return try inMemoryStore()
            }
        }.value
    }

    public static func inMemory() async throws -> FitStore {
        try await Task.detached { try inMemoryStore() }.value
    }

    private static func inMemoryStore() throws -> FitStore {
        try FitStore(modelContainer: container(ModelConfiguration(isStoredInMemoryOnly: true)))
    }

    private static func container(_ configuration: ModelConfiguration) throws -> ModelContainer {
        try ModelContainer(for: CachedDocument.self, configurations: configuration)
    }

    private static func deleteFiles(at url: URL) {
        let directory = url.deletingLastPathComponent()
        let name = url.deletingPathExtension().lastPathComponent
        // SwiftData keeps externally stored payloads in a hidden sibling folder.
        let siblings = ["\(url.lastPathComponent)-shm", "\(url.lastPathComponent)-wal", ".\(name)_SUPPORT"]
        for file in [url] + siblings.map({ directory.appending(path: $0) }) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    public func value<Value>(for key: CacheKey<Value>) -> Cached<Value>? {
        guard let document = document(key.name) else { return nil }
        do {
            let value = try JSONDecoder().decode(Value.self, from: document.payload)
            // Only matters for pruning, so it is saved with the next write.
            document.usedAt = .now
            return Cached(value: value, updatedAt: document.updatedAt)
        } catch {
            logger.notice("Dropped \(key.name), which this version cannot read: \(error)")
            modelContext.delete(document)
            commit()
            return nil
        }
    }

    /// Stores what the server sent, unless the cache was wiped since `epoch`.
    public func save<Value>(_ value: Value, for key: CacheKey<Value>, epoch: Int) {
        guard epoch == self.epoch else { return }
        write(value, for: key, updatedAt: .now)
    }

    /// Changes a cached value in one step. Does nothing when there is none.
    public func update<Value>(_ key: CacheKey<Value>, epoch: Int, _ change: @Sendable (inout Value) -> Void) {
        guard epoch == self.epoch, let cached = value(for: key) else { return }
        var value = cached.value
        change(&value)
        write(value, for: key, updatedAt: cached.updatedAt)
    }

    public func remove<Value>(_ key: CacheKey<Value>) {
        guard let document = document(key.name) else { return }
        modelContext.delete(document)
        commit()
    }

    /// Forgets everything, for a sign-out.
    public func wipe() {
        epoch += 1
        do {
            // One by one: a batch delete leaves external payload files behind.
            for document in try modelContext.fetch(FetchDescriptor<CachedDocument>()) {
                modelContext.delete(document)
            }
        } catch {
            logger.error("Cache cannot be wiped: \(error)")
        }
        commit()
        for configuration in modelContainer.configurations where !configuration.isStoredInMemoryOnly {
            Self.eraseDeletedRows(at: configuration.url)
        }
    }

    /// SQLite leaves the bytes of deleted rows in the file and its log until it
    /// needs the space. This rewrites the file without them and empties the log.
    private static func eraseDeletedRows(at url: URL) {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        guard sqlite3_open_v2(url.path(percentEncoded: false), &database, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK,
            sqlite3_busy_timeout(database, 1000) == SQLITE_OK,
            sqlite3_exec(database, "VACUUM; PRAGMA wal_checkpoint(TRUNCATE);", nil, nil, nil) == SQLITE_OK
        else {
            logger.error("Deleted rows may still be in the cache file: \(String(cString: sqlite3_errmsg(database)))")
            return
        }
    }

    private func document(_ name: String) -> CachedDocument? {
        var descriptor = FetchDescriptor<CachedDocument>(predicate: #Predicate { $0.key == name })
        descriptor.fetchLimit = 1
        return try? modelContext.fetch(descriptor).first
    }

    private func write<Value>(_ value: Value, for key: CacheKey<Value>, updatedAt: Date) {
        let payload: Data
        do {
            payload = try JSONEncoder().encode(value)
        } catch {
            logger.error("Cannot encode \(key.name): \(error)")
            return
        }
        if let document = document(key.name) {
            document.payload = payload
            document.updatedAt = updatedAt
            document.usedAt = .now
        } else {
            modelContext.insert(
                CachedDocument(key: key.name, isDetail: key.isDetail, updatedAt: updatedAt, payload: payload))
            if key.isDetail { pruneDetails() }
        }
        commit()
    }

    private func pruneDetails() {
        var descriptor = FetchDescriptor<CachedDocument>(
            predicate: #Predicate { $0.isDetail }, sortBy: [SortDescriptor(\.usedAt, order: .reverse)])
        descriptor.propertiesToFetch = [\.usedAt]
        // Not a fetch offset, which miscounts changes that are not saved yet.
        for document in ((try? modelContext.fetch(descriptor)) ?? []).dropFirst(Self.detailLimit) {
            modelContext.delete(document)
        }
    }

    private func commit() {
        do {
            try modelContext.save()
        } catch {
            logger.error("Cache cannot be saved: \(error)")
            modelContext.rollback()
        }
    }
}
