import Foundation

/// The outcome of a tool the coach ran, with the payload of its card.
public struct CoachToolResult: Equatable, Sendable {
    public let toolCallId: String
    public let toolName: String
    public let content: String
    public let display: JSONValue?
    public let error: String?

    public init(toolCallId: String, toolName: String, content: String, display: JSONValue?, error: String?) {
        self.toolCallId = toolCallId
        self.toolName = toolName
        self.content = content
        self.display = display
        self.error = error
    }
}

/// One step of a coach run, as the server streams it. The text and reasoning
/// events carry only what is new.
public enum CoachEvent: Equatable, Sendable {
    case runStarted(runId: String)
    case messageStarted(id: String)
    case text(messageId: String, delta: String)
    case messageEnded(id: String)
    case reasoningStarted(stepId: String)
    case reasoning(stepId: String, delta: String)
    case toolCallStarted(id: String, name: String)
    case toolCallArguments(id: String, delta: String)
    /// `input` is null when the coach sent arguments that are no JSON object.
    case toolCallEnded(id: String, name: String, input: JSONValue)
    case toolResult(CoachToolResult)
    case runFinished(reason: String?)
    case runFailed(message: String)
    /// Something a newer server sends.
    case unknown(type: String)
    /// Made here, not by the server: the run ended without a final event,
    /// because someone stopped it. What was stored is on the server.
    case stopped

    var isTerminal: Bool {
        switch self {
        case .runFinished, .runFailed, .stopped: true
        default: false
        }
    }

    /// Never fails: events are counted to resume a stream, so each one counts,
    /// readable or not.
    init(data: String) {
        guard let chunk = try? JSONDecoder().decode(Chunk.self, from: Data(data.utf8)) else {
            self = .unknown(type: "")
            return
        }
        switch chunk.type {
        case "RUN_STARTED": self = .runStarted(runId: chunk.runId ?? "")
        case "TEXT_MESSAGE_START": self = .messageStarted(id: chunk.messageId ?? "")
        case "TEXT_MESSAGE_CONTENT": self = .text(messageId: chunk.messageId ?? "", delta: chunk.delta ?? "")
        case "TEXT_MESSAGE_END": self = .messageEnded(id: chunk.messageId ?? "")
        case "STEP_STARTED": self = .reasoningStarted(stepId: chunk.stepId ?? "")
        case "STEP_FINISHED": self = .reasoning(stepId: chunk.stepId ?? "", delta: chunk.delta ?? "")
        case "TOOL_CALL_START": self = .toolCallStarted(id: chunk.toolCallId ?? "", name: chunk.toolName ?? "")
        case "TOOL_CALL_ARGS": self = .toolCallArguments(id: chunk.toolCallId ?? "", delta: chunk.delta ?? "")
        case "TOOL_CALL_END":
            self = .toolCallEnded(
                id: chunk.toolCallId ?? "", name: chunk.toolName ?? "", input: chunk.input ?? .null)
        case "TOOL_RESULT":
            self = .toolResult(
                CoachToolResult(
                    toolCallId: chunk.toolCallId ?? "", toolName: chunk.toolName ?? "",
                    content: chunk.content ?? "", display: chunk.display?.value, error: chunk.error?.message))
        case "RUN_FINISHED": self = .runFinished(reason: chunk.finishReason)
        case "RUN_ERROR": self = .runFailed(message: chunk.error?.message ?? "Coach run failed")
        default: self = .unknown(type: chunk.type)
        }
    }

    private struct Chunk: Decodable {
        let type: String
        let runId, messageId, stepId, toolCallId, toolName, delta, content, finishReason: String?
        let input: JSONValue?
        let display: ToolPayload?
        let error: Failure?
    }

    /// Runs report `{message}`, tools a plain string.
    private struct Failure: Decodable {
        let message: String?

        init(from decoder: any Decoder) throws {
            let value = try JSONValue(from: decoder)
            message = value.stringValue ?? value["message"]?.stringValue
        }
    }
}
