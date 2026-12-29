import SwiftUI
import UserNotifications

@main
struct FitAnalyzerApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase
    private let app = AppModel.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .task { await app.start() }
                .onOpenURL(perform: open)
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            UserDefaults.standard.set(phase != .background, forKey: LogKey.isForeground)
            switch phase {
            case .active: Task { await app.activate() }
            case .background:
                if app.state != .signedOut { BackgroundRefresh.schedule() }
                let assertion = BackgroundAssertion(name: "Leaving")
                Task {
                    await app.updateFeatures(.leaving)
                    assertion.end()
                }
            default: break
            }
        }
    }

    private func open(_ url: URL) {
        let link = DeepLink(url: url)
        app.probes.recordDeepLink(url, link)
        if let link { app.router.open(link) }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    private var cover: LockCover?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        UserDefaults.standard.set(application.applicationState != .background, forKey: LogKey.isForeground)
        UNUserNotificationCenter.current().delegate = self
        BackgroundRefresh.register()
        cover = LockCover(.shared, .shared)
        HealthProbe.resumeObservers()
        return true
    }

    /// Nobody has to be told about the check-in on the screen.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        let link = SystemNotifications.link(of: notification.request.content)
        if case .checkin(let id) = link, await AppModel.shared.router.isShowing(checkin: id) { return [] }
        return [.banner, .list, .sound]
    }

    /// The router keeps the place until the start is over and somebody is signed in.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard let link = SystemNotifications.link(of: response.notification.request.content) else { return }
        await AppModel.shared.router.open(link)
    }
}
