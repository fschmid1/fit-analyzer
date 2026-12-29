import Foundation

public struct StravaDescriptionMode: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let off = Self(rawValue: "off")
    public static let compact = Self(rawValue: "compact")
    public static let detailed = Self(rawValue: "detailed")

    public static let known: [Self] = [.off, .compact, .detailed]
}

public struct StravaDescriptionStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let pending = Self(rawValue: "pending")
    public static let published = Self(rawValue: "published")
    public static let skipped = Self(rawValue: "skipped")
    public static let error = Self(rawValue: "error")
    /// Only in a `StravaDescriptionState`: nothing was published yet.
    public static let idle = Self(rawValue: "idle")

    public static let known: [Self] = [.pending, .published, .skipped, .error]
}

public struct StravaDescriptionActionResult: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let published = Self(rawValue: "published")
    public static let removed = Self(rawValue: "removed")
    public static let unchanged = Self(rawValue: "unchanged")
    public static let notLinked = Self(rawValue: "not_linked")
    public static let notConnected = Self(rawValue: "not_connected")
    public static let scopeMissing = Self(rawValue: "scope_missing")
    public static let notFound = Self(rawValue: "not_found")
    public static let athleteEdited = Self(rawValue: "athlete_edited")
    public static let blockIncomplete = Self(rawValue: "block_incomplete")
    public static let tooLong = Self(rawValue: "too_long")
    public static let error = Self(rawValue: "error")

    public static let known: [Self] = [
        .published, .removed, .unchanged, .notLinked, .notConnected, .scopeMissing, .notFound, .athleteEdited,
        .blockIncomplete, .tooLong, .error,
    ]
}

public struct StravaDescriptionState: Codable, Hashable, Sendable {
    public var linked: Bool
    public var status: StravaDescriptionStatus
    public var renderedText: String?
    public var publishedText: String?
    public var publishedAt: Timestamp?
    public var error: String?

    public init(
        linked: Bool, status: StravaDescriptionStatus, renderedText: String? = nil, publishedText: String? = nil,
        publishedAt: Timestamp? = nil, error: String? = nil
    ) {
        self.linked = linked
        self.status = status
        self.renderedText = renderedText
        self.publishedText = publishedText
        self.publishedAt = publishedAt
        self.error = error
    }
}

public struct StravaDescriptionPreview: Codable, Hashable, Sendable {
    public var linked: Bool
    public var status: StravaDescriptionStatus
    public var renderedText: String?
    public var publishedText: String?
    public var publishedAt: Timestamp?
    public var error: String?
    public var stravaActivityId: String?
    public var connected: Bool
    public var canWrite: Bool
    public var mode: StravaDescriptionMode
    public var remoteDescription: String?
    /// The block on Strava is no longer the one we published.
    public var athleteEdited: Bool

    public init(
        linked: Bool, status: StravaDescriptionStatus, renderedText: String? = nil, publishedText: String? = nil,
        publishedAt: Timestamp? = nil, error: String? = nil, stravaActivityId: String? = nil, connected: Bool,
        canWrite: Bool, mode: StravaDescriptionMode, remoteDescription: String? = nil, athleteEdited: Bool
    ) {
        self.linked = linked
        self.status = status
        self.renderedText = renderedText
        self.publishedText = publishedText
        self.publishedAt = publishedAt
        self.error = error
        self.stravaActivityId = stravaActivityId
        self.connected = connected
        self.canWrite = canWrite
        self.mode = mode
        self.remoteDescription = remoteDescription
        self.athleteEdited = athleteEdited
    }
}

public struct StravaDescriptionPublishResponse: Codable, Hashable, Sendable {
    public var status: StravaDescriptionActionResult
    public var text: String?
    public var error: String?

    public init(
        status: StravaDescriptionActionResult, text: String? = nil, error: String? = nil
    ) {
        self.status = status
        self.text = text
        self.error = error
    }
}

public struct StravaStatus: Codable, Hashable, Sendable {
    public var connected: Bool
    public var athleteId: Int?
    public var scope: String?
    public var canWrite: Bool?

