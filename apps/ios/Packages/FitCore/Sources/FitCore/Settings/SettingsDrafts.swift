import FitAPI
import Foundation

/// The editable copy of some settings. It is compared with the copy the edit
/// started from, so only what the athlete changed is sent and a change the
/// coach made meanwhile survives.
public protocol SettingsDraft: Equatable, Sendable {
    init(_ settings: UserSettingsResponse)
    /// Why it cannot be saved yet.
    var problem: String? { get }
    func patch(from base: Self) -> UserSettingsPatch
}

/// Nil when nothing changed.
private func change<Value: Equatable>(_ value: Value, from base: Value) -> Value? {
    value == base ? nil : value
}

private func textChange(_ text: String, from base: String) -> Patch<String>? {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text != base else { return nil }
    return text.isEmpty ? .clear : .set(text)
}

private func numberChange(_ text: String, from base: String) -> Patch<Double>? {
    guard text != base else { return nil }
    return NumberText.parse(text).map { .set($0) } ?? .clear
}

public struct ProfileDraft: SettingsDraft {
    public static let focusOptions = [
        "endurance", "threshold", "vo2max", "sprint", "climbing", "time-trial", "recovery",
    ]

    public static func focusTitle(_ area: String) -> String {
        area == "vo2max" ? "VO2max" : area.prefix(1).uppercased() + area.dropFirst().replacing("-", with: " ")
    }

    public var ftp: String
    public var maxHr: String
    public var weeklyHours: String
    /// YYYY-MM-DD, or empty.
    public var goalEventDate: String
    public var goalEventName: String
    public var goalDescription: String
    public var location: String
    public var focusAreas: Set<String>

    public init(_ settings: UserSettingsResponse) { self.init(settings.athleteProfile) }

    public init(_ profile: AthleteProfile) {
        ftp = NumberText.field(profile.ftp)
        maxHr = NumberText.field(profile.maxHr)
        weeklyHours = NumberText.field(profile.weeklyHours)
        goalEventDate = profile.goalEventDate ?? ""
        goalEventName = profile.goalEventName ?? ""
        goalDescription = profile.goalDescription ?? ""
        location = profile.location ?? ""
        focusAreas = Set(profile.focusAreas)
    }

    /// The known areas and any the coach came up with.
    public var focusChoices: [String] {
        Self.focusOptions + focusAreas.subtracting(Self.focusOptions).sorted()
    }

    public var problem: String? {
        func isBad(_ text: String, whole: Bool) -> Bool {
            guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { return false }
            guard let value = NumberText.parse(text), value > 0 else { return true }
            return whole && value != value.rounded()
        }
        if isBad(ftp, whole: true) { return "FTP must be a whole number of watts above 0." }
        if isBad(maxHr, whole: true) { return "Max HR must be a whole number of beats above 0." }
        if isBad(weeklyHours, whole: false) { return "Hours per week must be a number above 0." }
        return nil
    }

    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.ftp = numberChange(ftp, from: base.ftp)
        patch.maxHr = numberChange(maxHr, from: base.maxHr)
        patch.weeklyHours = numberChange(weeklyHours, from: base.weeklyHours)
        patch.goalEventDate = textChange(goalEventDate, from: base.goalEventDate)
        patch.goalEventName = textChange(goalEventName, from: base.goalEventName)
        patch.goalDescription = textChange(goalDescription, from: base.goalDescription)
        patch.location = textChange(location, from: base.location)
        patch.focusAreas = focusAreas == base.focusAreas ? nil : focusChoices.filter(focusAreas.contains)
        return patch
    }
}

public struct ProactiveDraft: SettingsDraft {
    public var enabled: Bool
    public var rideDebrief: Bool
    public var readiness: Bool
    public var missedWorkout: Bool
    public var push: Bool
    /// "HH:MM"
    public var quietStart: String
    public var quietEnd: String
    public var maxPushesPerDay: Int
    /// Nil when the server does not offer the choice.
    public var pushOpens: CheckinPushTarget?
    public var ntfyTopic: String

    public init(_ settings: UserSettingsResponse) {
        let proactive = settings.proactive
        enabled = proactive.enabled
        rideDebrief = proactive.kinds.rideDebrief
        readiness = proactive.kinds.readiness
        missedWorkout = proactive.kinds.missedWorkout
        push = proactive.push
        quietStart = proactive.quietStart
        quietEnd = proactive.quietEnd
        maxPushesPerDay = proactive.maxPushesPerDay
        pushOpens = proactive.pushOpens
        ntfyTopic = settings.waxedChainReminder.ntfyTopic
    }

