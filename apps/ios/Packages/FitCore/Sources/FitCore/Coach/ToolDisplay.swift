import FitAPI
import Foundation

/// The payload of a tool card, read from the free-form JSON a tool returns. It
/// is nil for a tool without a card of its own and for a payload that does not
/// say enough; the card then shows the tool's plain text.
public enum ToolDisplay: Equatable, Sendable {
    case trainingLoad(TrainingLoadDisplay)
    case powerCurve(PowerCurveDisplay)
    case weather(WeatherDisplay)
    case zoneAnalysis(ZoneAnalysisDisplay)
    case activityLookup(ActivityLookupDisplay)
    case eventCountdown(EventCountdownDisplay)
    case trend(TrendDisplay)
    case workout(WorkoutDisplay)
    case cardiacDrift(CardiacDriftDisplay)
    case rideRecommendation(RideRecommendationDisplay)
    case highlight(ChartHighlight)
    case profile(ProfileUpdateDisplay)
    case zones(ZonesDisplay)
    case zonesReset
    case planSync(PlanSyncDisplay)
    case planRemoval(PlanRemovalDisplay)

    public init?(_ call: UIToolCall) {
        guard call.status != .error, let result = call.result, result.error == nil else { return nil }
        self.init(tool: call.name, display: result.display ?? .null)
    }

    public init?(tool: String, display json: JSONValue) {
        let display: ToolDisplay? =
            switch tool {
            case "training_load": TrainingLoadDisplay(json).map(ToolDisplay.trainingLoad)
            case "power_curve": PowerCurveDisplay(json).map(ToolDisplay.powerCurve)
            case "weather_history": WeatherDisplay(json).map(ToolDisplay.weather)
            case "zone_analysis": ZoneAnalysisDisplay(json).map(ToolDisplay.zoneAnalysis)
            case "activity_lookup": ActivityLookupDisplay(json).map(ToolDisplay.activityLookup)
            case "event_countdown": EventCountdownDisplay(json).map(ToolDisplay.eventCountdown)
            case "trend_analysis": TrendDisplay(json).map(ToolDisplay.trend)
            case "workout_generator": WorkoutDisplay(json).map(ToolDisplay.workout)
            case "cardiac_drift": CardiacDriftDisplay(json).map(ToolDisplay.cardiacDrift)
            case "ride_recommendation": RideRecommendationDisplay(json).map(ToolDisplay.rideRecommendation)
            case "highlight_chart": ChartHighlight(display: json).map(ToolDisplay.highlight)
            case "update_profile": ProfileUpdateDisplay(json).map(ToolDisplay.profile)
            case "set_zones": ZonesDisplay(json).map(ToolDisplay.zones)
            case "reset_zones": .zonesReset
            case "sync_training_plan": PlanSyncDisplay(json).map(ToolDisplay.planSync)
            case "remove_planned_workouts": PlanRemovalDisplay(json).map(ToolDisplay.planRemoval)
            default: nil
            }
        guard let display else { return nil }
        self = display
    }
}

// MARK: - Load and power

public struct TrainingLoadDisplay: Equatable, Sendable {
    public struct Day: Equatable, Sendable {
        public let date: Date
        public let fitness: Double
        public let fatigue: Double
        public let form: Double
    }

    public let ctl: String
    public let atl: String
    public let tsb: String
    public let form: String?
    public let days: [Day]
    /// FTP, period and totals in one line.
    public let summary: String

