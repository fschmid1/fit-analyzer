import Foundation

/// A planned workout in as few words as a widget has room for.
public struct TodayWorkout: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var sport: PlannedSport
    /// "HH:MM" in the training timezone.
    public var startTime: String
    public var durationMinutes: Double
    /// The main effort, "4 × 8 min @ 247–273 W". Nil without targets.
    public var target: String?

    public init(
        id: String, title: String, sport: PlannedSport, startTime: String, durationMinutes: Double,
        target: String? = nil
    ) {
        self.id = id
        self.title = title
        self.sport = sport
        self.startTime = startTime
        self.durationMinutes = durationMinutes
        self.target = target
    }
}

public struct TodayPlanStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    /// The plan was read; no workouts then means that none is planned.
    public static let ready = Self(rawValue: "ready")
    /// There is no calendar to read a plan from.
    public static let notConnected = Self(rawValue: "not_connected")
    /// The calendar failed or took too long.
    public static let unavailable = Self(rawValue: "unavailable")

    public static let known: [Self] = [.ready, .notConnected, .unavailable]
}

public struct TodayPlan: Codable, Hashable, Sendable {
    public var status: TodayPlanStatus
    /// Everything planned for the day, in order, also what has started.
    public var workouts: [TodayWorkout]
    /// The day after, for a widget that nobody refreshed since midnight.
    public var tomorrow: [TodayWorkout]

    public init(status: TodayPlanStatus, workouts: [TodayWorkout] = [], tomorrow: [TodayWorkout] = []) {
        self.status = status
        self.workouts = workouts
        self.tomorrow = tomorrow
    }
}

public struct TodayLoad: Codable, Hashable, Sendable {
    /// Fitness.
    public var ctl: Double
    /// Fatigue.
    public var atl: Double
    /// Form.
    public var tsb: Double
    /// What the form means, such as "balanced".
    public var form: String

    public init(ctl: Double, atl: Double, tsb: Double, form: String) {
        self.ctl = ctl
        self.atl = atl
        self.tsb = tsb
        self.form = form
    }
}

public struct TodaySleep: Codable, Hashable, Sendable {
    /// The day the athlete woke up, YYYY-MM-DD.
    public var date: String
    public var durationMinutes: Double
    public var avgDurationMinutes7d: Double?

    public init(date: String, durationMinutes: Double, avgDurationMinutes7d: Double? = nil) {
        self.date = date
        self.durationMinutes = durationMinutes
        self.avgDurationMinutes7d = avgDurationMinutes7d
    }
}

/// What there is to judge the day by: facts, no score.
public struct TodayReadiness: Codable, Hashable, Sendable {
    /// The newest day with sleep, resting HR or HRV, YYYY-MM-DD.
    public var asOf: String?
    public var rhr: HealthMetric?
    public var hrv: HealthMetric?
    public var sleep: TodaySleep?

    public init(asOf: String? = nil, rhr: HealthMetric? = nil, hrv: HealthMetric? = nil, sleep: TodaySleep? = nil) {
        self.asOf = asOf
        self.rhr = rhr
        self.hrv = hrv
        self.sleep = sleep
    }
}

/// The day at a glance, in one short answer.
public struct TodayResponse: Codable, Hashable, Sendable {
    /// The current day in the training timezone, or in UTC without one.
    public var date: String
    public var timezone: String?
    public var plan: TodayPlan
    /// Nil while there is nothing to compute it from.
    public var load: TodayLoad?
    /// Nil without health data.
    public var readiness: TodayReadiness?
    public var unreadCheckins: Int

    public init(
        date: String, timezone: String? = nil, plan: TodayPlan, load: TodayLoad? = nil,
        readiness: TodayReadiness? = nil, unreadCheckins: Int
    ) {
        self.date = date
        self.timezone = timezone
        self.plan = plan
        self.load = load
        self.readiness = readiness
        self.unreadCheckins = unreadCheckins
    }
}
