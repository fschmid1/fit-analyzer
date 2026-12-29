/// A change to a field that can also be emptied. Use it as an optional
/// property: nil leaves the field out of the request, so it stays as it is.
public enum Patch<Value: Codable & Hashable & Sendable>: Codable, Hashable, Sendable {
    case set(Value)
    /// Sent as null.
    case clear

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        self = container.decodeNil() ? .clear : .set(try container.decode(Value.self))
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .set(let value): try container.encode(value)
        case .clear: try container.encodeNil()
        }
    }
}