    init?(_ json: JSONValue) {
        guard let current = json["current"], let ctl = current.number("ctl"), let atl = current.number("atl"),
            let tsb = current.number("tsb"), let dates = json.array("dates"), !dates.isEmpty
        else { return nil }
        self.ctl = ToolText.number(ctl)
        self.atl = ToolText.number(atl)
        self.tsb = ToolText.number(tsb)
        form = current.text("form")

        let series = ["ctl", "atl", "tsb"].map { json.array($0) ?? [] }
        days = dates.indices.compactMap { index in
            let values = series.compactMap { $0.indices.contains(index) ? $0[index].doubleValue : nil }
            guard values.count == 3, let date = dates[index].stringValue.flatMap(ToolText.date) else { return nil }
            return Day(date: date, fitness: values[0], fatigue: values[1], form: values[2])
        }

        let cross = json.number("crossTrainingLoad").flatMap { $0 == 0 ? nil : $0 }
        summary = [
            json.number("ftp").map { "FTP: \(ToolText.number($0))W" },
            json.number("days").map { "\(ToolText.number($0))d lookback" },
            json.number("totalTss").map { "TSS: \(ToolText.number($0))" },
            cross.map {
                "cross-training: \(ToolText.number($0)) (\(ToolText.number(json.number("crossTrainingSessions") ?? 0)))"
            },
        ].compactMap { $0 }.joined(separator: " · ")
    }
}

public struct PowerCurveDisplay: Equatable, Sendable {
    public struct Point: Equatable, Sendable, Identifiable {
        public let seconds: Double
        public let current: Double?
        public let best: Double?
        public let percentOfBest: Double?

        public var id: Double { seconds }
        public var label: String { ToolText.duration(seconds) }
        public var watts: String { current.map { "\(ToolText.number($0))W" } ?? "—" }
        public var percent: String? { percentOfBest.map { "\(ToolText.number($0))%" } }
    }

    public let date: String
    public let points: [Point]
    /// The highest value of either curve, at least 1.
    public let maximum: Double

    init?(_ json: JSONValue) {
        points =
            json.list("durations") { item in
                item.number("seconds").map {
                    Point(
                        seconds: $0, current: item.number("current"), best: item.number("allTimeBest"),
                        percentOfBest: item.number("percentOfBest"))
                }
            } ?? []
        guard !points.isEmpty else { return nil }
        date = json.string("activityDate") ?? ""
        maximum = points.reduce(1) { max($0, $1.current ?? 0, $1.best ?? 0) }
    }
}

public struct ZoneAnalysisDisplay: Equatable, Sendable {
    public struct Zone: Equatable, Sendable, Identifiable {
        public let index: Int
        public let name: String
        public let seconds: Double
        public let percent: Double

        public var id: Int { index }
        public var time: String { "\(ToolText.duration(seconds, whole: true)) (\(ToolText.number(percent))%)" }
    }

    public let ftp: Double?
    public let maxHr: Double?
    public let powerZones: [Zone]
    public let hrZones: [Zone]

    public var powerTitle: String { "Power zones" + (ftp.map { " (FTP: \(ToolText.number($0))W)" } ?? "") }
    public var hrTitle: String { "HR zones" + (maxHr.map { " (Max HR: \(ToolText.number($0)) bpm)" } ?? "") }

    init?(_ json: JSONValue) {
        func zones(_ key: String) -> [Zone] {
            (json.array(key) ?? []).enumerated().compactMap { index, item in
                guard let name = item.text("zone"), let seconds = item.number("seconds") else { return nil }
                return Zone(index: index, name: name, seconds: seconds, percent: item.number("percent") ?? 0)
            }
        }
        ftp = json.number("ftp")
        maxHr = json.number("maxHr")
        powerZones = zones("powerZones")
        hrZones = zones("hrZones")
        if powerZones.isEmpty, hrZones.isEmpty { return nil }
    }
}

public struct TrendDisplay: Equatable, Sendable {
    public struct Point: Equatable, Sendable {
        public let date: Date
        public let value: Double
        public let average: Double?
    }

    public let metric: String
    public let direction: String
    public let points: [Point]
    /// Fit of the trend line and change per week.
    public let summary: String

