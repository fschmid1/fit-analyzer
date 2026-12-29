import FitAPI
import FitCore
import Foundation

extension CacheKey where Value == UserSettingsResponse {
    public static var settings: Self { Self(name: "settings", isDetail: false) }
}

extension CacheKey where Value == ZonesResponse {
    public static var zones: Self { Self(name: "zones", isDetail: false) }
}

extension CacheKey where Value == ProfileChangesResponse {
    public static var profileChanges: Self { Self(name: "profile-changes", isDetail: false) }
}

extension CacheKey where Value == TrainingTimezoneResponse {
    public static var trainingTimezone: Self { Self(name: "training-timezone", isDetail: false) }
}

extension CacheKey where Value == ModelsResponse {
    public static var models: Self { Self(name: "models", isDetail: false) }
}

extension CacheKey where Value == StravaEventsPage {
    /// The first page.
    public static var events: Self { Self(name: "events", isDetail: false) }
}

extension CacheKey where Value == StravaStatus {
    public static var strava: Self { Self(name: "status/strava", isDetail: false) }
}

extension CacheKey where Value == WahooStatus {
    public static var wahoo: Self { Self(name: "status/wahoo", isDetail: false) }
}

extension CacheKey where Value == GoogleCalendarStatus {
    public static var google: Self { Self(name: "status/google", isDetail: false) }
}

extension CacheKey where Value == IntervalsIcuStatus {
    public static var intervalsIcu: Self { Self(name: "status/intervals-icu", isDetail: false) }
}

extension CacheKey where Value == IgpsportStatus {
    public static var igpsport: Self { Self(name: "status/igpsport", isDetail: false) }
}

extension CacheKey where Value == HaeStatus {
    public static var healthAutoExport: Self { Self(name: "status/health-auto-export", isDetail: false) }
}

extension CacheKey where Value == StatsResponse {
    public static func stats(_ range: StatsRange) -> Self {
        Self(name: "stats/\(range.cacheName)", isDetail: range.isCustom)
    }
}

extension CacheKey where Value == RideTracks {
    public static func heatmap(_ range: StatsRange) -> Self {
        Self(name: "heatmap/\(range.cacheName)", isDetail: range.isCustom)
    }
}

extension StatsRange {
    /// A preset keeps its name as the days go by, so that it does not leave a
    /// document behind every day.
    fileprivate var cacheName: String {
        switch self {
        case .last(let days): "last-\(days)"
        case .thisYear: "this-year"
        case .custom(let start, let end): "\(start)..\(end)"
        }
    }

    fileprivate var isCustom: Bool { if case .custom = self { true } else { false } }
}

extension FitLibrary {
    /// Sends a request that answers with a whole document, a read or a write,
    /// and caches the answer.
    public func fetch<Value>(_ endpoint: Endpoint<Value>, as key: CacheKey<Value>) async throws -> Cached<Value> {
        try await refresh(key, endpoint) { $0 }
    }

    public func refreshStats(_ range: StatsRange) async throws -> Cached<StatsResponse> {
        let (start, end) = range.days()
        return try await fetch(API.Health.stats(start: start, end: end), as: .stats(range))
    }

    /// Caches the thinned tracks: all points of a year would take megabytes.
    public func refreshHeatmap(_ range: StatsRange) async throws -> Cached<RideTracks> {
        let (start, end) = range.days()
        return try await refresh(.heatmap(range), API.Heatmap.get(start: start, end: end)) { RideTracks($0) }
    }
}
