import FitAPI
import Foundation

/// What is read from Apple Health. The raw values are stored on the phone.
public enum HealthKind: String, CaseIterable, Codable, Sendable {
    case sleep, restingHeartRate, hrv, respiratoryRate, spo2, wristTemperature, bodyTemperature, weight, workouts
    /// Too many samples to follow each one. It is only asked for about nights
    /// and workouts.
    case heartRate

    /// Whose changes the sync follows.
    public static let followed = allCases.filter { $0 != .heartRate }
}

public struct SleepSample: Hashable, Sendable {
    public enum Stage: Hashable, Sendable {
        case inBed, awake
        /// Asleep, by a source that does not tell stages.
        case asleep
        case core, deep, rem

        var isAsleep: Bool { self != .inBed && self != .awake }
        var isStaged: Bool { self == .core || self == .deep || self == .rem }
    }

    public var start: Date
    public var end: Date
    public var stage: Stage
    /// Which app or device recorded it.
    public var source: String
    /// Where the athlete was, if the source noted it.
    public var zone: TimeZone?

    public init(start: Date, end: Date, stage: Stage, source: String, zone: TimeZone? = nil) {
        self.start = start
        self.end = end
        self.stage = stage
        self.source = source
        self.zone = zone
    }
}

public struct WorkoutSample: Sendable {
    public var id: UUID
    /// Nil for a ride.
    public var sport: PlannedSport?
    public var start: Date
    public var end: Date
    /// Without pauses.
    public var activeSeconds: TimeInterval
    public var distanceMeters: Double?
    public var avgHeartRate: Double?
    public var maxHeartRate: Double?
    /// Which app or device recorded it.
    public var source: String
    public var zone: TimeZone?

    public init(
        id: UUID, sport: PlannedSport?, start: Date, end: Date, activeSeconds: TimeInterval,
        distanceMeters: Double? = nil, avgHeartRate: Double? = nil, maxHeartRate: Double? = nil, source: String,
        zone: TimeZone? = nil
    ) {
        self.id = id
        self.sport = sport
        self.start = start
        self.end = end
        self.activeSeconds = activeSeconds
        self.distanceMeters = distanceMeters
        self.avgHeartRate = avgHeartRate
        self.maxHeartRate = maxHeartRate
        self.source = source
        self.zone = zone
    }
}

/// One measurement that belongs to a night.
public struct NightlyValue: Sendable {
    public var end: Date
    public var value: Double
    public var zone: TimeZone?

    public init(end: Date, value: Double, zone: TimeZone? = nil) {
        self.end = end
        self.value = value
        self.zone = zone
    }
}

/// What happened to one kind of sample since an anchor.
public struct HealthChanges: Sendable {
    /// When the new samples were taken.
    public var added: [DateInterval]
    /// Apple Health does not say which day a deleted sample was from.
    public var deleted: [UUID]
    public var anchor: Data

    public init(added: [DateInterval] = [], deleted: [UUID] = [], anchor: Data) {
        self.added = added
        self.deleted = deleted
        self.anchor = anchor
    }
}

public enum HealthSourceError: Error, Equatable {
    /// The phone is locked, which encrypts Apple Health.
    case locked
    /// The permission sheet has not been answered yet.
    case notAsked
}

/// Apple Health as the sync sees it, so that everything above it can be tested
/// without a phone. Whatever finds nothing answers with nothing: a refused
/// permission looks the same as no data.
public protocol HealthSource: Sendable {
    /// A nil anchor stands for everything that started after `start`.
    func changes(of kind: HealthKind, since anchor: Data?, from start: Date) async throws -> HealthChanges
    func sleep(in interval: DateInterval) async throws -> [SleepSample]
    /// One value per calendar day (YYYY-MM-DD): the average, or for the weight
    /// the latest. In the units of `HealthSyncDay`, but SpO2 as a fraction.
    func dailyValues(of kind: HealthKind, in interval: DateInterval, zone: TimeZone) async throws -> [String: Double]
    func wristTemperatures(in interval: DateInterval) async throws -> [NightlyValue]
    func averageHeartRate(during intervals: [DateInterval]) async throws -> Double?
    func lowestHeartRate(in interval: DateInterval) async throws -> Double?
    /// Those that started in the interval.
    func workouts(in interval: DateInterval) async throws -> [WorkoutSample]
}
