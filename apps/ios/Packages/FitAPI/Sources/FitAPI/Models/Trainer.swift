import Foundation

public struct ToolResult: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var content: String
    public var display: JSONValue?
    public var error: String?

    public init(
        id: String, name: String, content: String, display: JSONValue? = nil, error: String? = nil
    ) {
        self.id = id
        self.name = name
        self.content = content
        self.display = display
        self.error = error
    }

    /// Stored results of older messages may lack the text.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        content = try container.decodeIfPresent(String.self, forKey: .content) ?? ""
        display = try container.decodeIfPresent(ToolPayload.self, forKey: .display)?.value
        error = try container.decodeIfPresent(String.self, forKey: .error)
    }
}

/// What a tool returns for its card. A ride that was looked up comes with a
/// record for every second, which no card shows and which would cost seconds to
/// decode and megabytes to cache, so they are left out.
struct ToolPayload: Decodable {
    let value: JSONValue

    private struct Key: CodingKey {
        let stringValue: String
        let intValue: Int? = nil
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    init(from decoder: any Decoder) throws {
        guard let container = try? decoder.container(keyedBy: Key.self) else {
            value = try JSONValue(from: decoder)
            return
        }
        var object: [String: JSONValue] = [:]
        for key in container.allKeys where key.stringValue != "records" {
            object[key.stringValue] = try container.decode(JSONValue.self, forKey: key)
        }
        value = .object(object)
    }
}

public struct UIToolCallStatus: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let executing = Self(rawValue: "executing")
    public static let done = Self(rawValue: "done")
    public static let error = Self(rawValue: "error")

    public static let known: [Self] = [.executing, .done, .error]
}

/// A tool the coach called; the app shows it as a Tool card.
public struct UIToolCall: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var arguments: [String: JSONValue]
    public var status: UIToolCallStatus
    public var result: ToolResult?

    public init(
        id: String, name: String, arguments: [String: JSONValue], status: UIToolCallStatus, result: ToolResult? = nil
    ) {
        self.id = id
        self.name = name
        self.arguments = arguments
        self.status = status
        self.result = result
    }

    /// Tools without a Tool card: their result only says whether it was saved.
    public static let silentToolNames: Set<String> = ["record_training_note"]

    public var isSilent: Bool { Self.silentToolNames.contains(name) }
}

public struct ChartHighlight: Codable, Hashable, Sendable {
    public var activityId: String?
    public var startSeconds: Double
    public var endSeconds: Double
    public var label: String?
    public var color: String?

    public init(
        activityId: String? = nil, startSeconds: Double, endSeconds: Double, label: String? = nil, color: String? = nil
    ) {
        self.activityId = activityId
        self.startSeconds = startSeconds
        self.endSeconds = endSeconds
        self.label = label
        self.color = color
    }
}

public struct TrainerAttachmentKind: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let image = Self(rawValue: "image")

    public static let known: [Self] = [.image]
}

/// A stored image. Messages carry this reference, never the bytes.
public struct TrainerAttachment: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var kind: TrainerAttachmentKind
    public var name: String
    /// Size of the stored file.
    public var bytes: Int
    /// Pixel size, to lay the image out before it is loaded.
    public var width: Int
    public var height: Int
    public var mediaType: String

    public init(
        id: String, kind: TrainerAttachmentKind, name: String, bytes: Int, width: Int, height: Int, mediaType: String
    ) {
        self.id = id
        self.kind = kind
        self.name = name
        self.bytes = bytes
        self.width = width
        self.height = height
        self.mediaType = mediaType
    }
}

public typealias TrainerAttachmentRef = TrainerAttachment

public struct TrainerMessageRole: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let user = Self(rawValue: "user")
    public static let assistant = Self(rawValue: "assistant")

    public static let known: [Self] = [.user, .assistant]
}

public struct TrainerMessage: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var role: TrainerMessageRole
    public var content: String
    public var createdAt: Timestamp
    public var toolCalls: [UIToolCall]?
    public var attachments: [TrainerAttachmentRef]?

    public init(
        id: String, role: TrainerMessageRole, content: String, createdAt: Timestamp, toolCalls: [UIToolCall]? = nil,
        attachments: [TrainerAttachmentRef]? = nil
    ) {
        self.id = id
        self.role = role
        self.content = content
        self.createdAt = createdAt
        self.toolCalls = toolCalls
        self.attachments = attachments
    }
}

