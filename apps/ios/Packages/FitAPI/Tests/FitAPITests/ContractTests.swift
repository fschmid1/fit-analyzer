import Foundation
import Testing

@testable import FitAPI

/// Checks the Swift models against JSON that the server's types were checked
/// against. A failure here means `packages/shared` changed: update the models.
@Suite struct ContractTests {
    /// Decodes a value and encodes it again.
    typealias RoundTrip = @Sendable (JSONValue) throws -> JSONValue

    static let models: [String: RoundTrip] = [
        "ActivityListItem": roundTrip(ActivityListItem.self),
        "StoredActivity": roundTrip(StoredActivity.self),
        "CrossTrainingSession": roundTrip(CrossTrainingSession.self),
        "TrainingNote": roundTrip(TrainingNote.self),
        "PlanRefreshLogEntry": roundTrip(PlanRefreshLogEntry.self),
        "StatsResponse": roundTrip(StatsResponse.self),
        "HeatmapResponse": roundTrip(HeatmapResponse.self),
        "TrainerAttachment": roundTrip(TrainerAttachment.self),
        "TrainerMessage": roundTrip(TrainerMessage.self),
        "TrainerThread": roundTrip(TrainerThread.self),
        "TrainerChatHistory": roundTrip(TrainerChatHistory.self),
        "StravaDescriptionPreview": roundTrip(StravaDescriptionPreview.self),
        "StravaDescriptionPublishResponse": roundTrip(StravaDescriptionPublishResponse.self),
        "StravaEventsPage": roundTrip(StravaEventsPage.self),
        "RouteGpxResponse": roundTrip(RouteGpxResponse.self),
        "StravaStatus": roundTrip(StravaStatus.self),
        "WahooStatus": roundTrip(WahooStatus.self),
        "HealthSyncBody": roundTrip(HealthSyncBody.self),
        "HealthSyncStatus": roundTrip(HealthSyncStatus.self),
        "SyncResult": roundTrip(SyncResult.self),
        "GoogleCalendarStatus": roundTrip(GoogleCalendarStatus.self),
        "IntervalsIcuStatus": roundTrip(IntervalsIcuStatus.self),
        "IntervalsIcuSyncResult": roundTrip(IntervalsIcuSyncResult.self),
        "IgpsportStatus": roundTrip(IgpsportStatus.self),
        "IgpsportSyncResult": roundTrip(IgpsportSyncResult.self),
        "TrainingPlanResponse": roundTrip(TrainingPlanResponse.self),
        "TodayResponse": roundTrip(TodayResponse.self),
        "UserInfo": roundTrip(UserInfo.self),
        "UserSettingsResponse": roundTrip(UserSettingsResponse.self),
        "AthleteEstimatesResponse": roundTrip(AthleteEstimatesResponse.self),
        "ZonesResponse": roundTrip(ZonesResponse.self),
        "ProfileChangesResponse": roundTrip(ProfileChangesResponse.self),
        "CoachCheckin": roundTrip(CoachCheckin.self),
        "CoachCheckinsResponse": roundTrip(CoachCheckinsResponse.self),
        "ModelEntry": roundTrip(ModelEntry.self),
    ]

    static let enums: [String: [String]] = [
        "AnalysisStatus": AnalysisStatus.known.map(\.rawValue),
        "StravaDescriptionMode": StravaDescriptionMode.known.map(\.rawValue),
        "StravaDescriptionStatus": StravaDescriptionStatus.known.map(\.rawValue),
        "StravaDescriptionStateStatus": (StravaDescriptionStatus.known + [.idle]).map(\.rawValue),
        "StravaDescriptionActionResult": StravaDescriptionActionResult.known.map(\.rawValue),
        "HealthMetricStatus": HealthMetricStatus.known.map(\.rawValue),
        "TrainingNoteType": TrainingNoteType.known.map(\.rawValue),
        "TrainingNoteAuthor": TrainingNoteAuthor.known.map(\.rawValue),
        "UIToolCallStatus": UIToolCallStatus.known.map(\.rawValue),
        "PlanTargetId": PlanTargetId.known.map(\.rawValue),
        "IntervalsIcuBackfillStatus": IntervalsIcuBackfillStatus.known.map(\.rawValue),
        "PlanRefreshStatus": PlanRefreshStatus.known.map(\.rawValue),
        "ProfileChangeSource": ProfileChangeSource.known.map(\.rawValue),
        "CheckinKind": CheckinKind.known.map(\.rawValue),
        "CheckinStatus": CheckinStatus.known.map(\.rawValue),
        "CheckinPushStatus": CheckinPushStatus.known.map(\.rawValue),
        "CheckinPushTarget": CheckinPushTarget.known.map(\.rawValue),
        "CoachVerbosity": CoachVerbosity.known.map(\.rawValue),
        "TodayPlanStatus": TodayPlanStatus.known.map(\.rawValue),
        "PlannedSport": PlannedSport.known.map(\.rawValue),
        "WorkoutStepKind": WorkoutStepKind.known.map(\.rawValue),
        "WorkoutTargetMetric": WorkoutTargetMetric.known.map(\.rawValue),
        "Provider": Provider.known.map(\.rawValue),
        "TrainerRole": TrainerMessageRole.known.map(\.rawValue),
        "ZonesSource": ZonesSource.known.map(\.rawValue),
    ]

