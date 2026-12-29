import Foundation

public struct TrainingNoteType: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let constraint = Self(rawValue: "constraint")
    public static let feedback = Self(rawValue: "feedback")
    public static let narrative = Self(rawValue: "narrative")

    public static let known: [Self] = [.constraint, .feedback, .narrative]
}

public struct TrainingNoteAuthor: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let coach = Self(rawValue: "coach")
    public static let athlete = Self(rawValue: "athlete")

    public static let known: [Self] = [.coach, .athlete]
}

public struct TrainingNote: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var type: TrainingNoteType
    public var text: String
    /// The last day the coach still reads the note.
    public var untilDate: String?
    public var writtenDate: String
    public var author: TrainingNoteAuthor
    /// Set for narrative notes: one per Plan week.
    public var weekKey: String?
    public var createdAt: Timestamp
    public var updatedAt: Timestamp

    public init(
        id: String, type: TrainingNoteType, text: String, untilDate: String? = nil, writtenDate: String,
        author: TrainingNoteAuthor, weekKey: String? = nil, createdAt: Timestamp, updatedAt: Timestamp
    ) {
        self.id = id
        self.type = type
        self.text = text
        self.untilDate = untilDate
        self.writtenDate = writtenDate
        self.author = author
        self.weekKey = weekKey
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct TrainingNotesResponse: Codable, Hashable, Sendable {
    public var notes: [TrainingNote]

    public init(
        notes: [TrainingNote]
    ) {
        self.notes = notes
    }
}

public struct NoteResponse: Codable, Hashable, Sendable {
    public var note: TrainingNote

    public init(
        note: TrainingNote
    ) {
        self.note = note
    }
}

public struct CreateTrainingNoteBody: Codable, Hashable, Sendable {
    /// `constraint` or `feedback`; the coach writes narratives.
    public var type: TrainingNoteType
    public var text: String
    public var untilDate: String?

    public init(
        type: TrainingNoteType, text: String, untilDate: String? = nil
    ) {
        self.type = type
        self.text = text
        self.untilDate = untilDate
    }
}

public struct UpdateTrainingNoteBody: Codable, Hashable, Sendable {
    public var text: String?
    public var untilDate: Patch<String>?

    public init(
        text: String? = nil, untilDate: Patch<String>? = nil
    ) {
        self.text = text
        self.untilDate = untilDate
    }
}

public struct PlanRefreshLogEntry: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var weekKey: String
    public var weekStart: String?
    public var summary: String
    public var toolCalls: [UIToolCall]
    public var createdAt: Timestamp
    public var updatedAt: Timestamp

    public init(
        id: String, weekKey: String, weekStart: String? = nil, summary: String, toolCalls: [UIToolCall],
        createdAt: Timestamp, updatedAt: Timestamp
    ) {
        self.id = id
        self.weekKey = weekKey
        self.weekStart = weekStart
        self.summary = summary
        self.toolCalls = toolCalls
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct PlanRefreshLogResponse: Codable, Hashable, Sendable {
    public var entries: [PlanRefreshLogEntry]

    public init(
        entries: [PlanRefreshLogEntry]
    ) {
        self.entries = entries
    }
}
