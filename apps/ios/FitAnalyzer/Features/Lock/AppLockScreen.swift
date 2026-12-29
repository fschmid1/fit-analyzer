import SwiftUI

struct AppLockScreen: View {
    private let lock = AppLock.shared
    @State private var problem: String?

    var body: some View {
        @Bindable var lock = lock
        Form {
            Section {
                Toggle("Lock the app", isOn: Binding { lock.isOn } set: { turn(on: $0) }).disabled(lock.isAsking)
                if lock.isOn {
                    Picker("Lock after", selection: $lock.delay) {
                        ForEach(AppLock.delays, id: \.self) { minutes in
                            Text(minutes == 0 ? "At once" : minutes == 1 ? "1 minute" : "\(minutes) minutes").tag(minutes)
                        }
                    }
                }
            } footer: {
                Text(
                    "Opens with \(DeviceOwner.name)\(DeviceOwner.name == "Passcode" ? "" : " or your passcode"). The app "
                        + "also locks when it starts anew, and the app switcher does not show its content. Widgets and "
                        + "notifications stay visible.")
            }
        }
        .navigationTitle("App lock")
        .navigationBarTitleDisplayMode(.inline)
        .problemAlert("App lock", $problem)
    }

    private func turn(on: Bool) {
        Task {
            if await lock.turn(on: on) == .noPasscode {
                problem = "Set a passcode in iOS Settings first. The app lock needs one."
            }
        }
    }
}
