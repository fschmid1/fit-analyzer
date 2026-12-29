import FitAPI
import Foundation

/// What the app's own notification about a check-in says.
public struct CheckinNotice: Equatable, Sendable {
    public let checkinId: String
    public let title: String
    public let body: String

    public init(_ checkin: CoachCheckin) {
        checkinId = checkin.id
        title = checkin.title
        body =
            switch checkin.kind {
            case .rideDebrief, .missedWorkout: excerpt(checkin.preview, max: 180)
            // The words ntfy uses: no health numbers on the Lock Screen.
            case .readiness:
                "Today's readiness check-in is ready — open the app for the coach's verdict and adjustment."
            // Nobody knows what a kind added later tells about the athlete.
            default: "Your coach wrote a new check-in."
            }
    }
}

/// Which check-ins the app has announced, kept across launches.
///
/// The app cannot see what ntfy showed, so the server's push status decides:
/// only what ntfy failed to deliver, or was never asked to, is announced here.
public struct CheckinAnnouncements: Codable, Equatable, Sendable {
    /// More than the server ever sends in one list.
    static let limit = 400

    /// Older check-ins are never announced.
    public let since: Date
    /// The newest last.
    private var announced: [String] = []

    public init(since: Date) { self.since = since }

    /// The unread check-ins that nothing has announced yet, oldest first.
    /// Those ntfy is still busy with are left for the next time.
    public func due(in checkins: [CoachCheckin]) -> [CheckinNotice] {
        checkins
            .filter { checkin in
                checkin.status == .unread && (checkin.pushStatus == .error || checkin.pushStatus == .none)
                    && checkin.createdAt.date.map { $0 > since } ?? false && !announced.contains(checkin.id)
            }
            // The server always writes them in the same form, so text order is time order.
            .sorted { ($0.createdAt.rawValue, $0.id) < ($1.createdAt.rawValue, $1.id) }
            .map(CheckinNotice.init)
    }

    public mutating func remember(_ notice: CheckinNotice) {
        forget(notice)
        announced.append(notice.checkinId)
        announced.removeFirst(max(0, announced.count - Self.limit))
    }

    /// For one that could not be shown.
    public mutating func forget(_ notice: CheckinNotice) { announced.removeAll { $0 == notice.checkinId } }
}

/// The athlete's quiet hours, by the same rules as on the server.
public struct QuietHours: Equatable, Sendable {
    let start: String
    let end: String
    let timezone: TimeZone

    /// Without settings, the ones the server starts with.
    public init(_ settings: ProactiveSettings?, timezone: String) {
        start = settings?.quietStart ?? "22:00"
        end = settings?.quietEnd ?? "07:00"
        self.timezone = TimeZone(identifier: timezone) ?? .gmt
    }

    /// When they are over, or nil when it is not quiet.
    public func end(at now: Date) -> Date? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timezone
        let clock = calendar.dateComponents([.hour, .minute], from: now)
        guard let hour = clock.hour, let minute = clock.minute, start != end else { return nil }
        let time = String(format: "%02d:%02d", hour, minute)
        let isQuiet = start < end ? time >= start && time < end : time >= start || time < end
        let parts = end.split(separator: ":").compactMap { Int($0) }
        guard isQuiet, parts.count == 2 else { return nil }
        return calendar.nextDate(
            after: now, matching: DateComponents(hour: parts[0], minute: parts[1]), matchingPolicy: .nextTime)
    }
}
