import Foundation

public struct SleepStages: Codable, Hashable, Sendable {
    public var awakeMinutes: Double
    public var lightMinutes: Double
    public var deepMinutes: Double
    public var remMinutes: Double

    public init(
        awakeMinutes: Double, lightMinutes: Double, deepMinutes: Double, remMinutes: Double
    ) {
        self.awakeMinutes = awakeMinutes
        self.lightMinutes = lightMinutes
        self.deepMinutes = deepMinutes
        self.remMinutes = remMinutes
    }
}

public struct RecentNight: Codable, Hashable, Sendable {
    public var date: String
    public var durationMinutes: Double
    public var durationFormatted: String
    public var quality: String?
    public var efficiencyPercent: Double?
    public var stages: SleepStages?

    public init(
        date: String, durationMinutes: Double, durationFormatted: String, quality: String? = nil,
        efficiencyPercent: Double? = nil, stages: SleepStages? = nil
    ) {
        self.date = date
        self.durationMinutes = durationMinutes
        self.durationFormatted = durationFormatted
        self.quality = quality
        self.efficiencyPercent = efficiencyPercent
        self.stages = stages
    }
}

public struct HealthMetricStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let normal = Self(rawValue: "normal")
    public static let lower = Self(rawValue: "lower")
    public static let higher = Self(rawValue: "higher")
    public static let elevated = Self(rawValue: "elevated")

    public static let known: [Self] = [.normal, .lower, .higher, .elevated]
}

public struct HealthMetric: Codable, Hashable, Sendable {
    public var current: Double?
    public var trend7d: Double?
    public var status: HealthMetricStatus

    public init(
        current: Double? = nil, trend7d: Double? = nil, status: HealthMetricStatus
    ) {
        self.current = current
        self.trend7d = trend7d
        self.status = status
    }
}

public struct HealthSleep: Codable, Hashable, Sendable {
    public var recentNights: [RecentNight]
    public var avgDurationMinutes7d: Double?
    public var avgDurationFormatted7d: String?
    public var avgEfficiencyPercent7d: Double?
    public var avgStages7d: SleepStages?

    public init(
        recentNights: [RecentNight], avgDurationMinutes7d: Double? = nil, avgDurationFormatted7d: String? = nil,
        avgEfficiencyPercent7d: Double? = nil, avgStages7d: SleepStages? = nil
    ) {
        self.recentNights = recentNights
        self.avgDurationMinutes7d = avgDurationMinutes7d
        self.avgDurationFormatted7d = avgDurationFormatted7d
        self.avgEfficiencyPercent7d = avgEfficiencyPercent7d
        self.avgStages7d = avgStages7d
    }
}

public struct BodyComposition: Codable, Hashable, Sendable {
    public var weightKg: Double?
    public var asOf: String?

    public init(
        weightKg: Double? = nil, asOf: String? = nil
    ) {
        self.weightKg = weightKg
        self.asOf = asOf
    }
}

public struct HealthData: Codable, Hashable, Sendable {
    public var rhr: HealthMetric?
    public var hrv: HealthMetric?
    public var respiratoryRate: HealthMetric?
    public var spo2: HealthMetric?
    public var temperature: HealthMetric?
    public var morningHeartRate: HealthMetric?
    public var sleep: HealthSleep?
    public var bodyComposition: BodyComposition?

    public init(
        rhr: HealthMetric? = nil, hrv: HealthMetric? = nil, respiratoryRate: HealthMetric? = nil,
        spo2: HealthMetric? = nil, temperature: HealthMetric? = nil, morningHeartRate: HealthMetric? = nil,
        sleep: HealthSleep? = nil, bodyComposition: BodyComposition? = nil
    ) {
        self.rhr = rhr
        self.hrv = hrv
        self.respiratoryRate = respiratoryRate
        self.spo2 = spo2
        self.temperature = temperature
        self.morningHeartRate = morningHeartRate
        self.sleep = sleep
        self.bodyComposition = bodyComposition
    }
}

public struct HealthHistoryEntry: Codable, Hashable, Sendable {
    public var date: String
    public var rhr: Double?
    public var hrv: Double?
    public var respiratoryRate: Double?
    public var spo2: Double?
    public var temperature: Double?
    public var morningHeartRate: Double?
    public var sleepDurationMinutes: Double?
    public var sleepEfficiencyPercent: Double?
    public var deepMinutes: Double?
    public var remMinutes: Double?