    init?(_ json: JSONValue) {
        guard let values = json.array("values"), !values.isEmpty, let trend = json["trend"],
            let r2 = trend.number("r2"), let change = trend.number("changePerWeek")
        else { return nil }
        metric = json.string("metric") ?? ""
        direction = trend.text("direction") ?? "stable"
        summary = "R² = \(ToolText.fixed(r2, 2)) · \(ToolText.signed(change))/week"
        let dates = json.array("dates") ?? []
        let averages = json.array("rollingAvg") ?? []
        points = values.indices.compactMap { index in
            guard let value = values[index].doubleValue, dates.indices.contains(index),
                let date = dates[index].stringValue.flatMap(ToolText.date)
            else { return nil }
            return Point(
                date: date, value: value,
                average: averages.indices.contains(index) ? averages[index].doubleValue : nil)
        }
    }
}

// MARK: - Rides

/// A key number of a card with its name.
public struct ToolFact: Equatable, Sendable, Identifiable {
    public let name: String
    public let value: String
    public var id: String { name }
}

public struct ActivityLookupDisplay: Equatable, Sendable {
    public let activityId: String?
    public let date: String
    public let facts: [ToolFact]
    public let peaks: [ToolFact]
    public let intervals: String?

    init?(_ json: JSONValue) {
        guard let summary = json["summary"], case .object = summary else { return nil }
        activityId = json.text("id")
        date = json.string("date") ?? summary.string("date") ?? ""

        func fact(_ name: String, _ key: String, _ unit: String) -> ToolFact? {
            summary.number(key).map { ToolFact(name: name, value: ToolText.number($0) + unit) }
        }
        let time = summary.number("totalTimerTime") ?? 0
        facts = [
            time > 0 ? ToolFact(name: "Duration", value: ToolText.hoursAndMinutes(time)) : nil,
            fact("Distance", "totalDistanceKm", " km"),
            fact("Avg Power", "avgPower", "W"),
            fact("NP", "normalizedPower", "W"),
            fact("Avg HR", "avgHeartRate", " bpm"),
        ].compactMap { $0 }

        let powers = json["peakPowers"] ?? .null
        peaks = [
            ("5s", "peak5s"), ("1m", "peak1min"), ("5m", "peak5min"), ("20m", "peak20min"), ("60m", "peak60min"),
        ].compactMap { name, key in
            powers.number(key).map { ToolFact(name: name, value: "\(ToolText.number($0))W") }
        }

        let intervals = json.array("intervals") ?? []
        if intervals.isEmpty {
            self.intervals = nil
        } else {
            let count = "\(intervals.count) interval\(intervals.count == 1 ? "" : "s")"
            let list = intervals.map { item in
                let index = item.number("index").map(ToolText.number) ?? "?"
                let seconds = ToolText.number((item.number("duration") ?? 0).jsRounded)
                return "#\(index) \(seconds)s@\(item.number("avgPower").map(ToolText.number) ?? "?")W"
            }
            self.intervals = intervals.count <= 5 ? "\(count) · \(list.joined(separator: " "))" : count
        }
        if facts.isEmpty, peaks.isEmpty { return nil }
    }
}

public struct CardiacDriftDisplay: Equatable, Sendable {
    public struct Block: Equatable, Sendable {
        public let range: String
        public let effort: String
        public let watts: String
        public let drift: String
        public let interpretation: String
    }

    public let activityId: String?
    public let blocks: [Block]

    init?(_ json: JSONValue) {
        blocks =
            json.list("blocks") { item in
                guard let start = item.number("startSeconds"), let end = item.number("endSeconds"),
                    let drift = item.number("driftPercent")
                else { return nil }
                return Block(
                    range: "\(ToolText.minutesAndSeconds(start))–\(ToolText.minutesAndSeconds(end))",
                    effort: "\(ToolText.number(((item.number("duration") ?? end - start) / 60).jsRounded))m effort",
                    watts: item.number("avgPower").map { "\(ToolText.number($0.jsRounded))W" } ?? "—",
                    drift: "\(ToolText.signed(drift))%",
                    interpretation: item.string("interpretation") ?? "")
            } ?? []
        guard !blocks.isEmpty else { return nil }
        activityId = json.text("activityId")
    }
}

