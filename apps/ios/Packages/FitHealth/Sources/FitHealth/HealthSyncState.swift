import FitAPI
import Foundation

/// How far the sync is.
struct HealthSyncState: Codable, Equatable {
    /// Work that was found and not finished.
    struct Plan: Codable, Equatable {
        /// What comes next is at the end. The newest day is there first.
        var days: [String]
        /// The days of these whose workouts are sent.
        var workoutDays: Set<String>
        var deletedWorkouts: [String]
        /// Where to look on from once all of it is sent.
        var anchors: [HealthKind: Data]
        var total: Int
        /// Values the server has and whose samples were deleted, by day. Kept
        /// here because Apple Health tells of a deletion only once. Optional,
        /// as earlier versions did not write it.
        var cleared: [String: Set<HealthSyncValue>]?
        /// Sends the days even if the server has them. Nil means no.
        var isRepeat: Bool?
    }

    /// Up to where the server has everything. Nil before the first complete
    /// sync. A kind that never had a sample has none: permission given later
    /// then brings its past, too.
    var anchors: [HealthKind: Data]?
    var plan: Plan?
    /// The days as the server has them, so that only changes are sent. Also
    /// with values Apple Health no longer gives, until they are cleared.
    var sent: [String: HealthSyncDay] = [:]
    var hasSentWorkouts = false
    /// Workouts that were sent in place of a twin, with their day. When one is
    /// deleted, the twin takes its place.
    var preferredWorkouts: [String: String] = [:]
    /// The day of the last upload.
    var lastUpload: String?

    var isEmpty: Bool { sent.isEmpty && !hasSentWorkouts }
}

/// Keeps the state in a file that is encrypted while the phone is locked, as
/// Apple Health is.
public struct HealthSyncStore: Sendable {
    private let file: URL

    public init(folder: URL) { file = folder.appending(path: "health-sync.json") }

    func load() throws -> HealthSyncState {
        let data: Data
        do {
            data = try Data(contentsOf: file)
        } catch let error as CocoaError where error.code == .fileReadNoPermission {
            throw HealthSourceError.locked
        } catch {
            return HealthSyncState()
        }
        // From another version of the app: starting over loses nothing.
        return (try? JSONDecoder().decode(HealthSyncState.self, from: data)) ?? HealthSyncState()
    }

    func save(_ state: HealthSyncState) throws {
        var folder = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        // On another phone the anchors mean nothing.
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        do {
            try JSONEncoder().encode(state).write(to: file, options: [.atomic, .completeFileProtection])
        } catch let error as CocoaError where error.code == .fileWriteNoPermission {
            throw HealthSourceError.locked
        }
    }

    func clear() throws {
        do {
            try FileManager.default.removeItem(at: file)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {}
    }
}
