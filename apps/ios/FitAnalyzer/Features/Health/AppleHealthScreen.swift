import FitCore
import SwiftUI

struct AppleHealthScreen: View {
    let connection: AppModel.Connection
    @Environment(AppModel.self) private var app

    var body: some View {
        if let health = app.health {
            AppleHealthForm(connection: connection, health: health)
        }
    }
}

private struct AppleHealthForm: View {
    let connection: AppModel.Connection
    let health: HealthFeature
    @Environment(AppModel.self) private var app
    @State private var isAsking = false
    @State private var isConfirming = false
    @State private var problem: String?
    @State private var refresh = UIApplication.shared.backgroundRefreshStatus

    /// The same place on every iOS version the app runs on.
    private static let permissions = "Settings > Privacy & Security > Health > FIT Analyzer"

    var body: some View {
        Form {
            if !health.isAvailable {
                Text("Apple Health is not available on this device.").foregroundStyle(.secondary)
            } else if health.isOn {
                status
                actions
            } else {
                introduction
            }
        }
        .animation(.default, value: health.isOn)
        .problemAlert($problem)
        .task(id: app.signIns) { await health.refreshStatus(connection) }
        .onReceive(
            NotificationCenter.default.publisher(for: UIApplication.backgroundRefreshStatusDidChangeNotification)
        ) { _ in refresh = UIApplication.shared.backgroundRefreshStatus }
    }

    private var introduction: some View {
        Section {
            Text("Gives the coach and the statistics your recovery data, straight from this phone.")
            ForEach(
                [
                    ("bed.double", "Sleep and sleep stages"), ("heart", "Resting heart rate and HRV"),
                    ("lungs", "Respiration, blood oxygen, temperature"), ("scalemass", "Weight"),
                    ("figure.run", "Workouts other than rides"),
                ], id: \.0
            ) { icon, text in Label(text, systemImage: icon) }
            Button(action: connect) {
                HStack {
                    ActionLabel(title: "Connect Apple Health", icon: "heart.text.square")
                    Spacer()
                    if isAsking { ProgressView() }
                }
            }
            .disabled(isAsking || app.state != .signedIn)
        } footer: {
            Text(
                "iOS asks what the app may read, and maybe how much of the past: choose all recorded data. The last "
                    + "year is sent first, then whatever is new, also in the background if Background App Refresh is "
                    + "on. Rides are left out, because they arrive as recordings.")
        }
    }

    @ViewBuilder private var status: some View {
        Section {
            Toggle("Sync Apple Health", isOn: Binding { true } set: { if !$0 { Task { await health.turnOff() } } })
            if let progress = health.progress {
                ProgressView(value: Double(progress.sentDays), total: Double(progress.totalDays)) {
                    Text("Sending your history")
                } currentValueLabel: {
                    Text("\(progress.sentDays) of \(progress.totalDays) days")
                }
            }
            LabeledContent(
                "Last sync",
                value: health.lastSync?.formatted(date: .abbreviated, time: .shortened)
                    ?? (health.isSyncing ? "Running" : "None yet"))
            LabeledContent(
                "Newest day",
                value: health.newestDay.flatMap { CalendarDay.date($0) }?.formatted(date: .abbreviated, time: .omitted)
                    ?? "None yet")
        } footer: {
            Text("Newest day with sleep, resting heart rate or HRV. If a value is missing, check \(Self.permissions).")
        }
        if let trouble = health.problem { troubleSection(trouble) }
        // Without it iOS never wakes the app for new health data, and nothing else tells.
        if refresh != .available {
            Section {
                Label {
                    Text(
                        "Background App Refresh is off, so new data is only sent while the app is open. Turn it on in "
                            + "Settings > General > Background App Refresh.")
                } icon: {
                    Image(systemName: "moon.zzz").foregroundStyle(.secondary)
                }
            }
        }
    }

    private func troubleSection(_ trouble: HealthFeature.Problem) -> some View {
        Section {
            Label {
                switch trouble {
                case .nothingFound:
                    Text(
                        "Apple Health gave no data. Either it has none yet, or the app may not read it; iOS does not "
                            + "say which. Check \(Self.permissions).")
                case .notAsked: Text("iOS has not asked yet what the app may read.")
                case .failed(let message): Text("The last sync failed. It is tried again by itself. \(message)")
                }
            } icon: {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.gradient)
            }
            if trouble == .notAsked {
                Button(action: connect) { ActionLabel(title: "Allow access", icon: "heart.text.square") }
                    .disabled(isAsking || app.state != .signedIn)
            }
        }
    }

    private var actions: some View {
        Section {
            Button {
                Task { await health.sync(connection) }
            } label: {
                HStack {
                    ActionLabel(title: "Sync now", icon: "arrow.triangle.2.circlepath")
                    Spacer()
                    if health.isSyncing { ProgressView() }
                }
            }
            .disabled(health.isSyncing)
            Button {
                isConfirming = true
            } label: {
                ActionLabel(title: "Send everything again", icon: "arrow.up.heart")
            }
            .confirmationDialog("Send everything again?", isPresented: $isConfirming, titleVisibility: .visible) {
                Button("Send the last year again") { Task { await health.sendEverythingAgain(connection) } }
            } message: {
                Text(
                    "Helps when days are missing or wrong. Values from Apple Health replace those on the server. "
                        + "What you deleted in Apple Health since the last sync is removed, everything else stays.")
            }
        } footer: {
            Text("Turning the sync off keeps what the server already has.")
        }
        .disabled(app.state != .signedIn)
    }

    private func connect() {
        isAsking = true
        Task {
            do {
                // The sheet is what the button waits for, not the sync after it.
                try await health.connect(connection) { isAsking = false }
            } catch {
                problem = error.localizedDescription
            }
            isAsking = false
        }
    }
}

/// The row under Integrations. What it says is known on the phone.
struct AppleHealthRow: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        IntegrationLink(integration: .appleHealth) {
            let health = app.health
            IntegrationStateLabel(
                state: health?.isOn != true ? .off : health?.problem == nil ? .connected : .attention)
        }
    }
}

/// Stands where health values would be.
struct HealthHint: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let isOn = app.health?.isOn == true
        NavigationLink(value: Route.more(.integration(.appleHealth))) {
            HStack(spacing: 12) {
                Image(systemName: "heart.text.square").font(.title2).foregroundStyle(.tint).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(isOn ? "No health data yet" : "Connect Apple Health").font(.headline)
                    Text(
                        isOn
                            ? "See how the Apple Health sync is doing."
                            : "Sleep, resting heart rate and HRV then show up here."
                    ).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").foregroundStyle(.tertiary).accessibilityHidden(true)
            }
            .contentShape(.rect)
            .card()
        }
        .buttonStyle(.plain)
    }
}
