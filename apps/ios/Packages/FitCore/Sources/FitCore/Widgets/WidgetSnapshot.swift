import FitAPI
import Foundation

/// What the app leaves for its widgets. They only read it: an extension must
/// not touch the tokens, so it cannot ask the server.
public struct WidgetSnapshot: Codable, Equatable, Sendable {
    /// Goes up when an older widget could not make sense of the content.
    public static let currentVersion = 1

    public private(set) var version = Self.currentVersion
    /// Nil when nobody is signed in.
    public var today: TodayResponse?
    /// When the server sent it.
    public var updatedAt: Date

    public init(today: TodayResponse?, updatedAt: Date) {
        self.today = today
        self.updatedAt = updatedAt
    }

    /// With the plan `shown` has of the same day, when the calendar did not
    /// answer this time.
    public func keepingPlan(of shown: WidgetSnapshot?) -> WidgetSnapshot {
        guard let today, today.plan.status == .unavailable, let known = shown?.today, known.date == today.date,
            known.plan.status == .ready
        else { return self }
        var kept = self
        kept.today?.plan = known.plan
        return kept
    }

    /// Whether widgets that show `shown` have to be drawn again for this. The
    /// age alone is a reason only once an hour, because iOS limits how often an
    /// app may redraw them.
    public func isWorthShowing(after shown: WidgetSnapshot?) -> Bool {
        guard let shown, shown.version == version, shown.today == today else { return true }
        return today != nil && updatedAt.timeIntervalSince(shown.updatedAt) >= 60 * 60
    }
}

/// What a widget has to show at one moment.
public enum WidgetContent: Equatable, Sendable {
    /// The app has not left anything yet.
    case neverOpened
    case signedOut
    /// There is something, but it cannot be read: the phone was not unlocked
    /// since it started, or another version of the app wrote it.
    case unreadable(reason: String)
    case day(WidgetDay)

    public init(_ snapshot: WidgetSnapshot, at now: Date, locale: Locale = .current, timeZone: TimeZone = .current) {
        self = snapshot.today.map { .day(WidgetDay($0, updatedAt: snapshot.updatedAt, at: now, locale, timeZone)) }
            ?? .signedOut
    }
}

/// The contents over time, so that a widget nobody refreshes stays true.
public struct WidgetTimeline: Equatable, Sendable {
    public var entries: [(date: Date, content: WidgetContent)]
    /// When to read again; nil when only the app can change anything.
    public var retry: Date?

    public static func == (a: Self, b: Self) -> Bool {
        a.retry == b.retry && a.entries.elementsEqual(b.entries) { $0.date == $1.date && $0.content == $1.content }
    }

    /// - Parameter read: The stored snapshot, nil when there is none.
    public init(
        now: Date = .now, locale: Locale = .current, timeZone: TimeZone = .current, read: () throws -> Data?
    ) {
        do {
            guard let data = try read() else {
                entries = [(now, .neverOpened)]
                return
            }
            struct Version: Decodable { let version: Int }
            let decoder = JSONDecoder()
            guard try decoder.decode(Version.self, from: data).version == WidgetSnapshot.currentVersion else {
                entries = [(now, .unreadable(reason: "Written by another version"))]
                return
            }
            let snapshot = try decoder.decode(WidgetSnapshot.self, from: data)
            entries = Self.moments(snapshot, now).map {
                ($0, WidgetContent(snapshot, at: $0, locale: locale, timeZone: timeZone))
            }
        } catch {
            entries = [(now, .unreadable(reason: error.localizedDescription))]
            // The first unlock after a restart makes it readable.
            retry = now + 15 * 60
        }
    }

    /// Now and every later moment at which the snapshot reads differently.
    private static func moments(_ snapshot: WidgetSnapshot, _ now: Date) -> [Date] {
        guard let today = snapshot.today else { return [now] }
        let calendar = today.calendar
        // After two days it only says that it is out of date.
        let midnights = [1, 2].compactMap { calendar.midnight(of: PlanDay.adding($0, to: today.date)) }
        let workouts =
            today.plan.workouts.compactMap { $0.end(on: today.date, calendar) }
            + today.plan.tomorrow.compactMap { $0.end(on: PlanDay.adding(1, to: today.date), calendar) }
        let later = midnights + workouts + [snapshot.updatedAt + WidgetDay.oldAfter]
        return [now] + Set(later).filter { $0 > now }.sorted()
    }
}

