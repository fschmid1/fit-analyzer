import Foundation

/// An instant as the server sent it: ISO-8601, or SQLite's
/// "YYYY-MM-DD HH:MM:SS", which has no zone but is UTC. Parsed on demand,
/// because a ride holds thousands of them.
public struct Timestamp: Codable, Hashable, Sendable {
    public let rawValue: String

    public init(_ rawValue: String) { self.rawValue = rawValue }

    public init(_ date: Date) {
        rawValue = date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    /// Nil when the server sent something that is no instant.
    public var date: Date? {
        var text = rawValue.replacingOccurrences(of: " ", with: "T")
        if text.wholeMatch(of: /.*(Z|[+-]\d\d:?\d\d)/) == nil { text += "Z" }
        return (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
    }
}
