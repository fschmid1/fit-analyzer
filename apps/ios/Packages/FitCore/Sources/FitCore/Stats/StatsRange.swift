import Foundation

/// The period the figures and the heatmap cover.
public enum StatsRange: Hashable, Sendable {
    case last(Int)
    case thisYear
    /// Both days YYYY-MM-DD and included.
    case custom(start: String, end: String)

    public static let presets: [StatsRange] = [.last(7), .last(30), .last(90), .thisYear]

    public var title: String {
        switch self {
        case .last(let days): "\(days) days"
        case .thisYear: "This year"
        case .custom: "Custom"
        }
    }

    public func days(now: Date = .now, in zone: TimeZone = .current) -> (start: String, end: String) {
        let today = CalendarDay.string(now, in: zone)
        switch self {
        case .last(let days):
            return (CalendarDay.string(CalendarDay.adding(-days, to: now, in: zone), in: zone), today)
        case .thisYear: return ("\(today.prefix(4))-01-01", today)
        case .custom(let start, let end): return (start, end)
        }
    }

    public func label(now: Date = .now, in zone: TimeZone = .current, locale: Locale = .current) -> String {
        let (start, end) = days(now: now, in: zone)
        guard let from = CalendarDay.date(start, in: zone), let to = CalendarDay.date(end, in: zone) else {
            return "\(start) – \(end)"
        }
        var style = Date.FormatStyle(locale: locale, timeZone: zone).month(.abbreviated).day()
        let isOneYear = start.prefix(4) == end.prefix(4)
        let first = from.formatted(isOneYear ? style : style.year())
        style = style.year()
        return "\(first) – \(to.formatted(style))"
    }
}