public struct TrainerThread: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var activityId: String
    public var coachModel: String?
    public var createdAt: Timestamp
    public var updatedAt: Timestamp
    public var messageCount: Int
    /// Approximate size of the context the coach reads.
    public var contextTokens: Int

    public init(
        id: String, name: String, activityId: String, coachModel: String? = nil, createdAt: Timestamp,
        updatedAt: Timestamp, messageCount: Int, contextTokens: Int
    ) {
        self.id = id
        self.name = name
        self.activityId = activityId
        self.coachModel = coachModel
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.messageCount = messageCount
        self.contextTokens = contextTokens
    }

    /// The activity id of every thread that is not about one ride.
    public static let generalActivityId = "general"
}

public struct TrainerChatHistory: Codable, Hashable, Sendable {
    public var threadId: String
    public var thread: TrainerThread
    public var messages: [TrainerMessage]
    public var updatedAt: Timestamp
    /// For the next, older page; nil when there is none.
    public var nextCursor: String?
    public var hasMore: Bool
    /// Number of stored messages, whatever the page holds.
    public var total: Int
    /// A coach run still going for this thread. Attach to it with `Trainer.attach`.
    public var activeStreamId: String?

    public init(
        threadId: String, thread: TrainerThread, messages: [TrainerMessage], updatedAt: Timestamp,
        nextCursor: String? = nil, hasMore: Bool, total: Int, activeStreamId: String? = nil
    ) {
        self.threadId = threadId
        self.thread = thread
        self.messages = messages
        self.updatedAt = updatedAt
        self.nextCursor = nextCursor
        self.hasMore = hasMore
        self.total = total
        self.activeStreamId = activeStreamId
    }
}

public struct AppendedMessage: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var role: TrainerMessageRole
    public var content: String
    public var toolCalls: [UIToolCall]?

    public init(
        id: String, role: TrainerMessageRole, content: String, toolCalls: [UIToolCall]? = nil
    ) {
        self.id = id
        self.role = role
        self.content = content
        self.toolCalls = toolCalls
    }
}

/// Finished messages to add to a thread without running the coach.
public struct AppendTrainerMessagesBody: Codable, Hashable, Sendable {
    public var messages: [AppendedMessage]

    public init(
        messages: [AppendedMessage]
    ) {
        self.messages = messages
    }
}

public struct Provider: OpenEnum {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }

    public static let openrouter = Self(rawValue: "openrouter")
    public static let ollamaCloud = Self(rawValue: "ollama-cloud")

    public static let known: [Self] = [.openrouter, .ollamaCloud]
}

public struct ModelEntry: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var provider: Provider
    /// False when the model cannot see images; nil when the server does not know.
    public var vision: Bool?

    public init(
        id: String, name: String, provider: Provider, vision: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.provider = provider
        self.vision = vision
    }
}

public struct ThreadsResponse: Codable, Hashable, Sendable {
    public var threads: [TrainerThread]

    public init(
        threads: [TrainerThread]
    ) {
        self.threads = threads
    }
}

public struct ThreadResponse: Codable, Hashable, Sendable {
    public var thread: TrainerThread

    public init(
        thread: TrainerThread
    ) {
        self.thread = thread
    }
}

public struct CompactThreadResponse: Codable, Hashable, Sendable {
    /// The compacted copy, or the original when there was nothing to compact.
    public var thread: TrainerThread
    public var messages: [TrainerMessage]
    public var compacted: Bool
    public var removed: Int?

    public init(
        thread: TrainerThread, messages: [TrainerMessage], compacted: Bool, removed: Int? = nil
    ) {
        self.thread = thread
        self.messages = messages
        self.compacted = compacted
        self.removed = removed
    }
}

public struct CompactionStatusResponse: Codable, Hashable, Sendable {
    public var running: Bool

    public init(
        running: Bool
    ) {
        self.running = running
    }
}

public struct CancelRunResponse: Codable, Hashable, Sendable {
    public var cancelled: Bool

    public init(
        cancelled: Bool
    ) {
        self.cancelled = cancelled
    }
}

public struct DeletedMessagesResponse: Codable, Hashable, Sendable {
    public var deleted: Int

    public init(
        deleted: Int
    ) {
        self.deleted = deleted
    }
}

public struct ModelsResponse: Codable, Hashable, Sendable {
    public var models: [ModelEntry]

    public init(
        models: [ModelEntry]
    ) {
        self.models = models
    }
}

public struct AttachmentResponse: Codable, Hashable, Sendable {
    public var attachment: TrainerAttachment

    public init(
        attachment: TrainerAttachment
    ) {
        self.attachment = attachment
    }
}
