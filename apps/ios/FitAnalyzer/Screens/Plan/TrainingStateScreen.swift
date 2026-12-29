import FitAPI
import FitCore
import FitStore
import SwiftUI

/// What the coach carries between conversations: the athlete can add to it and
/// remove from it.
struct TrainingStateScreen: View {
    let library: FitLibrary

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cached(.trainingState)
            } refresh: {
                try await library.refreshTrainingState()
            }
        ) { state in
            TrainingStateList(library: library, state: state)
        }
        .navigationTitle("Training state")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Keeps its own copy of the cached state, which a changed note replaces
/// without a refresh.
private struct TrainingStateList: View {
    let library: FitLibrary
    let state: TrainingState
    @State private var changed: TrainingState?
    @State private var editing: NoteDraft?
    @State private var deleting: TrainingNote?
    @State private var problem: String?

    var body: some View {
        let shown = changed ?? state
        List {
            Section {
                Button("Add Training note", systemImage: "plus") { editing = NoteDraft() }
            } footer: {
                Text(
                    "What the coach carries between conversations. Deleting a chat does not delete any of this.")
            }
            notes(
                shown, .constraint, "Constraints", "Time limits, injuries and availability the coach must respect.")
            notes(shown, .feedback, "Feedback", "What has worked, what has not, and what you prefer.")
            notes(shown, .narrative, "Narrative", "The coach's weekly record of how training is going.")
            Section {
                if shown.refreshes.isEmpty { Text("No Plan refreshes yet.").foregroundStyle(.secondary) }
                ForEach(shown.refreshes) { entry in
                    RefreshLogEntry(
                        entry: entry, title: "Week \(entry.weekKey)", isExpanded: entry.id == shown.refreshes.first?.id)
                }
            } header: {
                Text("Refresh log")
            } footer: {
                Text("Past Plan refreshes, one entry per Plan week.")
            }
            WeeklyRefreshSection(library: library, settings: shown.weeklyRefresh) { await reload() }
        }
        .onChange(of: state) { changed = nil }
        .sheet(item: $editing) { draft in
            NoteEditor(draft: draft) { draft in
                try await save(draft)
            } delete: {
                delete($0)
            }
        }
        .alert(
            "Delete this Training note?", isPresented: Binding { deleting != nil } set: { if !$0 { deleting = nil } },
            presenting: deleting
        ) { note in
            Button("Delete", role: .destructive) { delete(note.id) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("The coach will no longer know about it.")
        }
        .problemAlert($problem)
    }

    private func notes(
        _ state: TrainingState, _ type: TrainingNoteType, _ title: String, _ explanation: String
    ) -> some View {
        Section {
            let notes = state.notes.filter { $0.type == type }
            if notes.isEmpty { Text("No \(title.lowercased()) yet.").foregroundStyle(.secondary) }
            ForEach(notes) { note in
                NoteRow(note: note) { editing = NoteDraft(note) }
                    .swipeActions(allowsFullSwipe: false) {
                        // Not the destructive role, which takes the row away
                        // before the question is answered.
                        Button("Delete", systemImage: "trash") { deleting = note }.tint(.red)
                    }
                    .contextMenu {
                        if type != .narrative { Button("Edit", systemImage: "pencil") { editing = NoteDraft(note) } }
                        Button("Delete", systemImage: "trash", role: .destructive) { deleting = note }
                    }
            }
        } header: {
            Text(title)
        } footer: {
            Text(explanation)
        }
    }

    private func save(_ draft: NoteDraft) async throws {
        let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let id = draft.noteId {
            try await library.updateNote(
                id, UpdateTrainingNoteBody(text: text, untilDate: draft.until.map { .set($0) } ?? .clear))
        } else {
            try await library.createNote(
                CreateTrainingNoteBody(type: draft.type, text: text, untilDate: draft.until))
        }
        await reload()
    }

    private func delete(_ id: String) {
        Task {
            do {
                try await library.deleteNote(id)
            } catch let error as APIError where error.status == 404 {
                // Gone already, which is what was asked for.
            } catch {
                problem = "The Training note was not deleted. \(error.localizedDescription)"
            }
            await reload()
        }
    }

    private func reload() async {
        if let cached = await library.cached(.trainingState) { changed = cached.value }
    }
}

private struct NoteRow: View {
    let note: TrainingNote
    let edit: () -> Void

    var body: some View {
        if note.type == .narrative {
            VStack(alignment: .leading, spacing: 6) {
                MarkdownText(markdown: note.text)
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
        } else {
            Button(action: edit) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(note.text).foregroundStyle(Color.primary).multilineTextAlignment(.leading)
                        Text(detail).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "pencil").foregroundStyle(.tint).accessibilityHidden(true)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Edits the note")
        }
    }

    private var detail: String {
        let parts = [
            "Written \(formatDay(note.writtenDate))", note.untilDate.map { "until \(formatDay($0))" },
            note.author == .athlete ? "by you" : nil,
        ]
        return parts.compactMap(\.self).joined(separator: " · ")
    }
}

/// The coach's summary of one Plan refresh, with what it wrote to the plan.
struct RefreshLogEntry: View {
    let entry: PlanRefreshLogEntry
    let title: String
    @State var isExpanded = false

    var body: some View {
        DisclosureGroup(isExpanded: $isExpanded) {
            VStack(alignment: .leading, spacing: 10) {
                MarkdownText(markdown: entry.summary)
                ToolCallCards(calls: entry.toolCalls)
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                if let start = entry.weekStart {
                    Text("Week of \(formatDay(start))").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }
}

private struct WeeklyRefreshSection: View {
    let library: FitLibrary
    let settings: PlanRefreshSettings
    let reload: () async -> Void
    /// The position while it is being saved.
    @State private var pending: Bool?
    @State private var isConnected: Bool?
    @State private var problem: String?

    var body: some View {
        let isEnabled = pending ?? settings.enabled
        Section {
            Toggle(isOn: Binding { isEnabled } set: { save($0) }) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Weekly refresh")
                    Text(
                        isConnected == false
                            ? "Connect intervals.icu or Google Calendar first."
                            : "Runs each Sunday evening in your training timezone."
                    )
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                }
            }
            .disabled(pending != nil || (isConnected == false && !isEnabled))
            VStack(alignment: .leading, spacing: 2) {
                Text(settings.refreshedWeek.map { "Last refreshed week: \($0)" } ?? "No week refreshed yet")
                Text(status).foregroundStyle(settings.lastStatus == .error ? .red : .secondary)
            }
            .font(.footnote)
        } header: {
            Text("Automatic planning")
        }
        .task { isConnected = await library.cached(.plan)?.value.connected }
        .problemAlert("The setting was not saved", $problem)
    }

    private var status: String {
        switch settings.lastStatus {
        case .success:
            let date = settings.refreshedAt?.date?.formatted(date: .abbreviated, time: .shortened)
            return date.map { "Last refresh succeeded \($0)" } ?? "Last refresh succeeded"
        case .error: return settings.lastError.map { "Last refresh failed: \($0)" } ?? "Last refresh failed"
        default: return "No refresh has run yet"
        }
    }

    private func save(_ isEnabled: Bool) {
        pending = isEnabled
        Task {
            do {
                try await library.setWeeklyRefresh(isEnabled)
                await reload()
            } catch {
                problem = error.localizedDescription
            }
            pending = nil
        }
    }
}
