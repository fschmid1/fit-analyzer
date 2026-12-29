import Foundation

public struct UserInfo: Codable, Hashable, Sendable {
    public var username: String
    public var email: String
    public var name: String

    public init(
        username: String, email: String, name: String
    ) {
        self.username = username
        self.email = email
        self.name = name
    }
}

public struct AthleteProfile: Codable, Hashable, Sendable {
    public var ftp: Double?
    public var maxHr: Double?
    public var goalEventDate: String?
    public var goalEventName: String?
    public var goalDescription: String?
    public var weeklyHours: Double?
    public var focusAreas: [String]
    public var location: String?

    public init(
        ftp: Double? = nil, maxHr: Double? = nil, goalEventDate: String? = nil, goalEventName: String? = nil,
        goalDescription: String? = nil, weeklyHours: Double? = nil, focusAreas: [String], location: String? = nil
    ) {
        self.ftp = ftp
        self.maxHr = maxHr
        self.goalEventDate = goalEventDate
        self.goalEventName = goalEventName
        self.goalDescription = goalDescription
        self.weeklyHours = weeklyHours
        self.focusAreas = focusAreas
        self.location = location
    }
}

public struct AthleteEstimatesResponse: Codable, Hashable, Sendable {
    public var inferredLocation: String?
    public var estimatedFtp: Double?
    public var estimatedMaxHr: Double?

    public init(
        inferredLocation: String? = nil, estimatedFtp: Double? = nil, estimatedMaxHr: Double? = nil
    ) {
        self.inferredLocation = inferredLocation
        self.estimatedFtp = estimatedFtp
        self.estimatedMaxHr = estimatedMaxHr
    }
}

/// A training zone in watts or bpm.
public struct ZoneRange: Codable, Hashable, Sendable {
    public var name: String
    public var lower: Double
    /// Exclusive; nil for the top zone, which has no end.
    public var upper: Double?

    public init(
        name: String, lower: Double, upper: Double? = nil
    ) {
        self.name = name
        self.lower = lower
        self.upper = upper
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(name, forKey: .name)
        try container.encode(lower, forKey: .lower)
        // The server wants an explicit null for an open end.
        try container.encode(upper, forKey: .upper)
    }
}

public typealias ZoneOverride = ZoneRange

/// Where the FTP and maximum heart rate come from.
public struct ZonesSource: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let profile = Self(rawValue: "profile")
    public static let estimated = Self(rawValue: "estimated")
    public static let none = Self(rawValue: "none")

    public static let known: [Self] = [.profile, .estimated, .none]
}

public struct ZonesResponse: Codable, Hashable, Sendable {
    public var ftp: Double?
    public var maxHr: Double?
    public var source: ZonesSource
    public var powerZones: [ZoneRange]
    public var hrZones: [ZoneRange]
    public var powerZonesOverridden: Bool
    public var hrZonesOverridden: Bool

    public init(
        ftp: Double? = nil, maxHr: Double? = nil, source: ZonesSource, powerZones: [ZoneRange], hrZones: [ZoneRange],
        powerZonesOverridden: Bool, hrZonesOverridden: Bool
    ) {
        self.ftp = ftp
        self.maxHr = maxHr
        self.source = source
        self.powerZones = powerZones
        self.hrZones = hrZones
        self.powerZonesOverridden = powerZonesOverridden
        self.hrZonesOverridden = hrZonesOverridden
    }
}

/// Replaces all overrides of a side; clearing it returns to derived zones.
public struct UpdateZoneOverridesBody: Codable, Hashable, Sendable {
    public var powerZones: Patch<[ZoneOverride]>?
    public var hrZones: Patch<[ZoneOverride]>?

    public init(
        powerZones: Patch<[ZoneOverride]>? = nil, hrZones: Patch<[ZoneOverride]>? = nil
    ) {
        self.powerZones = powerZones
        self.hrZones = hrZones
    }
}

public struct ProfileChangeSource: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let manual = Self(rawValue: "manual")
    public static let updateProfile = Self(rawValue: "update_profile")
    public static let setZones = Self(rawValue: "set_zones")
    public static let resetZones = Self(rawValue: "reset_zones")

    public static let known: [Self] = [.manual, .updateProfile, .setZones, .resetZones]
}

public struct ProfileChange: Codable, Hashable, Sendable {
    public var old: JSONValue?
    public var new: JSONValue?

    public init(
        old: JSONValue? = nil, new: JSONValue? = nil
    ) {
        self.old = old
        self.new = new
    }
}

public struct ProfileChangeEntry: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var createdAt: Timestamp
    public var source: ProfileChangeSource
    /// By field name.
    public var changes: [String: ProfileChange]

    public init(
        id: String, createdAt: Timestamp, source: ProfileChangeSource, changes: [String: ProfileChange]
    ) {
        self.id = id
        self.createdAt = createdAt
        self.source = source
        self.changes = changes
    }
}

public struct ProfileChangesResponse: Codable, Hashable, Sendable {
    public var entries: [ProfileChangeEntry]

    public init(
        entries: [ProfileChangeEntry]
    ) {
        self.entries = entries
    }
}

public struct TrainingTimezoneResponse: Codable, Hashable, Sendable {
    public var timezone: String?

    public init(
        timezone: String? = nil
    ) {
        self.timezone = timezone
    }
}

public struct UpdateCalendarTimezoneBody: Codable, Hashable, Sendable {
    public var timezone: String

    public init(
        timezone: String
    ) {
        self.timezone = timezone
    }
}
