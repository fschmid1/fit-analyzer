import Foundation

extension API {
    public enum Activities {
        /// Every ride, newest first, without its records.
        public static func list() -> Endpoint<ActivitiesResponse> {
            Endpoint(.get, "activities")
        }

        public static func get(_ id: String) -> Endpoint<StoredActivity> {
            Endpoint(.get, "activities", id)
        }

        /// Uploads the bytes of a .fit file. Every upload becomes its own ride,
        /// so do not repeat one whose answer got lost without asking the user.
        public static func uploadFit(_ data: Data) -> Endpoint<CreatedActivityResponse> {
            Endpoint(
                .post, "activities", "fit", body: .data(data, contentType: "application/octet-stream"), timeout: 120)
        }

        public static func updateIntervals(_ id: String, _ body: UpdateIntervalsBody) -> Endpoint<NoContent> {
            Endpoint(.patch, "activities", id, "intervals", body: .json(body))
        }

        public static func delete(_ id: String) -> Endpoint<NoContent> {
            Endpoint(.delete, "activities", id)
        }

        /// What the managed block of the ride's Strava description would say.
        public static func stravaDescription(_ id: String) -> Endpoint<StravaDescriptionPreview> {
            Endpoint(.get, "activities", id, "strava-description")
        }

        /// - Parameters:
        ///   - text: Replaces the generated text.
        ///   - force: Overwrites a block the athlete edited on Strava.
        public static func publishStravaDescription(
            _ id: String, text: String? = nil, force: Bool? = nil
        ) -> Endpoint<StravaDescriptionPublishResponse> {
            struct Body: Encodable {
                let text: String?
                let force: Bool?
            }
            return descriptionAction(
                Endpoint(
                    .post, "activities", id, "strava-description", "publish",
                    body: .json(Body(text: text, force: force)), timeout: 60))
        }

        public static func removeStravaDescription(
            _ id: String, force: Bool = false
        ) -> Endpoint<StravaDescriptionPublishResponse> {
            descriptionAction(
                Endpoint(
                    .delete, "activities", id, "strava-description",
                    query: force ? [URLQueryItem(name: "force", value: "1")] : [], timeout: 60))
        }

        /// The server says what went wrong in the `status` of the body, and the
        /// HTTP status only repeats it.
        private static func descriptionAction(
            _ endpoint: Endpoint<StravaDescriptionPublishResponse>
        ) -> Endpoint<StravaDescriptionPublishResponse> {
            var endpoint = endpoint
            endpoint.answeringErrors = [404, 409, 502]
            return endpoint
        }
    }

    public enum Sessions {
        /// Completed sessions that are not rides, newest first.
        public static func list() -> Endpoint<CrossTrainingSessionsResponse> {
            Endpoint(.get, "sessions")
        }
    }

    public enum Heatmap {
        /// Both days are YYYY-MM-DD and included.
        public static func get(start: String, end: String) -> Endpoint<HeatmapResponse> {
            Endpoint(.get, "heatmap", query: .dateRange(start: start, end: end), timeout: 60)
        }
    }

    public enum Health {
        /// Health metrics now, and ride totals and history for the period. Both
        /// days are YYYY-MM-DD and included.
        public static func stats(start: String, end: String) -> Endpoint<StatsResponse> {
            Endpoint(.get, "health", query: .dateRange(start: start, end: end), timeout: 60)
        }

        public static func syncStatus() -> Endpoint<HealthSyncStatus> {
            Endpoint(.get, "health", "sync")
        }

        /// Uploads days and workouts from Apple Health. Safe to repeat.
        public static func sync(_ body: HealthSyncBody) -> Endpoint<HealthSyncStatus> {
            Endpoint(.post, "health", "sync", body: .json(body), timeout: 60)
        }
    }
}

extension [URLQueryItem] {
    fileprivate static func dateRange(start: String, end: String) -> Self {
        [URLQueryItem(name: "startDate", value: start), URLQueryItem(name: "endDate", value: end)]
    }

    /// Leaves out the parameters without a value.
    init(present values: KeyValuePairs<String, String?>) {
        self = values.compactMap { name, value in value.map { URLQueryItem(name: name, value: $0) } }
    }
}
