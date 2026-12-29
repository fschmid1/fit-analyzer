import SwiftUI
import UserNotifications

@main
struct FitAnalyzerApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup { ProbeView() }
            .onChange(of: scenePhase, initial: true) { _, phase in
                UserDefaults.standard.set(phase != .background, forKey: LogKey.isForeground)
            }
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
