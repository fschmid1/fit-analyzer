import FitAPI
import FitCore
import SwiftUI

/// A Training note being written or changed.
struct NoteDraft: Hashable, Identifiable {
    let id = UUID()
    /// Nil for a new note.
    var noteId: String?
    var type = TrainingNoteType.feedback
    var text = ""
    /// YYYY-MM-DD, or nil when it holds until it is deleted.
    var until: String?

    init() {}

    init(_ note: TrainingNote) {
        noteId = note.id
        type = note.type
        text = note.text
        until = note.untilDate
    }
}

struct NoteEditor: View {
    /// Throws when the note could not be saved; it then stays open.
    let save: (NoteDraft) async throws -> Void
    let delete: (String) -> Void
    private let original: NoteDraft
    @State private var draft: NoteDraft
    @State private var isSaving = false
    @State private var problem: String?
    @State private var isAskingToDiscard = false
    @State private var isAskingToDelete = false
    @FocusState private var isWriting: Bool
    @Environment(\.dismiss) private var dismiss

    init(
        draft: NoteDraft, save: @escaping (NoteDraft) async throws -> Void, delete: @escaping (String) -> Void
    ) {
        self.save = save
        self.delete = delete
        original = draft
        _draft = State(initialValue: draft)
    }

    var body: some View {
        NavigationStack {
            Form {
                if draft.noteId == nil {
                    Picker("Type", selection: $draft.type) {
                        Text("Feedback").tag(TrainingNoteType.feedback)
                        Text("Constraint").tag(TrainingNoteType.constraint)
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                Section {
                    TextField(
                        "Text", text: $draft.text,
                        prompt: Text("e.g. No hard intervals on Fridays, or: longer warmups work better"), axis: .vertical
                    )
                    .lineLimit(3...12)
                    .focused($isWriting)
                }
                Section {
                    Toggle("Ends on a day", isOn: hasEnd)
                    if draft.until != nil {
                        DatePicker("Until", selection: end, displayedComponents: .date)
                            // The day is kept without a timezone, as in UTC.
                            .environment(\.timeZone, .gmt)
                    }
                } footer: {
                    Text("After this day the coach no longer reads the note.")
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
                }
                if draft.noteId != nil {
                    Button("Delete Training note", role: .destructive) { isAskingToDelete = true }
                        .alert("Delete this Training note?", isPresented: $isAskingToDelete) {
                            Button("Delete", role: .destructive) {
                                if let id = draft.noteId { delete(id) }
                                dismiss()
                            }
                            Button("Cancel", role: .cancel) {}
                        }
                }
            }
            .disabled(isSaving)
            .navigationTitle(draft.noteId == nil ? "New Training note" : "Training note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if draft == original { dismiss() } else { isAskingToDiscard = true } }
                        .disabled(isSaving)
                        .alert("Discard the changes?", isPresented: $isAskingToDiscard) {
                            Button("Discard", role: .destructive) { dismiss() }
                            Button("Keep editing", role: .cancel) {}
                        }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving {
                        ProgressView()
                    } else {
                        Button("Save", action: submit).disabled(isEmpty || draft == original)
                    }
                }
            }
        }
        .interactiveDismissDisabled(isSaving || draft != original)
        .onAppear { isWriting = draft.noteId == nil }
    }

    private var isEmpty: Bool { draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var hasEnd: Binding<Bool> {
        Binding {
            draft.until != nil
        } set: { isOn in
            let today = Date.now.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
            draft.until = isOn ? original.until ?? PlanDay.adding(7, to: today) : nil
        }
    }

    private var end: Binding<Date> {
        Binding {
            draft.until.flatMap(PlanDay.date) ?? .now
        } set: {
            draft.until = PlanDay.text($0)
        }
    }

    private func submit() {
        isSaving = true
        problem = nil
        Task {
            do {
                try await save(draft)
                dismiss()
            } catch {
                problem = "Not saved. \(error.localizedDescription)"
            }
            isSaving = false
        }
    }
}
