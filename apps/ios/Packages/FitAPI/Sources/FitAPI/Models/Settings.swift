import Foundation

public struct CoachVerbosity: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let concise = Self(rawValue: "concise")
    public static let standard = Self(rawValue: "standard")
    public static let detailed = Self(rawValue: "detailed")

    public static let known: [Self] = [.concise, .standard, .detailed]
}

public struct WaxedChainReminderSettings: Codable, Hashable, Sendable {
    public var enabled: Bool
    public var thresholdKm: Double
    public var ntfyTopic: String
    public var accumulatedKm: Double
    public var remainingKm: Double
    public var lastNotifiedAt: Timestamp?

    public init(
        enabled: Bool, thresholdKm: Double, ntfyTopic: String, accumulatedKm: Double, remainingKm: Double,
        lastNotifiedAt: Timestamp? = nil
    ) {
        self.enabled = enabled
        self.thresholdKm = thresholdKm
        self.ntfyTopic = ntfyTopic
        self.accumulatedKm = accumulatedKm
        self.remainingKm = remainingKm
        self.lastNotifiedAt = lastNotifiedAt
    }
}

public struct WaxedChainReminderResponse: Codable, Hashable, Sendable {
    public var waxedChainReminder: WaxedChainReminderSettings

    public init(
        waxedChainReminder: WaxedChainReminderSettings
    ) {
        self.waxedChainReminder = waxedChainReminder
    }
}

public struct CoachModelSettings: Codable, Hashable, Sendable {
    public var coachModel: String

    public init(
        coachModel: String
    ) {
        self.coachModel = coachModel
    }
}

public struct OpenwearablesSettings: Codable, Hashable, Sendable {
    public var owUserId: String?

    public init(
        owUserId: String? = nil
    ) {
        self.owUserId = owUserId
    }
}

public struct HealthAutoExportSettings: Codable, Hashable, Sendable {
    /// Masked; the key is shown only once, when it is generated.
    public var apiKey: String?
    public var configured: Bool
    public var healthSource: HealthSource
    public var lastSyncAt: Timestamp?

    public init(
        apiKey: String? = nil, configured: Bool, healthSource: HealthSource, lastSyncAt: Timestamp? = nil
    ) {
        self.apiKey = apiKey
        self.configured = configured
        self.healthSource = healthSource
        self.lastSyncAt = lastSyncAt
    }
}

public struct ProactiveKinds: Codable, Hashable, Sendable {
    public var rideDebrief: Bool
    public var readiness: Bool
    public var missedWorkout: Bool

    public init(
        rideDebrief: Bool, readiness: Bool, missedWorkout: Bool
    ) {
        self.rideDebrief = rideDebrief
        self.readiness = readiness
        self.missedWorkout = missedWorkout
    }
}

public struct ProactiveSettings: Codable, Hashable, Sendable {
    public var enabled: Bool
    public var kinds: ProactiveKinds
    public var push: Bool
    /// "HH:MM" in the training timezone. Equal times turn quiet hours off.
    public var quietStart: String
    public var quietEnd: String
    public var maxPushesPerDay: Int
    /// Nil from a server that is older than this choice.
    public var pushOpens: CheckinPushTarget?

    public init(
        enabled: Bool, kinds: ProactiveKinds, push: Bool, quietStart: String, quietEnd: String, maxPushesPerDay: Int,
        pushOpens: CheckinPushTarget? = nil
    ) {
        self.enabled = enabled
        self.kinds = kinds
        self.push = push
        self.quietStart = quietStart
        self.quietEnd = quietEnd
        self.maxPushesPerDay = maxPushesPerDay
        self.pushOpens = pushOpens
    }
}

public struct UserSettingsResponse: Codable, Hashable, Sendable {
    public var waxedChainReminder: WaxedChainReminderSettings
    public var coachModel: CoachModelSettings
    public var coachVerbosity: CoachVerbosity
    public var coachInstructions: String
    public var coachOnboarded: Bool
    public var favoriteModels: [String]
    public var openwearables: OpenwearablesSettings
    public var planRefresh: PlanRefreshSettings
    public var proactive: ProactiveSettings
    public var healthAutoExport: HealthAutoExportSettings
    public var athleteProfile: AthleteProfile
    public var stravaAutoDescription: StravaDescriptionMode