    /// Kept as plain strings, because the app does not tell their values apart.
    static let untypedEnums: Set<String> = ["FinishReason"]

    /// A field without a Swift property is lost on the way and fails this.
    @Test func modelsKeepEveryField() throws {
        let examples: [String: [JSONValue]] = try Fixture.load("types.json")
        #expect(Set(examples.keys) == Set(Self.models.keys))
        for (name, values) in examples.sorted(by: { $0.key < $1.key }) {
            let roundTrip = try #require(Self.models[name])
            #expect(!values.isEmpty)
            for value in values {
                #expect(throws: Never.self, "\(name)") {
                    let differences = Self.differences(try roundTrip(value).withoutNulls, value.withoutNulls)
                    #expect(differences.isEmpty, "\(name)")
                }
            }
        }
    }

    @Test func roundTripNoticesDrift() throws {
        let example: JSONValue = .object([
            "username": .string("a"), "email": .string("b"), "name": .string("c"), "added": .number(1),
        ])
        let roundTrip = try #require(Self.models["UserInfo"])
        let result = try roundTrip(example)
        #expect(Self.differences(result, example) == [".added"])
        #expect(throws: DecodingError.self) { try roundTrip(.object(["username": .string("a")])) }
    }

    @Test func enumsKnowEveryValue() throws {
        let unions: [String: [String]] = try Fixture.load("enums.json")
        #expect(Set(unions.keys) == Set(Self.enums.keys).union(Self.untypedEnums))
        for (name, values) in unions where !Self.untypedEnums.contains(name) {
            #expect(Set(values) == Set(Self.enums[name] ?? []), "\(name)")
        }
    }

    @Test func unknownValuesFromANewerServerSurvive() throws {
        let subject = try JSONDecoder().decode(CheckinSubject.self, from: Data(#"{"type":"week","week":"x"}"#.utf8))
        #expect(subject == .unknown(.object(["type": .string("week"), "week": .string("x")])))
        let item = try JSONDecoder().decode(WorkoutStepItem.self, from: Data(#"{"ramp":3}"#.utf8))
        #expect(item == .unknown(.object(["ramp": .number(3)])))
        let kinds = try JSONDecoder().decode([CheckinKind].self, from: Data(#"["weekly_review"]"#.utf8))
        #expect(kinds.map(\.rawValue) == ["weekly_review"])
    }

    @Test func workoutStepsAreRecognised() throws {
        let plans: [JSONValue] = try #require(
            try Fixture.load("types.json", as: [String: [JSONValue]].self)["TrainingPlanResponse"])
        let plan = try JSONDecoder().decode(TrainingPlanResponse.self, from: JSONEncoder().encode(plans[0]))
        let steps = plan.workouts.flatMap(\.steps)
        #expect(steps.contains { if case .step = $0 { true } else { false } })
        #expect(steps.contains { if case .repeat = $0 { true } else { false } })
        #expect(!steps.contains { if case .unknown = $0 { true } else { false } })
    }

    private static func roundTrip<Model: Codable>(_ type: Model.Type) -> RoundTrip {
        { value in
            let model = try JSONDecoder().decode(type, from: JSONEncoder().encode(value))
            return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(model))
        }
    }

    /// The paths at which two values differ.
    private static func differences(_ a: JSONValue?, _ b: JSONValue?, path: String = "") -> [String] {
        switch (a, b) {
        case (.object(let a), .object(let b)):
            Set(a.keys).union(b.keys).sorted().flatMap { differences(a[$0], b[$0], path: "\(path).\($0)") }
        case (.array(let a), .array(let b)) where a.count == b.count:
            zip(a, b).enumerated().flatMap { differences($1.0, $1.1, path: "\(path)[\($0)]") }
        default: a == b ? [] : [path]
        }
    }
}
