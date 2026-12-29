import FitAPI
import Foundation

/// A completed session in the history: a ride, or cross-training.
public struct HistoryEntry: Hashable, Sendable, Identifiable {
    public enum Content: Hashable, Sendable {
        case ride(ActivityListItem)
        case session(CrossTrainingSession)
    }

    public let content: Content
    /// What a search looks through, put together once instead of on every key.
    let searchText: String

    public init(_ content: Content, locale: Locale = .current) {
        self.content = content
        searchText = Self.searchText(content, locale: locale)
    }

    /// Rides and sessions count their ids separately.
    public var id: String {
        switch content {
        case .ride(let ride): "ride-\(ride.id)"
        case .session(let session): "session-\(session.id)"
        }
    }

    public var isRide: Bool {
        if case .ride = content { true } else { false }
    }

    /// YYYY-MM-DD.
    public var date: String { Self.date(content) }

    public var createdAt: Timestamp {
        switch content {
        case .ride(let ride): ride.createdAt
        case .session(let session): session.createdAt
        }
    }

    public var title: String {
        switch content {
        case .ride: "Ride"
        case .session(let session): session.title
        }
    }

    public var subtitle: String {
        switch content {
        case .ride(let ride): return ride.summary.place ?? "Recorded ride"
        case .session(let session):
            let parts = [session.showsName ? session.sportLabel : nil, session.startTime].compactMap { $0 }
            return parts.isEmpty ? "Cross-training" : parts.joined(separator: " · ")
        }
    }

    public var durationSeconds: Double {
        switch content {
        case .ride(let ride): ride.summary.totalTimerTime
        case .session(let session): session.durationSeconds
        }
    }

    public var distanceKm: Double? {
        switch content {
        case .ride(let ride): ride.summary.totalDistanceKm
        case .session(let session): session.distanceKm
        }
    }

    private static func date(_ content: Content) -> String {
        switch content {
        case .ride(let ride): ride.summary.date.isEmpty ? ride.date : ride.summary.date
        case .session(let session): session.date
        }
    }

    private static func searchText(_ content: Content, locale: Locale) -> String {
        let day = CalendarDay(date(content))
        // English as in the web app, and the way the phone writes the day.
        let days = Set(["en_US", locale.identifier]).sorted().flatMap { identifier in
            let locale = Locale(identifier: identifier)
            return [
                day.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().year(), locale),
                day.formatted(.dateTime.month(.abbreviated).day(), locale),
                day.formatted(.dateTime.month(.wide).year(), locale),
            ]
        }
        let words: [String?] =
            switch content {
            case .ride(let ride):
                [
                    "ride cycling bike", ride.summary.place, ride.stravaActivityId == nil ? nil : "strava",
                    ride.wahooActivityId == nil ? nil : "wahoo",
                ]
            case .session(let session):
                [
                    session.title, session.sport, session.sportLabel, session.name, session.description,
                    session.tags.joined(separator: " "), session.startTime, session.source,
                ]
            }
        return (words.compactMap { $0 } + days).joined(separator: " ").lowercased()
    }
}

public enum HistoryFilter: String, CaseIterable, Sendable {
    case all, rides, sessions

    func includes(_ entry: HistoryEntry) -> Bool {
        switch self {
        case .all: true
        case .rides: entry.isRide
        case .sessions: !entry.isRide
        }
    }
}

/// The entries of one calendar month with their totals.
public struct HistoryMonth: Hashable, Sendable, Identifiable {
    /// YYYY-MM.
    public let id: String
    public fileprivate(set) var entries: [HistoryEntry] = []
    public fileprivate(set) var rides = 0
    public fileprivate(set) var sessions = 0
    public fileprivate(set) var durationSeconds = 0.0
    public fileprivate(set) var distanceKm = 0.0

    public func title(locale: Locale = .current) -> String {
        CalendarDay("\(id)-01").formatted(.dateTime.month(.wide).year(), locale)
    }

    public var countLabel: String {
        [
            rides > 0 ? "\(rides) \(rides == 1 ? "ride" : "rides")" : nil,
            sessions > 0 ? "\(sessions) cross-training \(sessions == 1 ? "session" : "sessions")" : nil,
        ].compactMap { $0 }.joined(separator: " · ")
    }
}

/// Rides and cross-training as one list, newest first.
public struct RideHistory: Equatable, Sendable {
    public let entries: [HistoryEntry]
    public let rides: Int
    public var sessions: Int { entries.count - rides }

    public init(rides: [ActivityListItem], sessions: [CrossTrainingSession], locale: Locale = .current) {
        entries =
            (rides.map { HistoryEntry(.ride($0), locale: locale) }
            + sessions.map { HistoryEntry(.session($0), locale: locale) })
            .sorted { ($0.date, $0.createdAt.rawValue) > ($1.date, $1.createdAt.rawValue) }
        self.rides = rides.count
    }

    public func count(_ filter: HistoryFilter) -> Int {
        switch filter {
        case .all: entries.count
        case .rides: rides
        case .sessions: sessions
        }
    }

    public func months(_ filter: HistoryFilter = .all, search: String = "") -> [HistoryMonth] {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        var months: [HistoryMonth] = []
        for entry in entries where filter.includes(entry) && (query.isEmpty || entry.searchText.contains(query)) {
            let id = String(entry.date.prefix(7))
            if months.last?.id != id { months.append(HistoryMonth(id: id)) }
            let last = months.count - 1
            months[last].entries.append(entry)
            if entry.isRide { months[last].rides += 1 } else { months[last].sessions += 1 }
            months[last].durationSeconds += entry.durationSeconds
            months[last].distanceKm += entry.distanceKm ?? 0
        }
        return months
    }
}

extension ActivitySummary {
    /// The town with its region, or whichever of them is known.
    public var place: String? {
        func text(_ value: String?) -> String? {
            let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return trimmed.isEmpty ? nil : trimmed
        }
        let parts = [text(locationCity), text(locationState) ?? text(locationCountry)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

extension CrossTrainingSession {
    public var sportLabel: String {
        switch sport {
        case "WeightTraining": "Strength"
        case "Crossfit": "CrossFit"
        case "Rowing": "Row"
        default: sport
        }
    }

    /// Whether the name says more than the sport.
    var showsName: Bool {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return !name.isEmpty && name != sportLabel.lowercased() && name != sport.lowercased()
    }

    public var title: String {
        showsName ? name.trimmingCharacters(in: .whitespacesAndNewlines) : sportLabel
    }
}

/// A YYYY-MM-DD day, which has no timezone and must not shift to one.
struct CalendarDay {
    private let text: String

    init(_ text: String) { self.text = text }

    func formatted(_ style: Date.FormatStyle, _ locale: Locale) -> String {
        let parsing = Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day()
        guard let date = try? Date(text, strategy: parsing) else { return text }
        var style = style.locale(locale)
        style.timeZone = .gmt
        return date.formatted(style)
    }
}
