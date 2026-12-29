import Foundation

public struct ActivitySummary: Codable, Hashable, Sendable {
    public var date: String
    public var totalTimerTime: Double
    public var totalDistanceKm: Double?
    public var avgPower: Double?
    public var normalizedPower: Double?
    public var maxPower: Double?
    public var avgHeartRate: Double?
    public var maxHeartRate: Double?
    public var avgCadence: Double?
    public var normalizedCadence: Double?
    public var totalWork: Double?
    public var peak1minPower: Double?
    public var peak5minPower: Double?
    public var peak20minPower: Double?
    public var locationCity: String?
    public var locationState: String?
    public var locationCountry: String?

    public init(
        date: String, totalTimerTime: Double, totalDistanceKm: Double? = nil, avgPower: Double? = nil,
        normalizedPower: Double? = nil, maxPower: Double? = nil, avgHeartRate: Double? = nil,
        maxHeartRate: Double? = nil, avgCadence: Double? = nil, normalizedCadence: Double? = nil,
        totalWork: Double? = nil, peak1minPower: Double? = nil, peak5minPower: Double? = nil,
        peak20minPower: Double? = nil, locationCity: String? = nil, locationState: String? = nil,
        locationCountry: String? = nil
    ) {
        self.date = date
        self.totalTimerTime = totalTimerTime
        self.totalDistanceKm = totalDistanceKm
        self.avgPower = avgPower
        self.normalizedPower = normalizedPower
        self.maxPower = maxPower
        self.avgHeartRate = avgHeartRate
        self.maxHeartRate = maxHeartRate
        self.avgCadence = avgCadence
        self.normalizedCadence = normalizedCadence
        self.totalWork = totalWork
        self.peak1minPower = peak1minPower
        self.peak5minPower = peak5minPower
        self.peak20minPower = peak20minPower
        self.locationCity = locationCity
        self.locationState = locationState
        self.locationCountry = locationCountry
    }
}

public struct LapMarker: Codable, Hashable, Sendable {
    public var startSeconds: Double
    public var endSeconds: Double
    public var avgPower: Double?
    public var avgHeartRate: Double?
    public var avgCadence: Double?

    public init(
        startSeconds: Double, endSeconds: Double, avgPower: Double? = nil, avgHeartRate: Double? = nil,
        avgCadence: Double? = nil
    ) {
        self.startSeconds = startSeconds
        self.endSeconds = endSeconds
        self.avgPower = avgPower
        self.avgHeartRate = avgHeartRate
        self.avgCadence = avgCadence
    }
}

public struct Interval: Codable, Hashable, Sendable {
    public var index: Int
    public var startSeconds: Double
    public var endSeconds: Double
    public var avgPower: Double?
    public var normalizedPower: Double?
    public var avgHeartRate: Double?
    public var avgCadence: Double?
    public var normalizedCadence: Double?
    public var duration: Double

    public init(
        index: Int, startSeconds: Double, endSeconds: Double, avgPower: Double? = nil, normalizedPower: Double? = nil,
        avgHeartRate: Double? = nil, avgCadence: Double? = nil, normalizedCadence: Double? = nil, duration: Double
    ) {
        self.index = index
        self.startSeconds = startSeconds
        self.endSeconds = endSeconds
        self.avgPower = avgPower
        self.normalizedPower = normalizedPower
        self.avgHeartRate = avgHeartRate
        self.avgCadence = avgCadence
        self.normalizedCadence = normalizedCadence
        self.duration = duration
    }

    /// Missing averages are sent as null, because the server stores intervals
    /// as they come and the web app expects the fields.
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(index, forKey: .index)
        try container.encode(startSeconds, forKey: .startSeconds)
        try container.encode(endSeconds, forKey: .endSeconds)
        try container.encode(avgPower, forKey: .avgPower)
        try container.encode(normalizedPower, forKey: .normalizedPower)
        try container.encode(avgHeartRate, forKey: .avgHeartRate)
        try container.encode(avgCadence, forKey: .avgCadence)
        try container.encode(normalizedCadence, forKey: .normalizedCadence)
        try container.encode(duration, forKey: .duration)
    }
}

/// One sample of a recorded ride.
public struct StoredRecord: Codable, Hashable, Sendable {
    public var timestamp: Timestamp
    public var elapsedSeconds: Double
    public var power: Double?
    public var heartRate: Double?
    public var cadence: Double?
    /// km/h
    public var speed: Double?
    public var gradient: Double?
    public var lat: Double?
    public var lng: Double?

    public init(
        timestamp: Timestamp, elapsedSeconds: Double, power: Double? = nil, heartRate: Double? = nil,
        cadence: Double? = nil, speed: Double? = nil, gradient: Double? = nil, lat: Double? = nil, lng: Double? = nil
    ) {
        self.timestamp = timestamp
        self.elapsedSeconds = elapsedSeconds
        self.power = power
        self.heartRate = heartRate
        self.cadence = cadence
        self.speed = speed
        self.gradient = gradient
        self.lat = lat
        self.lng = lng
    }
}

public struct ActivityListItem: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var summary: ActivitySummary
    public var createdAt: Timestamp
    public var stravaActivityId: String?
    public var wahooActivityId: String?

    public init(
        id: String, date: String, summary: ActivitySummary, createdAt: Timestamp, stravaActivityId: String? = nil,
        wahooActivityId: String? = nil
    ) {
        self.id = id
        self.date = date
        self.summary = summary
        self.createdAt = createdAt
        self.stravaActivityId = stravaActivityId
        self.wahooActivityId = wahooActivityId
    }
}