extension ChartHighlight {
    /// Nil when the range cannot be on a chart.
    public init?(display json: JSONValue) {
        guard let start = json.number("startSeconds"), let end = json.number("endSeconds"), start >= 0, end >= start
        else { return nil }
        self.init(
            activityId: json.text("activityId"), startSeconds: start, endSeconds: end, label: json.text("label"),
            color: json.text("color"))
    }

    /// "30:00 – 38:00 (8m 0s)"
    public var rangeText: String {
        let length = ToolText.duration(endSeconds - startSeconds, whole: true)
        return "\(ToolText.elapsed(startSeconds)) – \(ToolText.elapsed(endSeconds)) (\(length))"
    }
}

public struct WeatherDisplay: Equatable, Sendable {
    public enum Sky: Equatable, Sendable { case hot, rain, wind, clear }

    public let title: String
    public let sky: Sky
    public let facts: [ToolFact]

    init?(_ json: JSONValue) {
        guard let date = json.text("date") else { return nil }
        title = "\(json["isForecast"] == .bool(true) ? "Forecast" : "Weather") · \(date)"
        let (high, rain, wind) = (json.number("tempMax"), json.number("precip"), json.number("windMax"))
        sky =
            if let high, high >= 28 { .hot } else if let rain, rain > 0 { .rain } else if let wind, wind > 30 {
                .wind
            } else { .clear }

        func degrees(_ key: String) -> String { json.number(key).map { "\(ToolText.number($0))°C" } ?? "—" }
        facts = [
            ToolFact(name: "High", value: degrees("tempMax")),
            ToolFact(name: "Low", value: degrees("tempMin")),
            ToolFact(name: "Feels", value: degrees("feelsLikeMax")),
            ToolFact(name: "Dew", value: degrees("dewPoint")),
            ToolFact(
                name: "Humidity",
                value: json.number("humidityMax").map {
                    "\(json.number("humidityMin").map(ToolText.number) ?? "?")–\(ToolText.number($0))%"
                } ?? "—"),
            ToolFact(name: "Precip", value: rain.map { "\(ToolText.number($0)) mm" } ?? "—"),
            ToolFact(
                name: "Wind",
                value: wind.map {
                    "\(ToolText.number($0)) km/h \(json.number("windDir").map(ToolText.compass) ?? "—")"
                } ?? "—"),
        ]
    }
}

// MARK: - Advice

public struct EventCountdownDisplay: Equatable, Sendable {
    public let name: String
    public let date: String
    public let days: String
    public let weeks: String?
    public let phase: String?
    public let advice: String?

    init?(_ json: JSONValue) {
        guard let date = json.text("eventDate"), let days = json.number("daysRemaining") else { return nil }
        self.date = date
        self.days = ToolText.number(days)
        name = json.text("eventName") ?? "Target event"
        weeks = json.number("weeksRemaining").map { "\(ToolText.number($0))w" }
        phase = json.text("phase")
        advice = json.text("phaseDescription")
    }
}

public struct WorkoutDisplay: Equatable, Sendable {
    public struct Interval: Equatable, Sendable {
        public let name: String
        public let target: String
        public let rest: String?
    }

    public let focus: String
    /// Length and FTP.
    public let summary: String
    public let warmup: String?
    public let intervals: [Interval]
    public let cooldown: String?

