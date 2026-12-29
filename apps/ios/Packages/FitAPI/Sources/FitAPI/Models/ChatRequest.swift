import Foundation

/// The athlete's message that a coach run answers.
public struct ChatUserMessage: Hashable, Sendable, Identifiable {
    /// Keep it when sending the same message again: the server stores it once.
    public var id: String
    public var text: String
    public var attachments: [TrainerAttachmentRef]
    public var createdAt: Date

    public init(
        id: String = UUID().uuidString.lowercased(), text: String, attachments: [TrainerAttachmentRef] = [],
        createdAt: Date = .now
    ) {
        self.id = id
        self.text = text
        self.attachments = attachments
        self.createdAt = createdAt
    }
}

/// Body of POST /api/trainer/chat. Only the new message is sent; the server
/// has the rest of the thread.
public struct ChatRequest: Encodable, Hashable, Sendable {
    public var threadId: String
    /// Chosen by the app, so that it can attach again after a lost connection.
    public var streamId: String
    public var message: ChatUserMessage

    public init(threadId: String, streamId: String = UUID().uuidString.lowercased(), message: ChatUserMessage) {
        self.threadId = threadId
        self.streamId = streamId
        self.message = message
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(threadId, forKey: .threadId)
        try container.encode(streamId, forKey: .streamId)
        try container.encode([WireMessage(message)], forKey: .messages)
    }

    private enum CodingKeys: String, CodingKey { case threadId, streamId, messages }

    /// The message in the shape of the web app's chat library.
    private struct WireMessage: Encodable {
        let id: String
        let role = "user"
        let createdAt: Timestamp
        let parts: [Part]

        init(_ message: ChatUserMessage) {
            id = message.id
            createdAt = Timestamp(message.createdAt)
            parts =
                (message.text.isEmpty ? [] : [.text(message.text)]) + message.attachments.map(Part.image)
        }
    }

    private enum Part: Encodable {
        case text(String)
        case image(TrainerAttachmentRef)

        private enum CodingKeys: String, CodingKey { case type, content, source, metadata }

        func encode(to encoder: any Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            switch self {
            case .text(let text):
                try container.encode("text", forKey: .type)
                try container.encode(text, forKey: .content)
            case .image(let attachment):
                try container.encode("image", forKey: .type)
                try container.encode(
                    ["type": "url", "value": "/api/trainer/attachments/\(attachment.id)"], forKey: .source)
                try container.encode(["attachment": attachment], forKey: .metadata)
            }
        }
    }
}