public struct StoredActivity: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var summary: ActivitySummary
    public var records: [StoredRecord]
    public var laps: [LapMarker]
    public var intervals: [Interval]
    public var intervalMinutes: String
    /// Pairs of start and end seconds.
    public var customRanges: [[Double]]
    public var createdAt: Timestamp
    /// The coach's report as markdown, once there is one.
    public var analysis: String?
    public var analysisToolCalls: [UIToolCall]?
    public var analysisStatus: AnalysisStatus?
    /// Set only while `analysisStatus` is `error`.
    public var analysisError: String?
    public var stravaActivityId: String?
    /// Nil when the ride is not linked to Strava.
    public var stravaDescription: StravaDescriptionState?

    public init(
        id: String, date: String, summary: ActivitySummary, records: [StoredRecord], laps: [LapMarker],
        intervals: [Interval], intervalMinutes: String, customRanges: [[Double]], createdAt: Timestamp,
        analysis: String? = nil, analysisToolCalls: [UIToolCall]? = nil, analysisStatus: AnalysisStatus? = nil,
        analysisError: String? = nil, stravaActivityId: String? = nil, stravaDescription: StravaDescriptionState? = nil
    ) {
        self.id = id
        self.date = date
        self.summary = summary
        self.records = records
        self.laps = laps
        self.intervals = intervals
        self.intervalMinutes = intervalMinutes
        self.customRanges = customRanges
        self.createdAt = createdAt
        self.analysis = analysis
        self.analysisToolCalls = analysisToolCalls
        self.analysisStatus = analysisStatus
        self.analysisError = analysisError
        self.stravaActivityId = stravaActivityId
        self.stravaDescription = stravaDescription
    }
}

/// Lifecycle of an activity analysis, which the server owns end to end.
public struct AnalysisStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let idle = Self(rawValue: "idle")
    public static let queued = Self(rawValue: "queued")
    public static let running = Self(rawValue: "running")
    public static let done = Self(rawValue: "done")
    public static let error = Self(rawValue: "error")

    public static let known: [Self] = [.idle, .queued, .running, .done, .error]
}

public struct UpdateIntervalsBody: Codable, Hashable, Sendable {
    public var intervals: [Interval]
    public var intervalMinutes: String
    public var customRanges: [[Double]]

    public init(
        intervals: [Interval], intervalMinutes: String, customRanges: [[Double]]
    ) {
        self.intervals = intervals
        self.intervalMinutes = intervalMinutes
        self.customRanges = customRanges
    }
}

/// A completed session that is not a ride, as intervals.icu summarises it.
public struct CrossTrainingSession: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    /// "HH:MM" local wall time.
    public var startTime: String?
    /// intervals.icu activity type, e.g. "WeightTraining".
    public var sport: String
    public var name: String
    public var durationSeconds: Double
    public var elapsedSeconds: Double?
    public var distanceKm: Double?
    public var avgHeartRate: Double?
    public var maxHeartRate: Double?
    public var trainingLoad: Double?
    public var kgLifted: Double?
    public var description: String?
    public var tags: [String]
    public var source: String
    public var createdAt: Timestamp

    public init(
        id: String, date: String, startTime: String? = nil, sport: String, name: String, durationSeconds: Double,
        elapsedSeconds: Double? = nil, distanceKm: Double? = nil, avgHeartRate: Double? = nil,
        maxHeartRate: Double? = nil, trainingLoad: Double? = nil, kgLifted: Double? = nil, description: String? = nil,
        tags: [String], source: String, createdAt: Timestamp
    ) {
        self.id = id
        self.date = date
        self.startTime = startTime
        self.sport = sport
        self.name = name
        self.durationSeconds = durationSeconds
        self.elapsedSeconds = elapsedSeconds
        self.distanceKm = distanceKm
        self.avgHeartRate = avgHeartRate
        self.maxHeartRate = maxHeartRate
        self.trainingLoad = trainingLoad
        self.kgLifted = kgLifted
        self.description = description
        self.tags = tags
        self.source = source
        self.createdAt = createdAt
    }
}

public struct HeatmapPoint: Codable, Hashable, Sendable {
    public var lat: Double
    public var lng: Double

    public init(
        lat: Double, lng: Double
    ) {
        self.lat = lat
        self.lng = lng
    }
}

public struct HeatmapResponse: Codable, Hashable, Sendable {
    public var points: [HeatmapPoint]
    /// Where in `points` each ride begins; nil from a server that does not say.
    public var rideStarts: [Int]?

    public init(
        points: [HeatmapPoint], rideStarts: [Int]? = nil
    ) {
        self.points = points
        self.rideStarts = rideStarts
    }
}

public struct ActivitiesResponse: Codable, Hashable, Sendable {
    public var activities: [ActivityListItem]

    public init(
        activities: [ActivityListItem]
    ) {
        self.activities = activities
    }
}

public struct CreatedActivityResponse: Codable, Hashable, Sendable, Identifiable {
    public var id: String

    public init(
        id: String
    ) {
        self.id = id
    }
}

public struct CrossTrainingSessionsResponse: Codable, Hashable, Sendable {
    public var sessions: [CrossTrainingSession]

    public init(
        sessions: [CrossTrainingSession]
    ) {
        self.sessions = sessions
    }
}
