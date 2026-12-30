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
    nonisolated func add(copyOf url: URL, isClaimed: Bool) async throws -> WaitingRide {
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

        let ride = WaitingRide(id: UUID(), name: url.lastPathComponent, addedAt: .now, isClaimed: isClaimed)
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

    /// What an earlier launch left, oldest first.
    func load() -> [WaitingRide] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false))) ?? []
        return names.compactMap(UUID.init(uuidString:)).compactMap { id in
            guard let data = try? Data(contentsOf: directory(id).appending(path: "ride.json")),
                var ride = try? JSONDecoder().decode(WaitingRide.self, from: data)
            else {
                // The copy was never finished.
                delete(id)
                return nil
            }
            if ride.state == .sending { ride.state = .unknown }
            return ride
        }.sorted { $0.addedAt < $1.addedAt }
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