    public init(
        date: String, rhr: Double? = nil, hrv: Double? = nil, respiratoryRate: Double? = nil, spo2: Double? = nil,
        temperature: Double? = nil, morningHeartRate: Double? = nil, sleepDurationMinutes: Double? = nil,
        sleepEfficiencyPercent: Double? = nil, deepMinutes: Double? = nil, remMinutes: Double? = nil
    ) {
        self.date = date
        self.rhr = rhr
        self.hrv = hrv
        self.respiratoryRate = respiratoryRate
        self.spo2 = spo2
        self.temperature = temperature
        self.morningHeartRate = morningHeartRate
        self.sleepDurationMinutes = sleepDurationMinutes
        self.sleepEfficiencyPercent = sleepEfficiencyPercent
        self.deepMinutes = deepMinutes
        self.remMinutes = remMinutes
    }
}

public struct ActivityStats: Codable, Hashable, Sendable {
    public var count: Int
    public var totalDurationSeconds: Double
    public var totalDurationFormatted: String
    public var totalDistanceKm: Double?
    public var avgPower: Double?
    public var normalizedPower: Double?
    public var maxPower: Double?
    public var avgHeartRate: Double?
    public var maxHeartRate: Double?
    public var avgCadence: Double?
    public var normalizedCadence: Double?
    public var peak1minPower: Double?
    public var peak5minPower: Double?
    public var peak20minPower: Double?
    public var totalWork: Double?

    public init(
        count: Int, totalDurationSeconds: Double, totalDurationFormatted: String, totalDistanceKm: Double? = nil,
        avgPower: Double? = nil, normalizedPower: Double? = nil, maxPower: Double? = nil, avgHeartRate: Double? = nil,
        maxHeartRate: Double? = nil, avgCadence: Double? = nil, normalizedCadence: Double? = nil,
        peak1minPower: Double? = nil, peak5minPower: Double? = nil, peak20minPower: Double? = nil,
        totalWork: Double? = nil
    ) {
        self.count = count
        self.totalDurationSeconds = totalDurationSeconds
        self.totalDurationFormatted = totalDurationFormatted
        self.totalDistanceKm = totalDistanceKm
        self.avgPower = avgPower
        self.normalizedPower = normalizedPower
        self.maxPower = maxPower
        self.avgHeartRate = avgHeartRate
        self.maxHeartRate = maxHeartRate
        self.avgCadence = avgCadence
        self.normalizedCadence = normalizedCadence
        self.peak1minPower = peak1minPower
        self.peak5minPower = peak5minPower
        self.peak20minPower = peak20minPower
        self.totalWork = totalWork
    }
}

public struct HealthSource: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let openwearables = Self(rawValue: "openwearables")
    public static let healthAutoExport = Self(rawValue: "health_auto_export")
    public static let auto = Self(rawValue: "auto")

    public static let known: [Self] = [.openwearables, .healthAutoExport, .auto]
}

public struct StatsResponse: Codable, Hashable, Sendable {
    public var health: HealthData?
    public var activityStats: ActivityStats
    /// Never `auto`: the source that answered.
    public var sourceUsed: HealthSource?
    public var lastSyncAt: Timestamp?
    public var history: [HealthHistoryEntry]
    public var estimatedFtp: Double?
    public var estimatedVo2max: Double?

    public init(
        health: HealthData? = nil, activityStats: ActivityStats, sourceUsed: HealthSource? = nil,
        lastSyncAt: Timestamp? = nil, history: [HealthHistoryEntry], estimatedFtp: Double? = nil,
        estimatedVo2max: Double? = nil
    ) {
        self.health = health
        self.activityStats = activityStats
        self.sourceUsed = sourceUsed
        self.lastSyncAt = lastSyncAt
        self.history = history
        self.estimatedFtp = estimatedFtp
        self.estimatedVo2max = estimatedVo2max
    }
}

public struct HaeStatus: Codable, Hashable, Sendable {
    public var configured: Bool
    public var lastSyncAt: Timestamp?
    public var healthSource: HealthSource?

    public init(
        configured: Bool, lastSyncAt: Timestamp? = nil, healthSource: HealthSource? = nil
    ) {
        self.configured = configured
        self.lastSyncAt = lastSyncAt
        self.healthSource = healthSource
    }
}

public struct HaeKeyResponse: Codable, Hashable, Sendable {
    public var apiKey: String

    public init(
        apiKey: String
    ) {
        self.apiKey = apiKey
    }
}
