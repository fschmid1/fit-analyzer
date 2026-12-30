import SwiftUI
import UIKit

/// The switch for the app's own notifications. It is stored on the phone at
/// once, unlike the settings around it.
struct NotificationsSection: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if let notifications = app.feature(CheckinNotifications.self) { Content(notifications: notifications) }
    }

    private struct Content: View {
        let notifications: CheckinNotifications
        @Environment(\.scenePhase) private var scenePhase
        @Environment(\.openURL) private var openURL

        var body: some View {
            Section {
                Toggle(
                    "Notify on this iPhone",
                    isOn: Binding { notifications.isOn } set: { isOn in Task { await notifications.turn(on: isOn) } })
                if notifications.isBlocked {
                    Label("Notifications are turned off in iOS Settings.", systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                    Button("Open iOS Settings") {
                        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                    }
                }
            } header: {
                Text("This iPhone")
            } footer: {
                Text(
                    "Announces check-ins that ntfy did not deliver, and shows the number of unread ones on the app "
                        + "icon. iOS decides when the app may look for new ones, so they can be hours late. Quiet "
                        + "hours apply. Takes effect without saving.")
            }
            .task(id: scenePhase) { await notifications.refreshPermission() }
        }
    }
}
