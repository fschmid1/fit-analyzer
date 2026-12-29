import FitAPI
import FitCore
import SwiftUI
import UIKit

/// What can be done with a whole thread. The list and the open chat offer the
/// same, so the dialogs live here.
@MainActor @Observable
final class ThreadActions {
    fileprivate var renaming: TrainerThread?
    fileprivate var newName = ""
    fileprivate var deleting: TrainerThread?
    fileprivate var exported: ExportedThread?
    fileprivate var notice: String?
    var problem: String?

    fileprivate struct ExportedThread: Identifiable {
        let id = UUID()
        let file: URL
    }

    func run(_ action: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await action()
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}

struct ThreadMenu: View {
    let thread: TrainerThread
    let coach: CoachStore
    let actions: ThreadActions
    /// Called with a copy that was made of the thread.
    let open: (TrainerThread) -> Void

    var body: some View {
        Button("Rename", systemImage: "pencil") {
            actions.newName = thread.name
            actions.renaming = thread
        }
        Button("Fork", systemImage: "arrow.triangle.branch") {
            actions.run { open(try await coach.fork(thread)) }
        }
        Button("Export", systemImage: "square.and.arrow.up") {
            actions.run { actions.exported = .init(file: try await coach.export(thread)) }
        }
        let isCompacting = coach.compacting.contains(thread.id)
        Button(isCompacting ? "Compacting…" : "Compact", systemImage: "arrow.down.right.and.arrow.up.left") {
            actions.run {
                if let copy = try await coach.compact(thread) {
                    open(copy)
                } else {
                    actions.notice = "The latest messages are always kept, and there are no older ones to summarize."
                }
            }
        }
        .disabled(isCompacting)
        Button("Delete", systemImage: "trash", role: .destructive) { actions.deleting = thread }
    }
}

extension View {
    func threadActions(
        _ actions: ThreadActions, coach: CoachStore, onDelete: @escaping (TrainerThread) -> Void = { _ in }
    ) -> some View {
        modifier(ThreadDialogs(actions: actions, coach: coach, onDelete: onDelete))
    }
}

private struct ThreadDialogs: ViewModifier {
    @Bindable var actions: ThreadActions
    let coach: CoachStore
    let onDelete: (TrainerThread) -> Void

    func body(content: Content) -> some View {
        content
            .alert("Rename thread", isPresented: isShown(\.renaming), presenting: actions.renaming) { thread in
                TextField("Name", text: $actions.newName)
                Button("Cancel", role: .cancel) {}
                Button("Save") {
                    let name = actions.newName.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !name.isEmpty, name != thread.name else { return }
                    actions.run { try await coach.rename(thread, to: name) }
                }
            }
            .alert("Delete thread?", isPresented: isShown(\.deleting), presenting: actions.deleting) { thread in
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) {
                    actions.run {
                        try await coach.delete(thread)
                        onDelete(thread)
                    }
                }
            } message: { thread in
                Text("Are you sure you want to delete “\(thread.name)”?")
            }
            .alert("Nothing to compact", isPresented: isShown(\.notice)) {
                Button("OK") {}
            } message: {
                Text(actions.notice ?? "")
            }
            .problemAlert($actions.problem)
            .sheet(item: $actions.exported) { ShareSheet(file: $0.file).presentationDetents([.medium, .large]) }
    }

    private func isShown<Value>(_ value: ReferenceWritableKeyPath<ThreadActions, Value?>) -> Binding<Bool> {
        Binding {
            actions[keyPath: value] != nil
        } set: {
            if !$0 { actions[keyPath: value] = nil }
        }
    }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let file: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [file], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
