import Foundation

/// The value the app hands to the widget through the App Group container.
///
/// A file rather than `UserDefaults(suiteName:)`, which silently falls back to
/// private storage when the group entitlement is missing.
enum SharedStore {
    static let builtGroupID = "group.app.fitanalyzer.ios"

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// Re-signing can rename the group, so ask the profile before assuming the
    /// id the project was built with.
    static func container() throws -> (groupID: String, url: URL) {
        let signed = SigningInfo().appGroups.sorted()
        let candidates =
            signed.filter { $0.contains(builtGroupID) }
            + signed.filter { !$0.contains(builtGroupID) }
            + [builtGroupID]
        for id in candidates {
            if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id) {
                return (id, url)
            }
        }
        throw Failure(errorDescription: "No App Group container. Tried: \(candidates.joined(separator: ", "))")
    }

    /// Returns the group id used.
    static func write(_ value: String) throws -> String {
        let (groupID, url) = try container()
        try Data(value.utf8).write(to: url.appending(path: "probe.txt"), options: .atomic)
        return groupID
    }

    static func read() throws -> String {
        let (_, url) = try container()
        return try String(contentsOf: url.appending(path: "probe.txt"), encoding: .utf8)
    }
}
