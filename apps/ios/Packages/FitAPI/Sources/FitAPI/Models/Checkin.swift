import Foundation

public struct CheckinKind: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let rideDebrief = Self(rawValue: "ride_debrief")
    public static let readiness = Self(rawValue: "readiness")
    public static let missedWorkout = Self(rawValue: "missed_workout")

    public static let known: [Self] = [.rideDebrief, .readiness, .missedWorkout]
}

public struct CheckinStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let unread = Self(rawValue: "unread")
    public static let read = Self(rawValue: "read")
    public static let dismissed = Self(rawValue: "dismissed")

    public static let known: [Self] = [.unread, .read, .dismissed]
}

/// Whether ntfy announced a check-in.
public struct CheckinPushStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let none = Self(rawValue: "none")
    public static let pending = Self(rawValue: "pending")
    public static let sending = Self(rawValue: "sending")
    public static let sent = Self(rawValue: "sent")
    public static let skipped = Self(rawValue: "skipped")
    public static let error = Self(rawValue: "error")

    public static let known: [Self] = [.none, .pending, .sending, .sent, .skipped, .error]
}

/// Where tapping a check-in that ntfy pushed leads.
public struct CheckinPushTarget: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let web = Self(rawValue: "web")
    public static let app = Self(rawValue: "app")

    public static let known: [Self] = [.web, .app]
}

public enum CheckinSubject: Codable, Hashable, Sendable {
    case ride(rideKey: String)
    /// A calendar day, YYYY-MM-DD.
    case date(String)
    /// A kind of subject this version does not know.
    case unknown(JSONValue)

    private enum CodingKeys: String, CodingKey { case type, rideKey, date }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .type) {
        case "ride": self = .ride(rideKey: try container.decode(String.self, forKey: .rideKey))
        case "date": self = .date(try container.decode(String.self, forKey: .date))
        default: self = .unknown(try JSONValue(from: decoder))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        if case .unknown(let value) = self { return try value.encode(to: encoder) }
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .ride(let rideKey):
            try container.encode("ride", forKey: .type)
            try container.encode(rideKey, forKey: .rideKey)
        case .date(let date):
            try container.encode("date", forKey: .type)
            try container.encode(date, forKey: .date)
        case .unknown: break
        }
    }
}

public struct CheckinAction: Codable, Hashable, Sendable {
    public var label: String
    /// A route of the web app, e.g. /activity/<id> or /plan?date=YYYY-MM-DD.
    public var to: String

    public init(
        label: String, to: String
    ) {
        self.label = label
        self.to = to
    }
}

/// One short message the coach wrote on its own.
public struct CoachCheckin: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var kind: CheckinKind
    public var title: String
    /// Markdown.
    public var body: String
    public var toolCalls: [UIToolCall]
    public var subject: CheckinSubject
    public var status: CheckinStatus
    public var pushStatus: CheckinPushStatus
    public var pushedAt: Timestamp?
    public var pushError: String?
    public var createdAt: Timestamp
    /// The day it was written, in the athlete's training timezone.
    public var localDate: String
    /// Nil when the subject is no ride, or the ride was deleted.
    public var activityId: String?
    public var action: CheckinAction?

    public init(
        id: String, kind: CheckinKind, title: String, body: String, toolCalls: [UIToolCall], subject: CheckinSubject,
        status: CheckinStatus, pushStatus: CheckinPushStatus, pushedAt: Timestamp? = nil, pushError: String? = nil,
        createdAt: Timestamp, localDate: String, activityId: String? = nil, action: CheckinAction? = nil
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.body = body
        self.toolCalls = toolCalls
        self.subject = subject
        self.status = status
        self.pushStatus = pushStatus
        self.pushedAt = pushedAt
        self.pushError = pushError
        self.createdAt = createdAt
        self.localDate = localDate
        self.activityId = activityId
        self.action = action
    }
}

public struct CoachCheckinsResponse: Codable, Hashable, Sendable {
    public var checkins: [CoachCheckin]
    public var unreadCount: Int
    public var timezone: String
    /// For the next, older page; nil when there is none.
    public var nextCursor: String?

    public init(
        checkins: [CoachCheckin], unreadCount: Int, timezone: String, nextCursor: String? = nil
    ) {
        self.checkins = checkins
        self.unreadCount = unreadCount
        self.timezone = timezone
        self.nextCursor = nextCursor
    }
}

public struct CheckinResponse: Codable, Hashable, Sendable {
    public var checkin: CoachCheckin

    public init(
        checkin: CoachCheckin
    ) {
        self.checkin = checkin
    }
}

public struct UnreadCountResponse: Codable, Hashable, Sendable {
    public var unreadCount: Int

    public init(
        unreadCount: Int
    ) {
        self.unreadCount = unreadCount
    }
}

public struct MarkedReadResponse: Codable, Hashable, Sendable {
    public var updated: Int

    public init(
        updated: Int
    ) {
        self.updated = updated
    }
}
