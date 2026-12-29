import Foundation

/// Calendar days as the server writes them, YYYY-MM-DD, in the phone's zone.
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
