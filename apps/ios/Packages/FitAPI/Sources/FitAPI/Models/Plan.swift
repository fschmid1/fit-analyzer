import Foundation

/// An intervals.icu activity type.
public struct PlannedSport: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let ride = Self(rawValue: "Ride")
    public static let virtualRide = Self(rawValue: "VirtualRide")
    public static let weightTraining = Self(rawValue: "WeightTraining")
    public static let run = Self(rawValue: "Run")
    public static let swim = Self(rawValue: "Swim")
    public static let rowing = Self(rawValue: "Rowing")
    public static let yoga = Self(rawValue: "Yoga")
    public static let walk = Self(rawValue: "Walk")
    public static let hike = Self(rawValue: "Hike")
    public static let crossfit = Self(rawValue: "Crossfit")
    public static let workout = Self(rawValue: "Workout")

    public static let known: [Self] = [
        .ride, .virtualRide, .weightTraining, .run, .swim, .rowing, .yoga, .walk, .hike, .crossfit, .workout,
    ]
}

public struct WorkoutTargetMetric: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let power = Self(rawValue: "power")
    public static let hr = Self(rawValue: "hr")
    public static let pace = Self(rawValue: "pace")

    public static let known: [Self] = [.power, .hr, .pace]
}

public struct WorkoutStepKind: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let warmup = Self(rawValue: "warmup")
    public static let interval = Self(rawValue: "interval")
    public static let recovery = Self(rawValue: "recovery")
    public static let cooldown = Self(rawValue: "cooldown")
    public static let free = Self(rawValue: "free")

    public static let known: [Self] = [.warmup, .interval, .recovery, .cooldown, .free]
}

public struct WorkoutTargetRange: Codable, Hashable, Sendable {
    public var low: Double
    public var high: Double

    public init(
        low: Double, high: Double
    ) {
        self.low = low
        self.high = high
    }
}

public struct WorkoutTarget: Codable, Hashable, Sendable {
    public var metric: WorkoutTargetMetric
    /// Percentage of the threshold for the metric; the midpoint of a range.
    public var pct: Double
    public var range: WorkoutTargetRange?

    public init(
        metric: WorkoutTargetMetric, pct: Double, range: WorkoutTargetRange? = nil
    ) {
        self.metric = metric
        self.pct = pct
        self.range = range
    }
}

public struct WorkoutStep: Codable, Hashable, Sendable {
    public var kind: WorkoutStepKind
    public var durationMinutes: Double
    /// Nil for free riding.
    public var target: WorkoutTarget?
    public var note: String?

    public init(
        kind: WorkoutStepKind, durationMinutes: Double, target: WorkoutTarget? = nil, note: String? = nil
    ) {
        self.kind = kind
        self.durationMinutes = durationMinutes
        self.target = target
        self.note = note
    }
}

/// A repeated set, e.g. 4 × (8 min on, 4 min off).
public struct WorkoutRepeat: Codable, Hashable, Sendable {
    public var `repeat`: Int
    public var steps: [WorkoutStep]

    public init(
        repeat: Int, steps: [WorkoutStep]
    ) {
        self.repeat = `repeat`
        self.steps = steps
    }
}

public enum WorkoutStepItem: Codable, Hashable, Sendable {
    case step(WorkoutStep)
    case `repeat`(WorkoutRepeat)
    /// A kind of item this version does not know.
    case unknown(JSONValue)

    public init(from decoder: any Decoder) throws {
        if let set = try? WorkoutRepeat(from: decoder) {
            self = .repeat(set)
        } else if let step = try? WorkoutStep(from: decoder) {
            self = .step(step)
        } else {
            self = .unknown(try JSONValue(from: decoder))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        switch self {
        case .step(let step): try step.encode(to: encoder)
        case .repeat(let set): try set.encode(to: encoder)
        case .unknown(let value): try value.encode(to: encoder)
        }
    }
}

/// A calendar that holds the coach's plan.
public struct PlanTargetId: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let google = Self(rawValue: "google")
    public static let intervalsIcu = Self(rawValue: "intervalsIcu")

    public static let known: [Self] = [.google, .intervalsIcu]
}

