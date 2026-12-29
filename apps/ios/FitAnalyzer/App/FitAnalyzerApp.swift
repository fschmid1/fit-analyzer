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
        if app.uploads.open(url) { return }
        let link = DeepLink(url: url)
        app.probes.recordDeepLink(url, link)
        if let link { app.router.open(link) }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        UserDefaults.standard.set(application.applicationState != .background, forKey: LogKey.isForeground)
        UNUserNotificationCenter.current().delegate = self
        BackgroundRefresh.register()
        HealthProbe.resumeObservers()
        return true
    }

    /// Show the test notification even while the app is open.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}