    public init(
        connected: Bool, athleteId: Int? = nil, scope: String? = nil, canWrite: Bool? = nil
    ) {
        self.connected = connected
        self.athleteId = athleteId
        self.scope = scope
        self.canWrite = canWrite
    }
}

/// Outcome of a Strava or Wahoo sync.
public struct SyncResult: Codable, Hashable, Sendable {
    public var imported: Int
    public var updated: Int
    public var skipped: Int?
    public var failed: Int?
    public var rateLimited: Bool?

    public init(
        imported: Int, updated: Int, skipped: Int? = nil, failed: Int? = nil, rateLimited: Bool? = nil
    ) {
        self.imported = imported
        self.updated = updated
        self.skipped = skipped
        self.failed = failed
        self.rateLimited = rateLimited
    }
}

public struct StravaEventRoute: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String

    public init(
        id: String, name: String
    ) {
        self.id = id
        self.name = name
    }
}

public struct StravaEventOrganizer: Codable, Hashable, Sendable, Identifiable {
    public var id: Int
    public var name: String

    public init(
        id: Int, name: String
    ) {
        self.id = id
        self.name = name
    }
}

public struct StravaClubEvent: Codable, Hashable, Sendable, Identifiable {
    public var id: Int
    public var clubId: Int
    public var clubName: String
    public var title: String
    public var sportType: String
    public var description: String?
    public var address: String?
    public var city: String?
    public var state: String?
    public var route: StravaEventRoute?
    public var organizer: StravaEventOrganizer?
    public var participantCount: Int?
    public var upcomingOccurrences: [Timestamp]
    public var isPast: Bool

    public init(
        id: Int, clubId: Int, clubName: String, title: String, sportType: String, description: String? = nil,
        address: String? = nil, city: String? = nil, state: String? = nil, route: StravaEventRoute? = nil,
        organizer: StravaEventOrganizer? = nil, participantCount: Int? = nil, upcomingOccurrences: [Timestamp],
        isPast: Bool
    ) {
        self.id = id
        self.clubId = clubId
        self.clubName = clubName
        self.title = title
        self.sportType = sportType
        self.description = description
        self.address = address
        self.city = city
        self.state = state
        self.route = route
        self.organizer = organizer
        self.participantCount = participantCount
        self.upcomingOccurrences = upcomingOccurrences
        self.isPast = isPast
    }
}

public struct StravaEventsPage: Codable, Hashable, Sendable {
    public var events: [StravaClubEvent]
    public var hasMore: Bool
    public var total: Int

    public init(
        events: [StravaClubEvent], hasMore: Bool, total: Int
    ) {
        self.events = events
        self.hasMore = hasMore
        self.total = total
    }
}

public struct RouteGpxResponse: Codable, Hashable, Sendable {
    /// [lat, lng] or [lat, lng, elevation].
    public var coordinates: [[Double]]
    public var gpx: String?

    public init(
        coordinates: [[Double]], gpx: String? = nil
    ) {
        self.coordinates = coordinates
        self.gpx = gpx
    }
}

public struct WahooStatus: Codable, Hashable, Sendable {
    public var connected: Bool
    public var wahooUserId: Int?
    public var scope: String?
    public var webhookEnabled: Bool?

    public init(
        connected: Bool, wahooUserId: Int? = nil, scope: String? = nil, webhookEnabled: Bool? = nil
    ) {
        self.connected = connected
        self.wahooUserId = wahooUserId
        self.scope = scope
        self.webhookEnabled = webhookEnabled
    }
}

public struct GoogleCalendarStatus: Codable, Hashable, Sendable {
    public var connected: Bool
    public var calendarId: String?
    public var timezone: String?
    public var calendarUrl: String?

    public init(
        connected: Bool, calendarId: String? = nil, timezone: String? = nil, calendarUrl: String? = nil
    ) {
        self.connected = connected
        self.calendarId = calendarId
        self.timezone = timezone
        self.calendarUrl = calendarUrl
    }
}

public struct IntervalsIcuBackfillStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let idle = Self(rawValue: "idle")
    public static let running = Self(rawValue: "running")
    public static let done = Self(rawValue: "done")
    public static let error = Self(rawValue: "error")

    public static let known: [Self] = [.idle, .running, .done, .error]
}