    init?(_ json: JSONValue) {
        guard let intervals = json.array("intervals") else { return nil }
        focus = (json.string("focus") ?? "").replacingOccurrences(of: "_", with: " ")
        summary = [
            json.number("totalDuration").map { "\(ToolText.number(($0 / 60).jsRounded))min" },
            json.number("ftp").map { "FTP \(ToolText.number($0))W" },
        ].compactMap { $0 }.joined(separator: " · ")
        self.intervals = intervals.compactMap { item in
            guard let duration = item.number("duration"), let power = item.number("targetPower") else { return nil }
            let percent = item.number("targetPowerPercent").map { " (\(ToolText.number($0))%)" } ?? ""
            let rest = item.number("restDuration") ?? 0
            return Interval(
                name: item.string("description") ?? "",
                target: "\(ToolText.duration(duration)) @ \(ToolText.number(power))W\(percent)",
                rest: rest > 0 ? "ri \(ToolText.duration(rest))" : nil)
        }
        func phase(_ key: String) -> String? {
            guard let phase = json[key], let duration = phase.number("duration") else { return nil }
            return [ToolText.duration(duration), phase.text("description")].compactMap { $0 }.joined(separator: " — ")
        }
        warmup = phase("warmup")
        cooldown = phase("cooldown")
        if self.intervals.isEmpty, warmup == nil, cooldown == nil { return nil }
    }
}

public struct RideRecommendationDisplay: Equatable, Sendable {
    public let recommendation: String
    public let rationale: String
    public let facts: [String]

    init?(_ json: JSONValue) {
        guard let recommendation = json.text("recommendation") else { return nil }
        self.recommendation = recommendation
        rationale = json.string("rationale") ?? ""
        let load = json["trainingLoad"] ?? .null
        let weather = json["weather"] ?? .null
        facts = [
            load.number("ctl").map { "CTL \(ToolText.number($0))" },
            load.number("atl").map { "ATL \(ToolText.number($0))" },
            load.number("tsb").map { tsb in
                "TSB \(ToolText.number(tsb))" + (load.text("form").map { " (\($0))" } ?? "")
            },
            json.text("phase").map { "Phase: \($0)" },
            weather.number("tempMax").map { "\(ToolText.number($0))°C" },
            weather.number("precip").map { "\(ToolText.number($0))mm rain" },
            weather.number("windMax").map { "\(ToolText.number($0))km/h wind" },
        ].compactMap { $0 }
    }
}

// MARK: - Profile and zones

public struct ProfileUpdateDisplay: Equatable, Sendable {
    public let items: [String]

    init?(_ json: JSONValue) {
        guard let updated = json.array("updated"), !updated.isEmpty, let profile = json["profile"] else { return nil }
        let (event, date) = (profile.text("goalEventName"), profile.text("goalEventDate"))
        let focus = profile.strings("focusAreas")
        items = [
            profile.number("ftp").map { "FTP: \(ToolText.number($0)) W" },
            profile.number("maxHr").map { "Max HR: \(ToolText.number($0)) bpm" },
            profile.number("weeklyHours").map { "\(ToolText.number($0)) h/wk" },
            event == nil && date == nil ? nil : "\(event ?? "Event") · \(date ?? "TBD")",
            focus.isEmpty ? nil : focus.joined(separator: ", "),
        ].compactMap { $0 }
        if items.isEmpty { return nil }
    }
}

public struct ZonesDisplay: Equatable, Sendable {
    public let power: [ToolFact]
    public let heartRate: [ToolFact]

    init?(_ json: JSONValue) {
        func zones(_ key: String, _ unit: String) -> [ToolFact] {
            json.list(key) { zone in
                guard let name = zone.text("name"), let lower = zone.number("lower") else { return nil }
                // The top zone has no end.
                let range = zone.number("upper").map { "\(ToolText.number(lower))–\(ToolText.number($0))\(unit)" }
                return ToolFact(name: name, value: range ?? "\(ToolText.number(lower))\(unit)+")
            } ?? []
        }
        power = zones("powerZones", "W")
        heartRate = zones("hrZones", " bpm")
        if power.isEmpty, heartRate.isEmpty { return nil }
    }
}

// MARK: - Plan

