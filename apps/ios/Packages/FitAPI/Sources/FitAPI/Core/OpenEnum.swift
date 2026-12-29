/// A string the server picks from a known set. The server is deployed on its
/// own schedule, so a value added there must not make a whole response
/// undecodable here: it is kept as it is and matches none of the known cases.
///
///     public struct CheckinStatus: OpenEnum {
///         public let rawValue: String
///         public init(rawValue: String) { self.rawValue = rawValue }
///         public static let unread = Self(rawValue: "unread")
///         public static let known: [Self] = [.unread]
///     }
public protocol OpenEnum: RawRepresentable, Codable, Hashable, Sendable where RawValue == String {
    init(rawValue: String)
    /// Every value in the shared TypeScript type; checked by the contract tests.
    static var known: [Self] { get }
}
