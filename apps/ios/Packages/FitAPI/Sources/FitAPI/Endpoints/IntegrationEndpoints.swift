import Foundation

/// How far back a provider sync looks.
public enum SyncRange: Hashable, Sendable {
    /// 1 to 365.
    case days(Int)
    case all

    fileprivate var query: [URLQueryItem] {
        let value =
            switch self {
            case .days(let days): String(days)
            case .all: "all"
            }
        return [URLQueryItem(name: "daysBack", value: value)]
    }
}

/// A sync answers when every ride is imported.
private let syncTimeout: TimeInterval = 5 * 60

/// Connecting Strava, Wahoo and Google is a browser flow of the web app, not an
/// API call: it needs the web app's own address and sign-in.
extension API {
    public enum Strava {
        public static func status() -> Endpoint<StravaStatus> {
            Endpoint(.get, "strava", "status")
        }

        public static func sync(_ range: SyncRange) -> Endpoint<SyncResult> {
            Endpoint(.post, "strava", "sync", query: range.query, timeout: syncTimeout)
        }

        public static func disconnect() -> Endpoint<NoContent> {
            Endpoint(.delete, "strava", "disconnect")
        }

        /// Events of the athlete's clubs. The first page is 1.
        public static func events(page: Int = 1, perPage: Int = 20) -> Endpoint<StravaEventsPage> {
            Endpoint(
                .get, "strava", "events",
                query: [
                    URLQueryItem(name: "page", value: String(page)),
                    URLQueryItem(name: "perPage", value: String(perPage)),
                ], timeout: 60)
        }

        public static func routeGpx(_ routeId: String) -> Endpoint<RouteGpxResponse> {
            Endpoint(.get, "strava", "routes", routeId, "gpx")
        }

        public static func registerWebhook() -> Endpoint<NoContent> {
            Endpoint(.post, "strava", "webhook", "subscription")
        }

        public static func unregisterWebhook() -> Endpoint<NoContent> {
            Endpoint(.delete, "strava", "webhook", "subscription")
        }
    }

    public enum Wahoo {
        public static func status() -> Endpoint<WahooStatus> {
            Endpoint(.get, "wahoo", "status")
        }

        public static func sync(_ range: SyncRange) -> Endpoint<SyncResult> {
            Endpoint(.post, "wahoo", "sync", query: range.query, timeout: syncTimeout)
        }

        public static func disconnect() -> Endpoint<NoContent> {
            Endpoint(.delete, "wahoo", "disconnect")
        }

        public static func registerWebhook() -> Endpoint<NoContent> {
            Endpoint(.post, "wahoo", "webhook", "register")
        }

        public static func unregisterWebhook() -> Endpoint<NoContent> {
            Endpoint(.delete, "wahoo", "webhook", "register")
        }
    }

    public enum Google {
        public static func status() -> Endpoint<GoogleCalendarStatus> {
            Endpoint(.get, "google", "status")
        }

        public static func disconnect() -> Endpoint<NoContent> {
            Endpoint(.delete, "google", "disconnect")
        }
    }

    public enum IntervalsIcu {
        public static func status() -> Endpoint<IntervalsIcuStatus> {
            Endpoint(.get, "intervals-icu", "status")
        }

        public static func connect(_ body: ConnectIntervalsIcuBody) -> Endpoint<IntervalsIcuStatus> {
            Endpoint(.post, "intervals-icu", "connect", body: .json(body), timeout: 60)
        }

        /// Imports older rides in the background; `status` has the progress.
        public static func backfill(days: Int) -> Endpoint<IntervalsIcuStatus> {
            Endpoint(.post, "intervals-icu", "backfill", body: .json(StartIntervalsIcuBackfillBody(days: days)))
        }

        public static func sync() -> Endpoint<IntervalsIcuSyncResult> {
            Endpoint(.post, "intervals-icu", "sync", timeout: syncTimeout)
        }

        public static func disconnect() -> Endpoint<NoContent> {
            Endpoint(.delete, "intervals-icu", "disconnect")
        }
    }

    public enum Igpsport {
        public static func status() -> Endpoint<IgpsportStatus> {
            Endpoint(.get, "igpsport", "status")
        }

        public static func connect(_ body: ConnectIgpsportBody) -> Endpoint<IgpsportStatus> {
            Endpoint(.post, "igpsport", "connect", body: .json(body), timeout: 60)
        }

        public static func sync() -> Endpoint<IgpsportSyncResult> {
            Endpoint(.post, "igpsport", "sync", timeout: syncTimeout)
        }

        public static func disconnect() -> Endpoint<NoContent> {
            Endpoint(.delete, "igpsport", "disconnect")
        }
    }

    public enum HealthAutoExport {
        public static func status() -> Endpoint<HaeStatus> {
            Endpoint(.get, "health-auto-export", "status")
        }

        /// Replaces the key; the old one stops working.
        public static func generateKey() -> Endpoint<HaeKeyResponse> {
            Endpoint(.post, "health-auto-export", "generate-key")
        }

        /// Forgets the key and the health history that came with it.
        public static func clear() -> Endpoint<NoContent> {
            Endpoint(.delete, "health-auto-export")
        }
    }
}
