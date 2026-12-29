import AppIntents
import FitAPI
import FitCore
import FitStore

enum NoteKind: String, AppEnum {
    case feedback, constraint

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Kind of note"
    static let caseDisplayRepresentations: [NoteKind: DisplayRepresentation] = [
        .feedback: DisplayRepresentation(title: "Feedback", subtitle: "How training went or felt"),
        .constraint: DisplayRepresentation(title: "Constraint", subtitle: "What the plan has to respect"),
    ]

    var type: TrainingNoteType {
        switch self {
        case .feedback: .feedback
        case .constraint: .constraint
        }
    }
}

struct LogNoteIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a training note"
    static let description = IntentDescription("Saves a note that the coach reads when it plans and answers.")
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    @Parameter(
        title: "Note", inputOptions: .init(capitalizationType: .sentences),
        requestValueDialog: "What should the coach know?")
    var text: String
    @Parameter(title: "Kind", default: .feedback)
    var kind: NoteKind
    @Parameter(
        title: "Until", description: "The last day the coach reads the note. Empty: until you delete it.", kind: .date)
    var until: Date?

    static var parameterSummary: some ParameterSummary {
        Summary("Log \(\.$text) as \(\.$kind)") { \.$until }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let connection = try await AppModel.shared.connectionForIntent()
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw $text.needsValueError("What should the coach know?")
        }
        try await Self.save(text, kind, until: until, in: connection.library)
        guard let until else { return .result(dialog: "Saved for the coach.") }
        return .result(dialog: "Saved for the coach, until \(until.formatted(date: .abbreviated, time: .omitted)).")
    }

    static func save(
        _ text: String, _ kind: NoteKind, until: Date?, in library: FitLibrary, now: Date = .now
    ) async throws {
        let day = until.map { CalendarDay.string($0) }
        if let day, day < CalendarDay.string(now) {
            throw IntentProblem("The note was not saved: its last day is already over.")
        }
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try await library.createNote(CreateTrainingNoteBody(type: kind.type, text: text, untilDate: day))
        } catch where error.isSignedOut {
            throw IntentProblem.signedOut
        } catch {
            switch SendOnceError(error) {
            case .notSent(let reason), .refused(let reason): throw IntentProblem("The note was not saved. \(reason)")
            case .unknown:
                throw IntentProblem(
                    "The server did not answer, so the note may or may not be saved. "
                        + "Look at your training notes in FIT Analyzer before you log it again.")
            }
        }
    }
}