public struct PlanTargetStatus: Codable, Hashable, Sendable {
    public var target: PlanTargetId
    public var connected: Bool
    /// The target the coach reads back.
    public var primary: Bool
    public var detail: String?

    public init(
        target: PlanTargetId, connected: Bool, primary: Bool, detail: String? = nil
    ) {
        self.target = target
        self.connected = connected
        self.primary = primary
        self.detail = detail
    }
}

public struct PlanWorkout: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    /// "HH:MM" in the training timezone.
    public var startTime: String
    public var durationMinutes: Double
    public var focus: String
    public var description: String?
    /// The athlete changed the event after the last sync.
    public var edited: Bool
    public var sport: PlannedSport
    /// Empty for a workout described only in words.
    public var steps: [WorkoutStepItem]
    public var target: PlanTargetId

    public init(
        id: String, date: String, startTime: String, durationMinutes: Double, focus: String, description: String? = nil,
        edited: Bool, sport: PlannedSport, steps: [WorkoutStepItem], target: PlanTargetId
    ) {
        self.id = id
        self.date = date
        self.startTime = startTime
        self.durationMinutes = durationMinutes
        self.focus = focus
        self.description = description
        self.edited = edited
        self.sport = sport
        self.steps = steps
        self.target = target
    }
}

public struct TrainingPlanResponse: Codable, Hashable, Sendable {
    public var connected: Bool
    public var timezone: String?
    public var workouts: [PlanWorkout]
    /// The current day in the training timezone.
    public var today: String?
    public var primary: PlanTargetId?
    public var targets: [PlanTargetStatus]

    public init(
        connected: Bool, timezone: String? = nil, workouts: [PlanWorkout], today: String? = nil,
        primary: PlanTargetId? = nil, targets: [PlanTargetStatus]
    ) {
        self.connected = connected
        self.timezone = timezone
        self.workouts = workouts
        self.today = today
        self.primary = primary
        self.targets = targets
    }
}

public struct RefreshPlanResponse: Codable, Hashable, Sendable {
    public var weekKey: String
    public var plan: TrainingPlanResponse

    public init(
        weekKey: String, plan: TrainingPlanResponse
    ) {
        self.weekKey = weekKey
        self.plan = plan
    }
}

public struct PlanRefreshStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let never = Self(rawValue: "never")
    public static let success = Self(rawValue: "success")
    public static let error = Self(rawValue: "error")

    public static let known: [Self] = [.never, .success, .error]
}

public struct PlanRefreshSettings: Codable, Hashable, Sendable {
    public var enabled: Bool
    public var refreshedWeek: String?
    public var refreshedAt: Timestamp?
    public var lastStatus: PlanRefreshStatus
    public var lastError: String?

    public init(
        enabled: Bool, refreshedWeek: String? = nil, refreshedAt: Timestamp? = nil, lastStatus: PlanRefreshStatus,
        lastError: String? = nil
    ) {
        self.enabled = enabled
        self.refreshedWeek = refreshedWeek
        self.refreshedAt = refreshedAt
        self.lastStatus = lastStatus
        self.lastError = lastError
    }
}

/// One workout in a plan the coach emits.
public struct PlannedWorkout: Codable, Hashable, Sendable {
    public var date: String
    public var startTime: String?
    public var durationMinutes: Double
    public var focus: String
    public var description: String?
    public var sport: PlannedSport?
    public var steps: [WorkoutStepItem]?

    public init(
        date: String, startTime: String? = nil, durationMinutes: Double, focus: String, description: String? = nil,
        sport: PlannedSport? = nil, steps: [WorkoutStepItem]? = nil
    ) {
        self.date = date
        self.startTime = startTime
        self.durationMinutes = durationMinutes
        self.focus = focus
        self.description = description
        self.sport = sport
        self.steps = steps
    }
}

public struct CalendarSyncRow: Codable, Hashable, Sendable {
    public var date: String
    public var startTime: String
    public var focus: String

    public init(
        date: String, startTime: String, focus: String
    ) {
        self.date = date
        self.startTime = startTime
        self.focus = focus
    }
}

