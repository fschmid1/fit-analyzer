import Foundation

/// "HH:MM" as a date for a time picker, on a day without a clock change.
public enum ClockTime {
    public static func date(_ time: String, in zone: TimeZone = .current) -> Date? {
        let parts = time.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return nil }
        return CalendarDay.calendar(in: zone).date(
            from: DateComponents(year: 2001, month: 1, day: 1, hour: parts[0], minute: parts[1]))
    }

    public static func string(_ date: Date, in zone: TimeZone = .current) -> String {
        let parts = CalendarDay.calendar(in: zone).dateComponents([.hour, .minute], from: date)
        func two(_ value: Int?) -> String { String(format: "%02d", value ?? 0) }
        return "\(two(parts.hour)):\(two(parts.minute))"
    }
}

/// Calendar days as the server writes them, YYYY-MM-DD, in the phone's zone: for
/// what "today" and a date picker mean to the athlete. Days that are only shown
/// or counted are `PlanDay`s.
public enum CalendarDay {
    public static func calendar(in zone: TimeZone = .current) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    public static func string(_ date: Date, in zone: TimeZone = .current) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: zone).year().month().day())
    }

    /// The start of the day.
    public static func date(_ day: String, in zone: TimeZone = .current) -> Date? {
        try? Date(day, strategy: Date.ISO8601FormatStyle(timeZone: zone).year().month().day())
    }

    public static func adding(_ days: Int, to date: Date, in zone: TimeZone = .current) -> Date {
        calendar(in: zone).date(byAdding: .day, value: days, to: date) ?? date
    }

    /// Whole days from today to `day`; negative when it is over.
    public static func daysUntil(_ day: String, from now: Date = .now, in zone: TimeZone = .current) -> Int? {
        guard let date = date(day, in: zone) else { return nil }
        let calendar = calendar(in: zone)
        return calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date))
            .day
    }

    public static func countdown(days: Int) -> String {
        switch days {
        case 0: "Today"
        case 1: "Tomorrow"
        case -1: "Yesterday"
        case ..<0: "\(-days) days ago"
        default: "In \(days) days"
        }
    }
}
