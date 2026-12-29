import FitCore
import UserNotifications

/// What the app needs of iOS's notifications. Tests have their own.
@MainActor
protocol NotificationCentre: Sendable {
    func permission() async -> UNAuthorizationStatus
    func askPermission() async
    /// Shows it at once, or at a later time.
    func show(_ notice: CheckinNotice, at date: Date?) async throws
    /// The check-ins with a notification that is shown or waits for its time.
    func shownCheckins() async -> [String]
    func remove(_ checkinIds: [String])
    func removeAll()
    func setBadge(_ count: Int) async
}

struct SystemNotifications: NotificationCentre {
    private static let prefix = "checkin/"
    private nonisolated static let linkKey = "link"

    private var center: UNUserNotificationCenter { .current() }

    func permission() async -> UNAuthorizationStatus { await center.notificationSettings().authorizationStatus }

    func askPermission() async { _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge]) }

    func show(_ notice: CheckinNotice, at date: Date?) async throws {
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.body = notice.body
        content.sound = .default
        content.threadIdentifier = "checkins"
        content.userInfo = [Self.linkKey: "\(DeepLink.scheme)://checkin/\(notice.checkinId)"]
        let trigger = date.map {
            UNTimeIntervalNotificationTrigger(timeInterval: max(1, $0.timeIntervalSinceNow), repeats: false)
        }
        try await center.add(
            UNNotificationRequest(identifier: Self.prefix + notice.checkinId, content: content, trigger: trigger))
    }

    func shownCheckins() async -> [String] {
        let delivered = await center.deliveredNotifications().map(\.request.identifier)
        let pending = await center.pendingNotificationRequests().map(\.identifier)
        return (delivered + pending).filter { $0.hasPrefix(Self.prefix) }.map { String($0.dropFirst(Self.prefix.count)) }
    }

    func remove(_ checkinIds: [String]) {
        let ids = checkinIds.map { Self.prefix + $0 }
        center.removeDeliveredNotifications(withIdentifiers: ids)
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    func removeAll() {
        center.removeAllDeliveredNotifications()
        center.removeAllPendingNotificationRequests()
    }

    func setBadge(_ count: Int) async { try? await center.setBadgeCount(count) }

    /// Where tapping a notification leads.
    nonisolated static func link(of content: UNNotificationContent) -> DeepLink? {
        (content.userInfo[linkKey] as? String).flatMap(URL.init(string:)).flatMap(DeepLink.init(url:))
    }
}
