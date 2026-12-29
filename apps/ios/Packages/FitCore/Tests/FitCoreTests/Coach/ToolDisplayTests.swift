import FitAPI
import Foundation
import Testing

@testable import FitCore

func coachFixture<Value: Decodable>(_ name: String, as type: Value.Type = Value.self) throws -> Value {
    let url = try #require(Bundle.module.url(forResource: "Fixtures/\(name)", withExtension: "json"))
    return try JSONDecoder().decode(type, from: Data(contentsOf: url))
}

@Suite struct ToolDisplayTests {
    /// A call as the server's tools answered it, and the text the web app's
    /// card shows for it. How it was made: see the README next to it.
    struct Example: Decodable {
        let call: UIToolCall
        let web: [String]
    }

    static func examples() throws -> [String: Example] {
        let all: [Example] = try coachFixture("toolDisplays")
        return Dictionary(uniqueKeysWithValues: all.map { ($0.call.name, $0) })
    }

    static let tools = [
        "training_load", "power_curve", "weather_history", "zone_analysis", "activity_lookup", "event_countdown",
        "trend_analysis", "workout_generator", "cardiac_drift", "ride_recommendation", "highlight_chart",
        "update_profile", "set_zones", "reset_zones", "sync_training_plan", "remove_planned_workouts",
    ]