/// Planned workouts under a heading of what happened to them.
public struct PlanChange: Equatable, Sendable {
    public enum Kind: String, Equatable, Sendable { case added, updated, overwritten, removed }

    public let kind: Kind
    /// "Wed 30 Dec · 17:30 · Endurance"
    public let rows: [String]

    fileprivate init?(_ kind: Kind, _ rows: [JSONValue]?) {
        self.kind = kind
        self.rows = (rows ?? []).compactMap { row in
            row.text("date").map {
                [ToolText.day($0), row.text("startTime"), row.text("focus")].compactMap { $0 }
                    .joined(separator: " · ")
            }
        }
        if self.rows.isEmpty { return nil }
    }
}

public struct PlanTargetChanges: Equatable, Sendable {
    public let name: String
    /// How many workouts were added, updated and so on; nil when only errors
    /// are left to tell.
    public let summary: String?
    public let changes: [PlanChange]
    public let errors: [String]

    fileprivate static func name(_ json: JSONValue) -> String {
        json.string("target") == "intervalsIcu" ? "intervals.icu" : "Training calendar"
    }
}

public struct PlanSyncDisplay: Equatable, Sendable {
    public let targets: [PlanTargetChanges]
    public let errors: [String]

    init?(_ json: JSONValue) {
        guard let targets = json.array("targets") else { return nil }
        var isWorthShowing = false
        self.targets = targets.map { target in
            func count(_ key: String) -> Int { target.array(key)?.count ?? 0 }
            let (created, updated, overwritten) = (count("created"), count("updated"), count("overwritten"))
            let deleted = Int(target.number("deleted") ?? 0)
            let left = count("skipped") + Int(target.number("skippedEdits") ?? 0)
            let errors = target.strings("errors")
            if created + updated + overwritten + deleted + errors.count > 0 { isWorthShowing = true }
            let parts = [
                created > 0 ? "\(created) added" : nil,
                updated > 0 ? "\(updated) updated" : nil,
                deleted > 0 ? "\(deleted) removed" : nil,
                overwritten > 0 ? "\(overwritten) overwritten (your edits)" : nil,
                left > 0 ? "\(left) left (started or edited)" : nil,
            ].compactMap { $0 }
            return PlanTargetChanges(
                name: PlanTargetChanges.name(target),
                summary: parts.isEmpty ? (errors.isEmpty ? "no changes" : nil) : parts.joined(separator: " · "),
                changes: [
                    PlanChange(.added, target.array("created")),
                    PlanChange(.updated, target.array("updated")),
                    PlanChange(.overwritten, target.array("overwritten")),
                    PlanChange(.removed, target.array("deletedRows")),
                ].compactMap { $0 },
                errors: errors)
        }
        guard isWorthShowing else { return nil }
        errors = json.strings("errors")
    }
}

public struct PlanRemovalDisplay: Equatable, Sendable {
    public let targets: [PlanTargetChanges]

    init?(_ json: JSONValue) {
        guard let targets = json.array("targets") else { return nil }
        var isWorthShowing = false
        self.targets = targets.map { target in
            let removed = target.array("removed")?.count ?? 0
            let left = Int(target.number("skipped") ?? 0)
            let overwritten = target.array("overwritten")?.count ?? 0
            if removed + left + overwritten > 0 { isWorthShowing = true }
            return PlanTargetChanges(
                name: PlanTargetChanges.name(target),
                summary: [
                    "\(removed) removed",
                    left > 0 ? "\(left) left (your edits)" : nil,
                    overwritten > 0 ? "\(overwritten) overwritten (your edits)" : nil,
                ].compactMap { $0 }.joined(separator: " · "),
                changes: [
                    PlanChange(.removed, target.array("removed")),
                    PlanChange(.overwritten, target.array("overwritten")),
                ].compactMap { $0 },
                errors: [])
        }
        guard isWorthShowing else { return nil }
    }
}
