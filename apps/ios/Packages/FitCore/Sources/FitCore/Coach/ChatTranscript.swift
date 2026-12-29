import FitAPI
import Foundation

/// The loaded part of a thread: its newest messages, and older ones as far as
/// the athlete has scrolled back.
public struct ChatTranscript: Equatable, Sendable {
    public static let pageSize = 20

    public private(set) var messages: [TrainerMessage] = []
    /// Where the next older page starts; nil when everything is loaded.
    public private(set) var olderCursor: String?
    /// All messages of the thread, loaded or not.
    public private(set) var total = 0
    /// Messages put here since the last page, which it may not know yet.
    private var added: Set<String> = []

    public init() {}

    /// Takes in the newest page. Older pages stay when they still connect to it.
    public mutating func refresh(_ page: TrainerChatHistory) {
        if let oldest = page.messages.first, let index = messages.firstIndex(where: { $0.id == oldest.id }), index > 0 {
            messages = messages[..<index] + page.messages
        } else {
            messages = page.messages
            olderCursor = page.hasMore ? page.nextCursor : nil
        }
        total = page.total
        added = []
    }

    /// Takes in the newest page and keeps what was added here meanwhile.
    public mutating func merge(_ page: TrainerChatHistory) {
        let own = messages.filter { added.contains($0.id) }
        refresh(page)
        for message in own where !messages.contains(where: { $0.id == message.id }) { put(message) }
    }

    /// Puts the next older page in front.
    public mutating func prepend(_ page: TrainerChatHistory) {
        let known = Set(messages.map(\.id))
        messages = page.messages.filter { !known.contains($0.id) } + messages
        olderCursor = page.hasMore ? page.nextCursor : nil
        total = page.total
    }

    /// Adds a message the server stores by itself, or replaces it.
    public mutating func put(_ message: TrainerMessage) {
        if let index = messages.firstIndex(where: { $0.id == message.id }) {
            messages[index] = message
        } else {
            messages.append(message)
            added.insert(message.id)
            total += 1
        }
    }

    public mutating func remove(_ id: String) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages.remove(at: index)
        total = max(0, total - 1)
    }

    /// Cuts the thread back to a message, which stays.
    public mutating func truncate(after id: String) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        total = max(0, total - (messages.count - index - 1))
        messages.removeSubrange((index + 1)...)
    }

    /// The question to ask again when a message is retried: the message itself
    /// or the one it answers. Nil when that one is not loaded.
    public func question(for id: String) -> TrainerMessage? {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return nil }
        return messages[...index].last { $0.role == .user }
    }
}

extension TrainerMessage {
    public init(_ message: ChatUserMessage) {
        self.init(
            id: message.id, role: .user, content: message.text, createdAt: Timestamp(message.createdAt),
            attachments: message.attachments.isEmpty ? nil : message.attachments)
    }

    /// What a finished or stopped run leaves in the thread; nil when it said
    /// nothing, which the server does not store either.
    public init?(_ reply: CoachReply, createdAt: Date = .now) {
        guard let id = reply.messageId else { return nil }
        let text = reply.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty, reply.toolCalls.isEmpty { return nil }
        self.init(
            id: id, role: .assistant, content: text, createdAt: Timestamp(createdAt),
            toolCalls: reply.toolCalls.isEmpty ? nil : reply.toolCalls)
    }

    /// A stored call is over, even one whose result was never recorded.
    public var settledToolCalls: [UIToolCall] {
        (toolCalls ?? []).filter { !$0.isSilent }.map { call in
            var call = call
            if call.status == .executing { call.status = .done }
            return call
        }
    }
}

extension CoachReply {
    /// Finished tools, then the ones still at work.
    public var shownToolCalls: [UIToolCall] {
        (toolCalls + runningTools.map { UIToolCall(id: $0.id, name: $0.name, arguments: [:], status: .executing) })
            .filter { !$0.isSilent }
    }

    public var isEmpty: Bool {
        reasoning.isEmpty && shownToolCalls.isEmpty && text.allSatisfy(\.isWhitespace)
    }
}

extension AsyncSequence where Element == CoachEvent, Self: Sendable {
    /// The reply as it grows. Events that arrive faster than the reader asks are
    /// folded together, so replaying a long reply is a few updates rather than
    /// thousands. The last state is always delivered.
    public func replies() -> AsyncThrowingStream<CoachReply, any Error> {
        AsyncThrowingStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
            let task = Task {
                var reply = CoachReply()
                do {
                    for try await event in self {
                        reply.apply(event)
                        continuation.yield(reply)
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
