import FitCore
import SwiftUI

/// Runs the actions of one screen: which are in flight and how the last one
/// ended. An action goes on when the screen is left, because the server does it
/// either way.
@MainActor @Observable
final class ActionRunner {
    private var running: Set<String> = []
    private var held: Set<String> = []
    var problem: String?
    private(set) var success: String?

    var isBusy: Bool { !running.isEmpty }
    /// Something is being stored whose failure the athlete must see.
    var holdsScreen: Bool { !held.isEmpty }

    func isRunning(_ name: String) -> Bool { running.contains(name) }

    /// Does nothing while the same action is still running.
    ///
    /// - Parameter mayLeave: For what takes minutes and shows on the server.
    func run(_ name: String, mayLeave: Bool = false, _ action: @escaping @MainActor () async throws -> ActionOutcome?) {
        guard running.insert(name).inserted else { return }
        if !mayLeave { held.insert(name) }
        problem = nil
        success = nil
        Task {
            do {
                if let outcome = try await action() {
                    if outcome.isProblem { problem = outcome.message } else { succeed(outcome.message) }
                }
            } catch {
                problem = error.localizedDescription
            }
            running.remove(name)
            held.remove(name)
        }
    }

    private func succeed(_ message: String) {
        success = message
        AccessibilityNotification.Announcement(message).post()
        Task {
            try? await Task.sleep(for: .seconds(5))
            if success == message { success = nil }
        }
    }
}

extension View {
    /// Shows how the runner's actions end, and keeps the screen open while one
    /// is storing something.
    func outcomes(of runner: ActionRunner) -> some View {
        @Bindable var runner = runner
        return safeAreaInset(edge: .bottom) {
            if let success = runner.success {
                Label {
                    Text(success)
                } icon: {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.good)
                }
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal)
                .padding(.vertical, 10)
                .background(.bar)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.default, value: runner.success)
        .navigationBarBackButtonHidden(runner.holdsScreen)
        .problemAlert($runner.problem)
    }
}

/// A button that shows a spinner while its action runs.
struct ActionButton: View {
    let title: String
    let icon: String
    let runner: ActionRunner
    let name: String
    var role: ButtonRole?
    let action: () -> Void

    var body: some View {
        Button(role: role, action: action) {
            HStack {
                ActionLabel(title: title, icon: icon, isDestructive: role == .destructive)
                Spacer()
                if runner.isRunning(name) { ProgressView() }
            }
        }
        .disabled(runner.isBusy)
    }
}

/// Part of a screen that loads on its own. The screen starts the loading; this
/// shows the content, or why there is none.
struct LoadedPart<Value: Sendable, Content: View>: View {
    let model: ScreenModel<Value>
    let retry: () async -> Void
    @ViewBuilder let content: (Value) -> Content

    var body: some View {
        if let value = model.value {
            content(value)
            if let problem = model.problem, let updatedAt = model.updatedAt {
                Text("Last update \(updatedAt.formatted(.relative(presentation: .named))). \(problem)")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        } else if let problem = model.problem {
            VStack(alignment: .leading, spacing: 8) {
                Text(problem).foregroundStyle(.secondary)
                Button("Try again") { Task { await retry() } }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity)
        }
    }
}

/// Grey while its button is disabled. A form leaves such a label black, which
/// looks like something to tap.
struct ActionLabel: View {
    let title: String
    let icon: String
    var isDestructive = false
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Label(title, systemImage: icon)
            .foregroundStyle(isEnabled ? (isDestructive ? Color.red : .accentColor) : .secondary)
            // The icon follows the tint of the list instead.
            .tint(isEnabled ? (isDestructive ? Color.red : .accentColor) : .secondary)
    }
}