public struct CalendarSyncResult: Codable, Hashable, Sendable {
    public var created: [CalendarSyncRow]
    public var updated: [CalendarSyncRow]
    public var skipped: [CalendarSyncRow]
    public var notScheduled: [CalendarSyncRow]?
    public var overwritten: [CalendarSyncRow]?
    public var deleted: Int
    public var deletedRows: [CalendarSyncRow]?
    public var skippedEdits: Int
    public var errors: [String]

    public init(
        created: [CalendarSyncRow], updated: [CalendarSyncRow], skipped: [CalendarSyncRow],
        notScheduled: [CalendarSyncRow]? = nil, overwritten: [CalendarSyncRow]? = nil, deleted: Int,
        deletedRows: [CalendarSyncRow]? = nil, skippedEdits: Int, errors: [String]
    ) {
        self.created = created
        self.updated = updated
        self.skipped = skipped
        self.notScheduled = notScheduled
        self.overwritten = overwritten
        self.deleted = deleted
        self.deletedRows = deletedRows
        self.skippedEdits = skippedEdits
        self.errors = errors
    }
}

public struct PlanTargetSyncResult: Codable, Hashable, Sendable {
    public var target: PlanTargetId
    public var created: [CalendarSyncRow]
    public var updated: [CalendarSyncRow]
    public var skipped: [CalendarSyncRow]
    public var notScheduled: [CalendarSyncRow]?
    public var overwritten: [CalendarSyncRow]?
    public var deleted: Int
    public var deletedRows: [CalendarSyncRow]?
    public var skippedEdits: Int
    public var errors: [String]

    public init(
        target: PlanTargetId, created: [CalendarSyncRow], updated: [CalendarSyncRow], skipped: [CalendarSyncRow],
        notScheduled: [CalendarSyncRow]? = nil, overwritten: [CalendarSyncRow]? = nil, deleted: Int,
        deletedRows: [CalendarSyncRow]? = nil, skippedEdits: Int, errors: [String]
    ) {
        self.target = target
        self.created = created
        self.updated = updated
        self.skipped = skipped
        self.notScheduled = notScheduled
        self.overwritten = overwritten
        self.deleted = deleted
        self.deletedRows = deletedRows
        self.skippedEdits = skippedEdits
        self.errors = errors
    }
}

/// Display payload of the `sync_training_plan` tool.
public struct PlanSyncResult: Codable, Hashable, Sendable {
    public var targets: [PlanTargetSyncResult]
    public var primary: PlanTargetId?
    public var errors: [String]

    public init(
        targets: [PlanTargetSyncResult], primary: PlanTargetId? = nil, errors: [String]
    ) {
        self.targets = targets
        self.primary = primary
        self.errors = errors
    }
}

public struct PlanRemovalFilters: Codable, Hashable, Sendable {
    public var fromDate: String?
    public var toDate: String?
    public var focus: String?

    public init(
        fromDate: String? = nil, toDate: String? = nil, focus: String? = nil
    ) {
        self.fromDate = fromDate
        self.toDate = toDate
        self.focus = focus
    }
}

public struct CalendarRemovalResult: Codable, Hashable, Sendable {
    public var removed: [CalendarSyncRow]
    public var skipped: Int
    public var filters: PlanRemovalFilters

    public init(
        removed: [CalendarSyncRow], skipped: Int, filters: PlanRemovalFilters
    ) {
        self.removed = removed
        self.skipped = skipped
        self.filters = filters
    }
}

public struct PlanTargetRemovalResult: Codable, Hashable, Sendable {
    public var target: PlanTargetId
    public var removed: [CalendarSyncRow]
    public var skipped: Int
    public var overwritten: [CalendarSyncRow]

    public init(
        target: PlanTargetId, removed: [CalendarSyncRow], skipped: Int, overwritten: [CalendarSyncRow]
    ) {
        self.target = target
        self.removed = removed
        self.skipped = skipped
        self.overwritten = overwritten
    }
}

/// Display payload of the `remove_planned_workouts` tool.
public struct PlanRemovalResult: Codable, Hashable, Sendable {
    public var targets: [PlanTargetRemovalResult]
    public var filters: PlanRemovalFilters

    public init(
        targets: [PlanTargetRemovalResult], filters: PlanRemovalFilters
    ) {
        self.targets = targets
        self.filters = filters
    }
}
