import Foundation

/// One night, under the calendar day it ended on.
public struct HealthSyncSleep: Codable, Hashable, Sendable {
    /// Minutes asleep, over all segments of the night.
    public var durationMinutes: Double
    public var inBedMinutes: Double?
    public var stages: SleepStages?
    public var start: Timestamp
    public var end: Timestamp

    public init(
        durationMinutes: Double, inBedMinutes: Double? = nil, stages: SleepStages? = nil, start: Timestamp,
        end: Timestamp
    ) {
        self.durationMinutes = durationMinutes
        self.inBedMinutes = inBedMinutes
        self.stages = stages
        self.start = start
        self.end = end
    }
}

/// The values of a `HealthSyncDay`, by their names in JSON.
public enum HealthSyncValue: String, Codable, CaseIterable, Sendable {
    case restingHeartRate, sleepHeartRate, morningHeartRate, hrvMs, respiratoryRate, spo2, temperatureC, weightKg, sleep
}

/// One calendar day of Apple Health. Nil means that it gave nothing, which it
/// also does when reading is not allowed; the server then keeps what it has,
/// unless the value is `cleared`.
public struct HealthSyncDay: Codable, Hashable, Sendable {
    /// YYYY-MM-DD in the phone's timezone.
    public var date: String
    /// Apple's own resting heart rate.
    public var restingHeartRate: Double?
    /// Average heart rate while asleep.
    public var sleepHeartRate: Double?
    /// Lowest heart rate in the 30 minutes after waking.
    public var morningHeartRate: Double?
    /// Daily average SDNN.
    public var hrvMs: Double?
    public var respiratoryRate: Double?
    /// Percent, 0 to 100.
    public var spo2: Double?
    public var temperatureC: Double?
    public var weightKg: Double?
    public var sleep: HealthSyncSleep?
    /// Values that were sent before and whose samples were deleted. Nil rather
    /// than empty.
    public private(set) var cleared: [HealthSyncValue]?

    public init(
        date: String, restingHeartRate: Double? = nil, sleepHeartRate: Double? = nil, morningHeartRate: Double? = nil,
        hrvMs: Double? = nil, respiratoryRate: Double? = nil, spo2: Double? = nil, temperatureC: Double? = nil,
        weightKg: Double? = nil, sleep: HealthSyncSleep? = nil, cleared: Set<HealthSyncValue> = []
    ) {
        self.date = date
        self.restingHeartRate = restingHeartRate
        self.sleepHeartRate = sleepHeartRate
        self.morningHeartRate = morningHeartRate
        self.hrvMs = hrvMs
        self.respiratoryRate = respiratoryRate
        self.spo2 = spo2
        self.temperatureC = temperatureC
        self.weightKg = weightKg
        self.sleep = sleep
        clear(cleared)
    }

    /// Replaces what was cleared before.
    public mutating func clear(_ values: Set<HealthSyncValue>) {
        cleared = values.isEmpty ? nil : HealthSyncValue.allCases.filter(values.contains)
    }

    /// As the contract has it: a value is null, only `cleared` can be absent.
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(date, forKey: .date)
        try container.encode(restingHeartRate, forKey: .restingHeartRate)
        try container.encode(sleepHeartRate, forKey: .sleepHeartRate)
        try container.encode(morningHeartRate, forKey: .morningHeartRate)
        try container.encode(hrvMs, forKey: .hrvMs)
        try container.encode(respiratoryRate, forKey: .respiratoryRate)
        try container.encode(spo2, forKey: .spo2)
        try container.encode(temperatureC, forKey: .temperatureC)
        try container.encode(weightKg, forKey: .weightKg)
        try container.encode(sleep, forKey: .sleep)
        try container.encodeIfPresent(cleared, forKey: .cleared)
    }
}

/// A finished workout other than a ride; rides arrive as recordings.
public struct HealthSyncWorkout: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var sport: PlannedSport
    /// YYYY-MM-DD and HH:MM on the phone's clock.
    public var date: String
    public var startTime: String
    /// Without pauses.
    public var durationSeconds: Double
    public var elapsedSeconds: Double
    public var distanceKm: Double?
    public var avgHeartRate: Double?
    public var maxHeartRate: Double?

    public init(
        id: String, sport: PlannedSport, date: String, startTime: String, durationSeconds: Double,
        elapsedSeconds: Double, distanceKm: Double? = nil, avgHeartRate: Double? = nil, maxHeartRate: Double? = nil
    ) {
        self.id = id
        self.sport = sport
        self.date = date
        self.startTime = startTime
        self.durationSeconds = durationSeconds
        self.elapsedSeconds = elapsedSeconds
        self.distanceKm = distanceKm
        self.avgHeartRate = avgHeartRate
        self.maxHeartRate = maxHeartRate
    }
}

/// Repeating a body changes nothing, so it may be sent again.
public struct HealthSyncBody: Codable, Hashable, Sendable {
    /// The most the server takes at once.
    public static let maxDays = 100
    public static let maxWorkouts = 500

    public var days: [HealthSyncDay]
    public var workouts: [HealthSyncWorkout]
    public var deletedWorkoutIds: [String]

    public init(days: [HealthSyncDay] = [], workouts: [HealthSyncWorkout] = [], deletedWorkoutIds: [String] = []) {
        self.days = days
        self.workouts = workouts
        self.deletedWorkoutIds = deletedWorkoutIds
    }
}

public struct HealthSyncStatus: Codable, Hashable, Sendable {
    /// Nil before the first upload.
    public var lastSyncAt: Timestamp?
    /// Newest day with sleep, resting heart rate or HRV.
    public var newestDate: String?

    public init(lastSyncAt: Timestamp? = nil, newestDate: String? = nil) {
        self.lastSyncAt = lastSyncAt
        self.newestDate = newestDate
    }
}
