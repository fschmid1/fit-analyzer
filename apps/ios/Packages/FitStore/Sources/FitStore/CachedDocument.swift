import Foundation
import SwiftData

/// One server answer, kept as the JSON it is modelled from. A changed model
/// then needs no migration: a payload that no longer decodes is a cache miss.
@Model
final class CachedDocument {
    @Attribute(.unique) var key: String
    var isDetail: Bool
    var updatedAt: Date
    var usedAt: Date
    @Attribute(.externalStorage) var payload: Data

    init(key: String, isDetail: Bool, updatedAt: Date, payload: Data) {
        self.key = key
        self.isDetail = isDetail
        self.updatedAt = updatedAt
        self.usedAt = updatedAt
        self.payload = payload
    }
}

/// A cached value and when the server sent it.
public struct Cached<Value: Sendable>: Sendable {
    public var value: Value
    public let updatedAt: Date

    public init(value: Value, updatedAt: Date) {
        self.value = value
        self.updatedAt = updatedAt
    }
}