/// A snapshot as it reads on a certain day.
public struct WidgetDay: Equatable, Sendable {
    public enum Plan: Equatable, Sendable {
        /// The one that is next or going on, or else the last of the day, and
        /// the others of the day.
        case workout(TodayWorkout, others: [TodayWorkout])
        case nothingPlanned
        case notConnected
        /// The calendar did not answer.
        case unavailable
        /// The snapshot does not reach this day.
        case outOfDate
    }

    static let oldAfter: TimeInterval = 6 * 60 * 60

    /// YYYY-MM-DD in the training timezone.
    public let date: String
    public let plan: Plan
    public let load: TodayLoad?
    public let readiness: TodayReadiness?
    public let unreadCheckins: Int
    /// "As of 14:20" when that needs to be said: after some hours, and when the
    /// figures are of another day.
    public let age: String?
    /// "From Sun 27 Dec" when the health data is not of this day.
    public let healthAge: String?

    init(_ today: TodayResponse, updatedAt: Date, at now: Date, _ locale: Locale, _ timeZone: TimeZone) {
        let calendar = today.calendar
        date = calendar.day(of: now)
        plan = Self.plan(today.plan, of: today.date, on: date, now, calendar)
        load = today.load
        readiness = today.readiness
        unreadCheckins = today.unreadCheckins
        let isOld = now.timeIntervalSince(updatedAt) >= Self.oldAfter || date != today.date
        age = isOld ? "As of \(Self.moment(updatedAt, now, locale, timeZone))" : nil
        healthAge = today.readiness?.asOf.flatMap { [date] day in
            guard day != date else { return nil }
            return "From \(PlanDay.formatted(day, .dateTime.weekday(.abbreviated).day().month(.abbreviated), locale))"
        }
    }

    private static func plan(
        _ plan: TodayPlan, of planDay: String, on day: String, _ now: Date, _ calendar: Calendar
    ) -> Plan {
        let workouts: [TodayWorkout]
        switch day {
        case planDay: workouts = plan.workouts
        case PlanDay.adding(1, to: planDay): workouts = plan.tomorrow
        default: return plan.status == .notConnected ? .notConnected : .outOfDate
        }
        switch plan.status {
        case .ready: break
        case .notConnected: return .notConnected
        default: return .unavailable
        }
        let next = workouts.first { ($0.end(on: day, calendar) ?? .distantPast) > now } ?? workouts.last
        return next.map { next in .workout(next, others: workouts.filter { $0.id != next.id }) } ?? .nothingPlanned
    }

    /// The time alone on the same day, else as much of the date as it takes.
    private static func moment(_ date: Date, _ now: Date, _ locale: Locale, _ timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone)
        if calendar.isDate(date, inSameDayAs: now) {
            style = style.hour().minute()
        } else if now.timeIntervalSince(date) < 6 * 24 * 60 * 60 {
            style = style.weekday(.abbreviated).hour().minute()
        } else {
            style = style.day().month(.abbreviated)
        }
        return date.formatted(style)
    }
}

extension TodayResponse {
    /// Counts days as the server did.
    fileprivate var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timezone.flatMap(TimeZone.init(identifier:)) ?? .gmt
        return calendar
    }
}

extension TodayWorkout {
    fileprivate func end(on day: String, _ calendar: Calendar) -> Date? {
        let time = startTime.split(separator: ":").compactMap { Int($0) }
        guard time.count == 2, let midnight = calendar.midnight(of: day),
            // Not seconds since midnight: a day can have 23 or 25 hours.
            let start = calendar.date(bySettingHour: time[0], minute: time[1], second: 0, of: midnight)
        else { return nil }
        return start + durationMinutes * 60
    }
}

extension Calendar {
    fileprivate func day(of date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: timeZone).year().month().day())
    }

    fileprivate func midnight(of day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])).map(startOfDay)
    }
}
