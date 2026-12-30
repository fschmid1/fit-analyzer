import FitCore
import Foundation

/// A .fit file on its way to the server.
struct WaitingRide: Codable, Identifiable, Equatable {
    enum State: Codable, Equatable {
        /// Not tried yet.
        case waiting
        /// Written down before the first byte leaves. Found again after a
        /// launch, nobody knows how it ended.
        case sending
        /// It certainly did not arrive; the reason why.
        case notSent(String)
        /// It may be stored.
        case unknown
    }

    let id: UUID
    /// As the athlete knows the file.
    let name: String
    let addedAt: Date
    /// Whether it belongs to the account that is signed in. A file that was
    /// opened while nobody was belongs to no one until the athlete says so.
    var isClaimed: Bool
    var state = State.waiting
}

/// The files that wait, each in a folder of its own beside what is known about
/// it. They are on disk so that nothing is lost when iOS ends the app.
struct WaitingRides: Sendable {
    /// Not in Caches, which iOS empties when it likes.
    static let defaultFolder = URL.applicationSupportDirectory.appending(path: "Uploads", directoryHint: .isDirectory)

    let folder: URL

    /// Takes a copy of a file. Throws `FitFile.Problem` for one that is no ride.
    nonisolated func add(_ id: UUID, copyOf url: URL, isClaimed: Bool) async throws -> WaitingRide {
        // Files outside the app are only readable in between.
        let isScoped = url.startAccessingSecurityScopedResource()
        defer {
            if isScoped { url.stopAccessingSecurityScopedResource() }
            Self.deleteInboxCopy(url)
        }
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        let reader = try FileHandle(forReadingFrom: url)
        let start = try reader.read(upToCount: FitFile.headerBytes) ?? Data()
        try? reader.close()
        try FitFile.check(start: start, size: size)

        let ride = WaitingRide(id: id, name: url.lastPathComponent, addedAt: .now, isClaimed: isClaimed)
        do {
            try FileManager.default.createDirectory(at: directory(ride.id), withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var folder = folder
            try folder.setResourceValues(values)
            try FileManager.default.copyItem(at: url, to: file(ride.id))
            try save(ride)
        } catch {
            delete(ride.id)
            throw error
        }
        return ride
    }

    func save(_ ride: WaitingRide) throws {
        try JSONEncoder().encode(ride).write(to: directory(ride.id).appending(path: "ride.json"), options: .atomic)
    }

    nonisolated func data(_ id: UUID) async throws -> Data { try Data(contentsOf: file(id)) }

    func delete(_ id: UUID) { try? FileManager.default.removeItem(at: directory(id)) }

    func deleteAll() { try? FileManager.default.removeItem(at: folder) }

    /// Every file there is, readable or not. Throws when nobody can tell.
    func ids() throws -> Set<UUID> {
        do {
            let names = try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false))
            return Set(names.compactMap(UUID.init(uuidString:)))
        } catch where error.isNoSuchFile {
            return []
        }
    }

    /// What an earlier launch left, oldest first, and what of it cannot be read
    /// now. Only for files this launch has nothing to do with yet: one that is
    /// being copied looks unfinished, and one that is being sent looks lost.
    func load(_ ids: Set<UUID>) -> (rides: [WaitingRide], unreadable: Set<UUID>) {
        var rides: [WaitingRide] = []
        var unreadable: Set<UUID> = []
        for id in ids {
            do {
                let data = try Data(contentsOf: directory(id).appending(path: "ride.json"))
                var ride = try JSONDecoder().decode(WaitingRide.self, from: data)
                if ride.state == .sending { ride.state = .unknown }
                rides.append(ride)
            } catch where error.isNoSuchFile {
                // The copy was never finished.
                delete(id)
            } catch {
                unreadable.insert(id)
            }
        }
        return (rides.sorted { $0.addedAt < $1.addedAt }, unreadable)
    }

    private func directory(_ id: UUID) -> URL { folder.appending(path: id.uuidString, directoryHint: .isDirectory) }
    private func file(_ id: UUID) -> URL { directory(id).appending(path: "ride.fit") }

    /// iOS hands over a file from another app as a copy in an inbox of this app
    /// and leaves it there.
    private static func deleteInboxCopy(_ url: URL) {
        let home = URL(filePath: NSHomeDirectory()).resolvingSymlinksInPath().pathComponents
        let path = url.resolvingSymlinksInPath().pathComponents
        guard path.starts(with: home), path.dropFirst(home.count).dropLast().contains(where: { $0.hasSuffix("Inbox") })
        else { return }
        try? FileManager.default.removeItem(at: url)
    }
}
