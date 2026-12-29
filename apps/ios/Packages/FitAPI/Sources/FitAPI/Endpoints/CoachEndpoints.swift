import Foundation

/// Which check-ins to list. Dismissed ones are never listed.
public struct CheckinQuery: Hashable, Sendable {
    /// At most 200; the server's default is 50.
    public var limit: Int?
    /// `nextCursor` of the page before.
    public var before: String?
    public var kind: CheckinKind?
    public var rideKey: String?
    public var activityId: String?
    /// YYYY-MM-DD.
    public var date: String?

    public init(
        limit: Int? = nil, before: String? = nil, kind: CheckinKind? = nil, rideKey: String? = nil,
        activityId: String? = nil, date: String? = nil
    ) {
        self.limit = limit
        self.before = before
        self.kind = kind
        self.rideKey = rideKey
        self.activityId = activityId
        self.date = date
    }
}

extension API {
    /// The coach's check-ins, which make up the Inbox.
    public enum Coach {
        public static func checkins(_ query: CheckinQuery = CheckinQuery()) -> Endpoint<CoachCheckinsResponse> {
            Endpoint(
                .get, "coach", "checkins",
                query: .init(present: [
                    "limit": query.limit.map(String.init), "before": query.before, "kind": query.kind?.rawValue,
                    "rideKey": query.rideKey, "activityId": query.activityId, "date": query.date,
                ]))
        }

        public static func checkin(_ id: String) -> Endpoint<CoachCheckin> {
            Endpoint(.get, "coach", "checkins", id)
        }

        public static func unreadCount() -> Endpoint<UnreadCountResponse> {
            Endpoint(.get, "coach", "checkins", "unread-count")
        }

        public static func markRead(_ id: String) -> Endpoint<CheckinResponse> {
            Endpoint(.post, "coach", "checkins", id, "read")
        }

        public static func dismiss(_ id: String) -> Endpoint<CheckinResponse> {
            Endpoint(.post, "coach", "checkins", id, "dismiss")
        }

        public static func markAllRead() -> Endpoint<MarkedReadResponse> {
            Endpoint(.post, "coach", "checkins", "read-all")
        }
    }

    public enum TrainingState {
        public static func notes() -> Endpoint<TrainingNotesResponse> {
            Endpoint(.get, "training-state", "notes")
        }

        public static func createNote(_ body: CreateTrainingNoteBody) -> Endpoint<NoteResponse> {
            Endpoint(.post, "training-state", "notes", body: .json(body))
        }

        public static func updateNote(_ id: String, _ body: UpdateTrainingNoteBody) -> Endpoint<NoteResponse> {
            Endpoint(.patch, "training-state", "notes", id, body: .json(body))
        }

        public static func deleteNote(_ id: String) -> Endpoint<NoContent> {
            Endpoint(.delete, "training-state", "notes", id)
        }

        /// Past Plan refreshes, one per Plan week.
        public static func refreshLog() -> Endpoint<PlanRefreshLogResponse> {
            Endpoint(.get, "training-state", "refresh-log")
        }
    }

    public enum Plan {
        /// The plan from today on.
        public static func get() -> Endpoint<TrainingPlanResponse> {
            Endpoint(.get, "plan", timeout: 60)
        }

        /// The plan including the week before and after a day, YYYY-MM-DD.
        public static func getAround(_ date: String) -> Endpoint<TrainingPlanResponse> {
            Endpoint(.get, "plan", query: [URLQueryItem(name: "date", value: date)], timeout: 60)
        }

        /// Lets the coach plan anew. Answers when the coach is done, which can
        /// take minutes.
        public static func refresh() -> Endpoint<RefreshPlanResponse> {
            Endpoint(.post, "plan", "refresh", timeout: runDeadline)
        }
    }

    /// The server stops any coach run after this long.
    static let runDeadline: TimeInterval = 15 * 60
}
