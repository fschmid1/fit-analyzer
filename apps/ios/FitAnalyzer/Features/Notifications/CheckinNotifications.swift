import FitAPI
import FitCore
import FitStore
import Foundation
import Observation
import UserNotifications

/// The app's own notifications about check-ins, and the number on its icon.
/// They stand in for ntfy where that did not deliver; see
/// `CheckinAnnouncements` for who announces what.
@MainActor @Observable
final class CheckinNotifications: AccountFeature {
    private static let isOnKey = "checkinNotifications"
    private static let memoryKey = "announcedCheckins"

    /// The switch belongs to the phone and outlives a sign-out.
    private(set) var isOn: Bool
    private(set) var permission = UNAuthorizationStatus.notDetermined

    @ObservationIgnored private weak var app: AppModel?
    @ObservationIgnored private let centre: any NotificationCentre
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: () -> Date

    /// The parameters are for tests.
    init(
        _ app: AppModel, centre: any NotificationCentre = SystemNotifications(), defaults: UserDefaults = .standard,
        now: @escaping () -> Date = { .now }
    ) {
        self.app = app
        self.centre = centre
        self.defaults = defaults
        self.now = now
        isOn = defaults.bool(forKey: Self.isOnKey)
        followUnreadCount()
    }

    var isBlocked: Bool { isOn && permission == .denied }

    private var isAllowed: Bool { [.authorized, .provisional, .ephemeral].contains(permission) }

    /// Without one, the next update starts it, so nothing older is announced.
    private var memory: CheckinAnnouncements? {
        get { defaults.data(forKey: Self.memoryKey).flatMap { try? JSONDecoder().decode(CheckinAnnouncements.self, from: $0) } }
        set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.memoryKey) }
    }

    // MARK: Switch

    func turn(on: Bool) async {
        isOn = on
        defaults.set(on, forKey: Self.isOnKey)
        memory = on ? CheckinAnnouncements(since: now()) : nil
        guard on else {
            centre.removeAll()
            return await centre.setBadge(0)
        }
        await centre.askPermission()
        await refreshPermission()
        // It may have been switched off while iOS was asking.
        if isOn, isAllowed, let app { await centre.setBadge(app.unreadCheckins) }
    }

    /// It changes in iOS Settings, without a word to the app.
    func refreshPermission() async { permission = await centre.permission() }

    // MARK: AccountFeature

    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
        guard isOn, moment != .leaving, let app else { return }
        await refreshPermission()
        if permission == .notDetermined, moment == .active {
            // The question got lost, or the switch is from before a restore.
            await centre.askPermission()
            await refreshPermission()
        }
        guard app.isCurrent(connection), isOn else { return }
        // What happens while iOS blocks them is not caught up on later.
        guard isAllowed else { return memory = nil }
        if memory == nil { memory = CheckinAnnouncements(since: now()) }

        // Offline there is nothing new, and the badge is still right.
        guard let page = try? await connection.library.refreshCheckins().value, app.isCurrent(connection) else { return }
        app.showUnreadCheckins(page.unreadCount, from: connection.id)
        await centre.setBadge(page.unreadCount)
        await removeRead(page)

        guard app.isCurrent(connection), memory?.due(in: page.checkins).isEmpty == false else { return }
        let quietUntil = await quietHours(connection, page.timezone).end(at: now())
        // Another update may have announced some during the waits above.
        for notice in memory?.due(in: page.checkins) ?? [] {
            await announce(notice, at: quietUntil, for: connection)
        }
    }

    func forgetAccount() async {
        memory = nil
        centre.removeAll()
        await centre.setBadge(0)
    }

    // MARK: Steps

    /// Remembers it first: one that is lost in a crash is still in the inbox,
    /// but nobody wants to hear twice.
    private func announce(_ notice: CheckinNotice, at date: Date?, for connection: AppModel.Connection) async {
        guard let app, app.isCurrent(connection), isOn, var memory else { return }
        memory.remember(notice)
        self.memory = memory
        do {
            try await centre.show(notice, at: date)
            if !app.isCurrent(connection) || !isOn { centre.remove([notice.checkinId]) }
        } catch {
            guard app.isCurrent(connection) else { return }
            self.memory?.forget(notice)
        }
    }

    private func quietHours(_ connection: AppModel.Connection, _ timezone: String) async -> QuietHours {
        var settings = try? await connection.library.fetch(API.Me.settings(), as: .settings).value
        if settings == nil { settings = await connection.library.cached(.settings)?.value }
        return QuietHours(settings?.proactive, timezone: timezone)
    }

    /// Takes back the notifications of check-ins that are read, dismissed or gone.
    private func removeRead(_ page: CoachCheckinsResponse) async {
        let unread = Set(page.checkins.filter { $0.status == .unread }.map(\.id))
        let done = await centre.shownCheckins().filter { !unread.contains($0) }
        if !done.isEmpty { centre.remove(done) }
    }

    /// Reading or dismissing a check-in in the app changes the count.
    private func followUnreadCount() {
        withObservationTracking {
            _ = app?.unreadCheckins
        } onChange: { [weak self] in
            // Called just before the change.
            Task { @MainActor in
                guard let self else { return }
                self.followUnreadCount()
                await self.unreadCountChanged()
            }
        }
    }

    private func unreadCountChanged() async {
        guard isOn, let app, app.state != .signedOut, let connection = app.connection else { return }
        await centre.setBadge(app.unreadCheckins)
        if let page = await connection.library.cachedCheckins()?.value, app.isCurrent(connection) {
            await removeRead(page)
        }
    }
}