    /// Every figure on a card is one the web app shows as well.
    @Test(arguments: tools) func saysWhatTheWebAppSays(_ tool: String) throws {
        let example = try #require(try Self.examples()[tool])
        let display = try #require(ToolDisplay(example.call))
        let web = Self.squeezed(example.web.joined())
            // Two bugs of the web cards: escapes printed as they are, and a
            // top zone that ends in "null".
            .replacingOccurrences(of: "\\u00B0", with: "°").replacingOccurrences(of: "\\u00B2", with: "²")
            .replacing(/–null(W|bpm)/) { "\($0.1)+" }
        let texts = Self.texts(display)
        #expect(!texts.isEmpty || tool == "reset_zones")
        for text in texts { #expect(web.contains(Self.squeezed(text)), "\(text)") }
    }

    @Test func readsTheSeriesOfACharts() throws {
        let examples = try Self.examples()
        guard case .trainingLoad(let load) = ToolDisplay(try #require(examples["training_load"]).call),
            case .trend(let trend) = ToolDisplay(try #require(examples["trend_analysis"]).call),
            case .powerCurve(let curve) = ToolDisplay(try #require(examples["power_curve"]).call)
        else {
            Issue.record("Unreadable")
            return
        }
        #expect(load.days.count == 42)
        #expect(load.days.first?.fitness == 9.2)
        #expect(trend.points.map(\.value) == [242, 210, 224, 193, 205, 248, 221, 236, 236])
        #expect(trend.points.allSatisfy { $0.average != nil })
        #expect(curve.points.count == 7)
        #expect(curve.maximum == 318)
    }

    @Test(arguments: tools.filter { $0 != "reset_zones" }) func unreadablePayloadsAreNoCard(_ tool: String) {
        let payloads: [JSONValue] = [
            .null, .string("text"), .array([]), .object([:]), .number(1),
            .object([
                "current": .string("?"), "durations": .object([:]), "summary": .number(1), "values": .array([.null]),
                "blocks": .array([.string("x")]), "targets": .array([]), "updated": .array([]),
                "powerZones": .array([.object(["name": .number(1)])]), "intervals": .null,
                "startSeconds": .number(9), "endSeconds": .number(3),
            ]),
        ]
        for payload in payloads { #expect(ToolDisplay(tool: tool, display: payload) == nil) }
    }

    @Test func toolsWithoutACardAndFailedCalls() throws {
        #expect(ToolDisplay(tool: "web_fetch", display: .object([:])) == nil)
        var call = try #require(try Self.examples()["power_curve"]).call
        call.status = .error
        #expect(ToolDisplay(call) == nil)
        call.status = .done
        call.result = nil
        #expect(ToolDisplay(call) == nil)
    }

    @Test func missingPartsLeaveTheRest() throws {
        let zones = JSONValue.object([
            "powerZones": .array([.object(["zone": .string("Z1"), "seconds": .number(30)]), .string("broken")])
        ])
        guard case .zoneAnalysis(let analysis) = ToolDisplay(tool: "zone_analysis", display: zones) else {
            Issue.record("Unreadable")
            return
        }
        #expect(analysis.powerZones.map(\.time) == ["30s (0%)"])
        #expect(analysis.hrZones.isEmpty)
        #expect(analysis.powerTitle == "Power zones")
    }

    @Test func aPlanSyncThatDidNothingIsNoCard() {
        let target = JSONValue.object([
            "target": .string("google"), "created": .array([]), "updated": .array([]), "skipped": .array([]),
            "deleted": .number(0), "skippedEdits": .number(2), "errors": .array([]),
        ])
        #expect(ToolDisplay(tool: "sync_training_plan", display: .object(["targets": .array([target])])) == nil)
    }

    /// Expected values from running `toFixed` in JavaScript.
    @Test(arguments: [
        (0.25, 1, "0.3"), (1.45, 1, "1.4"), (-0.25, 1, "-0.3"), (1.005, 2, "1.00"), (2.5, 0, "3"), (8.2, 1, "8.2"),
        (0.335828458243125, 1, "0.3"),
    ]) func roundsLikeToFixed(_ value: Double, _ places: Int, _ expected: String) {
        #expect(ToolText.fixed(value, places) == expected)
    }

    @Test func writesTimes() {
        #expect(ToolText.elapsed(3661) == "1:01:01")
        #expect(ToolText.elapsed(59.6) == "1:00")
        #expect(ToolText.minutesAndSeconds(3725) == "62:05")
        #expect(ToolText.hoursAndMinutes(7500) == "2h 5m")
        #expect(ToolText.duration(90) == "1m 30s")
        #expect(ToolText.duration(300) == "5m")
        #expect(ToolText.duration(300, whole: true) == "5m 0s")
        #expect(ToolText.compass(350) == "N")
        #expect(ToolText.day("2026-12-30") == "Wed 30 Dec")
        #expect(ToolText.day("soon") == "soon")
    }

    private static func squeezed(_ text: String) -> String { text.filter { !$0.isWhitespace } }

    private static func texts(_ display: ToolDisplay) -> [String] {
        func facts(_ facts: [ToolFact]) -> [String] { facts.map { "\($0.name) \($0.value)" } }
        func plan(_ targets: [PlanTargetChanges]) -> [String] {
            targets.flatMap { target in
                [target.name, target.summary].compactMap { $0 } + target.changes.flatMap(\.rows) + target.errors
            }
        }
        return switch display {
        case .trainingLoad(let load):
            ["CTL \(load.ctl)", "ATL \(load.atl)", "TSB \(load.tsb) (\(load.form ?? ""))", load.summary]
        case .powerCurve(let curve):
            [curve.date] + curve.points.map { "\($0.label) \($0.watts) \($0.percent ?? "")" }
        case .weather(let weather): [weather.title] + facts(weather.facts)
        case .zoneAnalysis(let zones):
            [zones.powerTitle, zones.hrTitle] + (zones.powerZones + zones.hrZones).map { "\($0.name) \($0.time)" }
        case .activityLookup(let ride):
            [ride.date] + facts(ride.facts) + ride.peaks.map { "\($0.name)=\($0.value)" }
                + [ride.intervals].compactMap { $0 }
        case .eventCountdown(let event):
            [event.name, event.date, "\(event.days) days (\(event.weeks ?? ""))", event.phase, event.advice]
                .compactMap { $0 }
        case .trend(let trend): [trend.metric, trend.direction, trend.summary]
        case .workout(let workout):
            [workout.focus, workout.summary, "Warmup: \(workout.warmup ?? "")", "Cooldown: \(workout.cooldown ?? "")"]
                + workout.intervals.map { "\($0.name) \($0.target) \($0.rest ?? "")" }
        case .cardiacDrift(let drift):
            drift.blocks.map { "\($0.range) \($0.effort) \($0.watts) Drift: \($0.drift) (\($0.interpretation))" }
        case .rideRecommendation(let ride): [ride.recommendation, ride.rationale] + ride.facts
        case .highlight(let highlight): [highlight.rangeText, highlight.label ?? ""]
        case .profile(let profile): profile.items
        case .zones(let zones): (zones.power + zones.heartRate).map { "\($0.name): \($0.value)" }
        case .zonesReset: []
        case .planSync(let sync): plan(sync.targets) + sync.errors
        case .planRemoval(let removal): plan(removal.targets)
        }
    }
}