public struct IntervalsIcuBackfill: Codable, Hashable, Sendable {
    public var status: IntervalsIcuBackfillStatus
    public var imported: Int
    public var failed: Int
    public var days: Int?
    public var startedAt: Timestamp?
    public var finishedAt: Timestamp?
    public var error: String?

    public init(
        status: IntervalsIcuBackfillStatus, imported: Int, failed: Int, days: Int? = nil, startedAt: Timestamp? = nil,
        finishedAt: Timestamp? = nil, error: String? = nil
    ) {
        self.status = status
        self.imported = imported
        self.failed = failed
        self.days = days
        self.startedAt = startedAt
        self.finishedAt = finishedAt
        self.error = error
    }
}

public struct IntervalsIcuStatus: Codable, Hashable, Sendable {
    public var connected: Bool
    public var athleteId: String?
    public var athleteName: String?
    /// Whether the stored key last worked; nil when untested.
    public var keyValid: Bool?
    public var backfill: IntervalsIcuBackfill
    public var lastSyncAt: Timestamp?

    public init(
        connected: Bool, athleteId: String? = nil, athleteName: String? = nil, keyValid: Bool? = nil,
        backfill: IntervalsIcuBackfill, lastSyncAt: Timestamp? = nil
    ) {
        self.connected = connected
        self.athleteId = athleteId
        self.athleteName = athleteName
        self.keyValid = keyValid
        self.backfill = backfill
        self.lastSyncAt = lastSyncAt
    }
}

public struct IntervalsIcuSyncResult: Codable, Hashable, Sendable {
    public var imported: Int
    public var updated: Int
    public var sessionsImported: Int
    public var sessionsUpdated: Int
    public var skipped: Int
    public var failed: Int
    public var errors: [String]

    public init(
        imported: Int, updated: Int, sessionsImported: Int, sessionsUpdated: Int, skipped: Int, failed: Int,
        errors: [String]
    ) {
        self.imported = imported
        self.updated = updated
        self.sessionsImported = sessionsImported
        self.sessionsUpdated = sessionsUpdated
        self.skipped = skipped
        self.failed = failed
        self.errors = errors
    }
}

public struct ConnectIntervalsIcuBody: Codable, Hashable, Sendable {
    public var apiKey: String
    public var timezone: String
    /// Days of history to import in the background.
    public var backfillDays: Int?

    public init(
        apiKey: String, timezone: String, backfillDays: Int? = nil
    ) {
        self.apiKey = apiKey
        self.timezone = timezone
        self.backfillDays = backfillDays
    }
}

public struct StartIntervalsIcuBackfillBody: Codable, Hashable, Sendable {
    public var days: Int

    public init(
        days: Int
    ) {
        self.days = days
    }
}

public struct IgpsportStatus: Codable, Hashable, Sendable {
    public var connected: Bool
    public var username: String?
    public var credentialsValid: Bool?
    public var lastSyncAt: Timestamp?
    public var lastError: String?

    public init(
        connected: Bool, username: String? = nil, credentialsValid: Bool? = nil, lastSyncAt: Timestamp? = nil,
        lastError: String? = nil
    ) {
        self.connected = connected
        self.username = username
        self.credentialsValid = credentialsValid
        self.lastSyncAt = lastSyncAt
        self.lastError = lastError
    }
}

public struct IgpsportSyncResult: Codable, Hashable, Sendable {
    public var created: Int
    public var updated: Int
    public var removed: Int
    public var unchanged: Int
    public var unsupported: [String]
    public var errors: [String]

    public init(
        created: Int, updated: Int, removed: Int, unchanged: Int, unsupported: [String], errors: [String]
    ) {
        self.created = created
        self.updated = updated
        self.removed = removed
        self.unchanged = unchanged
        self.unsupported = unsupported
        self.errors = errors
    }
}

public struct ConnectIgpsportBody: Codable, Hashable, Sendable {
    public var username: String
    public var password: String

    public init(
        username: String, password: String
    ) {
        self.username = username
        self.password = password
    }
}
