import FitAPI
import Foundation

/// Calendar maths of the Plan week, as in the shared `planWeek.ts`. Days are
/// `YYYY-MM-DD` strings counted in UTC, so no timezone is involved; which day
/// is today only the server knows.
public enum PlanDay {
    private static let secondsPerDay = 86_400.0

    /// `day` moved by a number of days. Text that is no day stays as it is.
    public static func adding(_ days: Int, to day: String) -> String {
        guard let date = date(day) else { return day }
        return text(date.addingTimeInterval(Double(days) * secondsPerDay))
    }

    /// Monday = 0 … Sunday = 6.
    public static func mondayIndex(_ day: String) -> Int {
        guard let date = date(day) else { return 0 }
        // 1970-01-01 was a Thursday, which is 3.
        let index = (daysSince1970(date) + 3) % 7
        return index < 0 ? index + 7 : index
    }

    static func monday(of day: String) -> String { adding(-mondayIndex(day), to: day) }

    /// The ISO-8601 week, "2026-W40". The week's Thursday decides the year, so
    /// 1 January can belong to the last week of the year before.
    public static func isoWeek(_ day: String) -> String {
        let thursday = adding(3 - mondayIndex(day), to: day)
        let year = String(thursday.prefix(4))
        guard let end = date(thursday), let start = date(monday(of: "\(year)-01-04")) else { return day }
        let week = 1 + (daysSince1970(end) - daysSince1970(start)) / 7
        return "\(year)-W\(week < 10 ? "0" : "")\(week)"
    }

    /// Midnight in UTC, for formatting and for a date picker set to UTC.
    public static func date(_ day: String) -> Date? { try? Date(day, strategy: format) }

    public static func text(_ date: Date) -> String { date.formatted(format) }

    /// `day` for reading. Text that is no day stays as it is.
    public static func formatted(_ day: String, _ style: Date.FormatStyle, _ locale: Locale = .current) -> String {
        guard let date = date(day) else { return day }
        var style = style.locale(locale)
        style.timeZone = .gmt
        return date.formatted(style)
    }

    private static var format: Date.ISO8601FormatStyle {
        Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day()
    }

    private static func daysSince1970(_ date: Date) -> Int {
        Int((date.timeIntervalSince1970 / secondsPerDay).rounded(.down))
    }
}

/// A Monday to Sunday week with its planned workouts.
public struct PlanWeek: Hashable, Sendable, Identifiable {
    /// The ISO week, "2026-W40".
    public let key: String
    public let start: String
    public let end: String
    public var workouts: [PlanWorkout] = []

    public var id: String { key }

    public init(containing day: String) {
        start = PlanDay.monday(of: day)
        end = PlanDay.adding(6, to: start)
        key = PlanDay.isoWeek(start)
    }

    /// The seven days, Monday first.
    public var days: [String] { (0..<7).map { PlanDay.adding($0, to: start) } }

    public var minutes: Double { workouts.reduce(0) { $0 + $1.durationMinutes } }

    public func contains(_ day: String?) -> Bool {
        guard let day else { return false }
        return day >= start && day <= end
    }

    public func workouts(on day: String) -> [PlanWorkout] { workouts.filter { $0.date == day } }

    /// The weeks that have workouts, oldest first.
    public static func group(_ workouts: [PlanWorkout]) -> [PlanWeek] {
        var weeks: [String: PlanWeek] = [:]
        for workout in workouts {
            let week = PlanWeek(containing: workout.date)
            weeks[week.key, default: week].workouts.append(workout)
        }
        return weeks.values.sorted { $0.start < $1.start }
    }
}

extension [PlanWeek] {
    /// The week to show: the chosen one, else the current one, else the first.
    public func shown(selected key: String?, today: String?) -> PlanWeek? {
        first { $0.key == key } ?? first { $0.contains(today) } ?? first
    }
}

/// Key figures of the loaded plan.
public struct PlanStats: Hashable, Sendable {
    public let sessions: Int
    public let minutes: Double
    public let averageMinutes: Int
    /// Workouts with step details.
    public let structured: Int
    public let structuredPercent: Int
    public let activeDays: Int

    public init(_ workouts: [PlanWorkout]) {
        let total = workouts.reduce(0) { $0 + $1.durationMinutes }
        let structured = workouts.count { !$0.steps.isEmpty }
        let count = Double(Swift.max(workouts.count, 1))
        sessions = workouts.count
        minutes = total
        averageMinutes = Int((total / count).jsRounded)
        self.structured = structured
        structuredPercent = Int((Double(structured) / count * 100).jsRounded)
        activeDays = Set(workouts.map(\.date)).count
    }
}

/// "1h 15m", "2h" or "45m".
public func formatMinutes(_ minutes: Double) -> String {
    let rounded = Int(max(0, minutes.jsRounded))
    let (hours, rest) = rounded.quotientAndRemainder(dividingBy: 60)
    if hours == 0 { return "\(rest)m" }
    return rest == 0 ? "\(hours)h" : "\(hours)h \(rest)m"
}