    public init(
        waxedChainReminder: WaxedChainReminderSettings, coachModel: CoachModelSettings, coachVerbosity: CoachVerbosity,
        coachInstructions: String, coachOnboarded: Bool, favoriteModels: [String], openwearables: OpenwearablesSettings,
        planRefresh: PlanRefreshSettings, proactive: ProactiveSettings, healthAutoExport: HealthAutoExportSettings,
        athleteProfile: AthleteProfile, stravaAutoDescription: StravaDescriptionMode
    ) {
        self.waxedChainReminder = waxedChainReminder
        self.coachModel = coachModel
        self.coachVerbosity = coachVerbosity
        self.coachInstructions = coachInstructions
        self.coachOnboarded = coachOnboarded
        self.favoriteModels = favoriteModels
        self.openwearables = openwearables
        self.planRefresh = planRefresh
        self.proactive = proactive
        self.healthAutoExport = healthAutoExport
        self.athleteProfile = athleteProfile
        self.stravaAutoDescription = stravaAutoDescription
    }
}

public struct ProactiveKindsPatch: Codable, Hashable, Sendable {
    public var rideDebrief: Bool?
    public var readiness: Bool?
    public var missedWorkout: Bool?

    public init(
        rideDebrief: Bool? = nil, readiness: Bool? = nil, missedWorkout: Bool? = nil
    ) {
        self.rideDebrief = rideDebrief
        self.readiness = readiness
        self.missedWorkout = missedWorkout
    }
}

public struct UpdateProactiveSettingsBody: Codable, Hashable, Sendable {
    public var enabled: Bool?
    public var kinds: ProactiveKindsPatch?
    public var push: Bool?
    public var quietStart: String?
    public var quietEnd: String?
    public var maxPushesPerDay: Int?
    public var pushOpens: CheckinPushTarget?

    public init(
        enabled: Bool? = nil, kinds: ProactiveKindsPatch? = nil, push: Bool? = nil, quietStart: String? = nil,
        quietEnd: String? = nil, maxPushesPerDay: Int? = nil, pushOpens: CheckinPushTarget? = nil
    ) {
        self.enabled = enabled
        self.kinds = kinds
        self.push = push
        self.quietStart = quietStart
        self.quietEnd = quietEnd
        self.maxPushesPerDay = maxPushesPerDay
        self.pushOpens = pushOpens
    }
}

/// The settings to change. A nil field is left alone.
public struct UserSettingsPatch: Codable, Hashable, Sendable {
    public var ftp: Patch<Double>?
    public var maxHr: Patch<Double>?
    public var goalEventDate: Patch<String>?
    public var goalEventName: Patch<String>?
    public var goalDescription: Patch<String>?
    public var weeklyHours: Patch<Double>?
    public var focusAreas: [String]?
    public var location: Patch<String>?
    /// Waxed-chain reminder.
    public var enabled: Bool?
    public var thresholdKm: Double?
    public var ntfyTopic: String?
    public var coachModel: String?
    public var coachVerbosity: CoachVerbosity?
    public var coachInstructions: String?
    public var favoriteModels: [String]?
    public var owUserId: String?
    public var healthSource: HealthSource?
    public var planRefreshEnabled: Bool?
    public var proactive: UpdateProactiveSettingsBody?
    public var stravaAutoDescription: StravaDescriptionMode?

    public init(
        ftp: Patch<Double>? = nil, maxHr: Patch<Double>? = nil, goalEventDate: Patch<String>? = nil,
        goalEventName: Patch<String>? = nil, goalDescription: Patch<String>? = nil, weeklyHours: Patch<Double>? = nil,
        focusAreas: [String]? = nil, location: Patch<String>? = nil, enabled: Bool? = nil, thresholdKm: Double? = nil,
        ntfyTopic: String? = nil, coachModel: String? = nil, coachVerbosity: CoachVerbosity? = nil,
        coachInstructions: String? = nil, favoriteModels: [String]? = nil, owUserId: String? = nil,
        healthSource: HealthSource? = nil, planRefreshEnabled: Bool? = nil,
        proactive: UpdateProactiveSettingsBody? = nil, stravaAutoDescription: StravaDescriptionMode? = nil
    ) {
        self.ftp = ftp
        self.maxHr = maxHr
        self.goalEventDate = goalEventDate
        self.goalEventName = goalEventName
        self.goalDescription = goalDescription
        self.weeklyHours = weeklyHours
        self.focusAreas = focusAreas
        self.location = location
        self.enabled = enabled
        self.thresholdKm = thresholdKm
        self.ntfyTopic = ntfyTopic
        self.coachModel = coachModel
        self.coachVerbosity = coachVerbosity
        self.coachInstructions = coachInstructions
        self.favoriteModels = favoriteModels
        self.owUserId = owUserId
        self.healthSource = healthSource
        self.planRefreshEnabled = planRefreshEnabled
        self.proactive = proactive
        self.stravaAutoDescription = stravaAutoDescription
    }
}