    public var problem: String? { nil }

    public func patch(from base: Self) -> UserSettingsPatch {
        var kinds = ProactiveKindsPatch()
        kinds.rideDebrief = change(rideDebrief, from: base.rideDebrief)
        kinds.readiness = change(readiness, from: base.readiness)
        kinds.missedWorkout = change(missedWorkout, from: base.missedWorkout)
        var proactive = UpdateProactiveSettingsBody()
        proactive.enabled = change(enabled, from: base.enabled)
        proactive.kinds = kinds == ProactiveKindsPatch() ? nil : kinds
        proactive.push = change(push, from: base.push)
        proactive.quietStart = change(quietStart, from: base.quietStart)
        proactive.quietEnd = change(quietEnd, from: base.quietEnd)
        proactive.maxPushesPerDay = change(maxPushesPerDay, from: base.maxPushesPerDay)
        proactive.pushOpens = pushOpens == base.pushOpens ? nil : pushOpens
        var patch = UserSettingsPatch()
        patch.proactive = proactive == UpdateProactiveSettingsBody() ? nil : proactive
        patch.ntfyTopic = change(ntfyTopic, from: base.ntfyTopic)
        return patch
    }
}

public struct ChainReminderDraft: SettingsDraft {
    public var enabled: Bool
    public var thresholdKm: String
    public var ntfyTopic: String

    public init(_ settings: UserSettingsResponse) {
        enabled = settings.waxedChainReminder.enabled
        thresholdKm = NumberText.field(settings.waxedChainReminder.thresholdKm)
        ntfyTopic = settings.waxedChainReminder.ntfyTopic
    }

    public var problem: String? {
        guard let km = NumberText.parse(thresholdKm), km >= 1, km == km.rounded() else {
            return "The distance must be a whole number of kilometres above 0."
        }
        if enabled, ntfyTopic.trimmingCharacters(in: .whitespaces).isEmpty {
            return "Reminders need an ntfy topic to be sent to."
        }
        return nil
    }

    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.enabled = change(enabled, from: base.enabled)
        patch.thresholdKm = change(thresholdKm, from: base.thresholdKm).flatMap(NumberText.parse)
        patch.ntfyTopic = change(ntfyTopic, from: base.ntfyTopic)
        return patch
    }
}

public struct InstructionsDraft: SettingsDraft {
    public static let maxLength = 2000

    public var text: String

    public init(_ settings: UserSettingsResponse) { text = settings.coachInstructions }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Counted like the server does, in UTF-16 units.
    public var length: Int { trimmed.utf16.count }

    public var problem: String? {
        length > Self.maxLength ? "The instructions can have at most \(Self.maxLength) characters." : nil
    }

    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.coachInstructions = change(trimmed, from: base.text)
        return patch
    }
}

public struct VerbosityDraft: SettingsDraft {
    public var verbosity: CoachVerbosity

    public init(_ settings: UserSettingsResponse) { verbosity = settings.coachVerbosity }

    public var problem: String? { nil }

    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.coachVerbosity = change(verbosity, from: base.verbosity)
        return patch
    }
}

public struct ModelDraft: SettingsDraft {
    public var model: String

    public init(_ settings: UserSettingsResponse) { model = settings.coachModel.coachModel }

    public var problem: String? { nil }

    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.coachModel = change(model, from: base.model)
        return patch
    }
}

public struct PlanRefreshDraft: SettingsDraft {
    public var enabled: Bool
    public var ntfyTopic: String

    public init(_ settings: UserSettingsResponse) {
        enabled = settings.planRefresh.enabled
        ntfyTopic = settings.waxedChainReminder.ntfyTopic
    }

    public var problem: String? { nil }

    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.planRefreshEnabled = change(enabled, from: base.enabled)
        patch.ntfyTopic = change(ntfyTopic, from: base.ntfyTopic)
        return patch
    }
}

public struct OpenWearablesDraft: SettingsDraft {
    public var userId: String

    public init(_ settings: UserSettingsResponse) { userId = settings.openwearables.owUserId ?? "" }

    public var problem: String? { nil }

    /// An empty id turns the integration off.
    public func patch(from base: Self) -> UserSettingsPatch {
        var patch = UserSettingsPatch()
        patch.owUserId = change(userId, from: base.userId)
        return patch
    }
}
