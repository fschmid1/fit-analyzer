import FitAPI
import Foundation
import Testing

@testable import FitCore

struct SettingsDraftTests {
    let profile = AthleteProfile(ftp: 260, goalEventName: "Fondo", focusAreas: ["climbing", "gravel"])

    private func json(_ patch: UserSettingsPatch) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return String(decoding: try encoder.encode(patch), as: UTF8.self)
    }

    @Test(arguments: [("vo2max", "VO2max"), ("time-trial", "Time trial"), ("gravel", "Gravel"), ("", "")])
    func namesFocusAreas(area: String, title: String) {
        #expect(ProfileDraft.focusTitle(area) == title)
    }

    @Test func sendsOnlyWhatChanged() throws {
        let base = ProfileDraft(profile)
        var draft = base
        #expect(try json(draft.patch(from: base)) == "{}")
        draft.ftp = "270"
        draft.goalEventName = "  "
        draft.location = " Berlin "
        #expect(try json(draft.patch(from: base)) == #"{"ftp":270,"goalEventName":null,"location":"Berlin"}"#)
    }

    @Test func keepsFocusAreasItDoesNotKnow() {
        let base = ProfileDraft(profile)
        var draft = base
        draft.focusAreas.insert("endurance")
        #expect(draft.patch(from: base).focusAreas == ["endurance", "climbing", "gravel"])
        draft.focusAreas.remove("endurance")
        #expect(draft == base)
    }

    @Test(arguments: ["0", "-5", "abc", "260.5", "0x10", "inf"])
    func refusesAnFTP(_ text: String) {
        var draft = ProfileDraft(profile)
        draft.ftp = text
        #expect(draft.problem != nil)
    }

    @Test func takesBothDecimalSeparatorsAndEmptyFields() {
        var draft = ProfileDraft(profile)
        draft.ftp = ""
        draft.weeklyHours = "8,5"
        #expect(draft.problem == nil)
        #expect(draft.patch(from: ProfileDraft(profile)).weeklyHours == .set(8.5))
        #expect(draft.patch(from: ProfileDraft(profile)).ftp == .clear)
    }

    @Test func proactiveKindsArePatchedOneByOne() throws {
        let base = ProactiveDraft(.sample)
        var draft = base
        draft.readiness.toggle()
        draft.quietStart = "21:30"
        #expect(
            try json(draft.patch(from: base)) == #"{"proactive":{"kinds":{"readiness":false},"quietStart":"21:30"}}"#)
        draft = base
        draft.ntfyTopic = "rides"
        #expect(try json(draft.patch(from: base)) == #"{"ntfyTopic":"rides"}"#)
    }

    @Test func chainReminderNeedsATopicAndADistance() throws {
        let base = ChainReminderDraft(.sample)
        var draft = base
        draft.enabled = true
        #expect(draft.problem?.contains("topic") == true)
        draft.ntfyTopic = "rides"
        #expect(draft.problem == nil)
        draft.thresholdKm = "0"
        #expect(draft.problem != nil)
        draft.thresholdKm = "250"
        #expect(try json(draft.patch(from: base)) == #"{"enabled":true,"ntfyTopic":"rides","thresholdKm":250}"#)
    }

    @Test func instructionsHaveALimit() {
        var draft = InstructionsDraft(.sample)
        draft.text = String(repeating: "a", count: 2000) + "  "
        #expect(draft.problem == nil)
        draft.text += "b"
        #expect(draft.problem != nil)
    }

    @Test func countsDaysToTheGoal() {
        let berlin = TimeZone(identifier: "Europe/Berlin")!
        let lateEvening = try! Date("2026-03-28T22:59:00Z", strategy: .iso8601)
        #expect(CalendarDay.daysUntil("2026-03-30", from: lateEvening, in: berlin) == 2)
        #expect(CalendarDay.daysUntil("2026-03-28", from: lateEvening, in: berlin) == 0)
        #expect(CalendarDay.countdown(days: -3) == "3 days ago")
        #expect(CalendarDay.daysUntil("soon") == nil)
    }

    @Test func readsAndWritesClockTimes() throws {
        for time in ["00:00", "07:05", "22:30"] { #expect(ClockTime.string(try #require(ClockTime.date(time))) == time) }
        #expect(ClockTime.date("24:00") == nil)
    }

    @Test func describesProfileChanges() {
        #expect(ProfileChangeText.value(.number(265)) == "265")
        #expect(ProfileChangeText.value(.null) == "—")
        #expect(ProfileChangeText.value(.array([.string("climbing"), .string("sprint")])) == "climbing, sprint")
        #expect(ProfileChangeText.value(.array([.object([:]), .object([:])])) == "2 items")
    }
}

extension UserSettingsResponse {
    static let sample = UserSettingsResponse(
        waxedChainReminder: WaxedChainReminderSettings(
            enabled: false, thresholdKm: 300, ntfyTopic: "", accumulatedKm: 0, remainingKm: 300),
        coachModel: CoachModelSettings(coachModel: "m"), coachVerbosity: .concise, coachInstructions: "",
        coachOnboarded: true, favoriteModels: [], openwearables: OpenwearablesSettings(),
        planRefresh: PlanRefreshSettings(enabled: false, lastStatus: PlanRefreshStatus(rawValue: "never")),
        proactive: ProactiveSettings(
            enabled: true, kinds: ProactiveKinds(rideDebrief: true, readiness: true, missedWorkout: true), push: true,
            quietStart: "22:00", quietEnd: "07:00", maxPushesPerDay: 2),
        healthAutoExport: HealthAutoExportSettings(configured: false, healthSource: .openwearables),
        athleteProfile: AthleteProfile(focusAreas: []), stravaAutoDescription: .off)
}
