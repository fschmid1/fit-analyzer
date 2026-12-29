import Foundation

/// What has to happen to a search index so that it holds the wanted entries.
public struct IndexChanges<Entry: Sendable>: Sendable {
    public let changed: [Entry]
    public let deleted: [String]

    public var isEmpty: Bool { changed.isEmpty && deleted.isEmpty }

    /// - Parameters:
    ///   - indexed: The fingerprint of every entry in the index, by id.
    ///   - wanted: The entries with their id and the fingerprint they have now.
    public init(from indexed: [String: String], to wanted: [(id: String, fingerprint: String, entry: Entry)]) {
        changed = wanted.filter { indexed[$0.id] != $0.fingerprint }.map(\.entry)
        let ids = Set(wanted.map(\.id))
        deleted = indexed.keys.filter { !ids.contains($0) }.sorted()
    }
}
