/// The reply a run has produced so far. Ends up with the same message id, text
/// and tool calls as the server stores (trainerLoopAccumulator.ts).
public struct CoachReply: Equatable, Sendable {
    public enum Outcome: Equatable, Sendable {
        case finished(reason: String?)
        case failed(message: String)
        case stopped
    }

    public struct RunningTool: Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
    }

    public private(set) var messageId: String?
    public private(set) var text = ""
    public private(set) var reasoning = ""
    /// Tools that have answered.
    public private(set) var toolCalls: [UIToolCall] = []
    /// Tools the coach asked for that have not answered yet.
    public private(set) var runningTools: [RunningTool] = []
    /// Nil while the run is going.
    public private(set) var outcome: Outcome?

    private var arguments: [String: [String: JSONValue]] = [:]

    public init() {}

    public mutating func apply(_ event: CoachEvent) {
        switch event {
        case .messageStarted(let id): messageId = id
        case .text(_, let delta): text += delta
        case .reasoning(_, let delta): reasoning += delta
        case .toolCallStarted(let id, let name): runningTools.append(RunningTool(id: id, name: name))
        case .toolCallEnded(let id, _, let input):
            if case .object(let object) = input { arguments[id] = object }
        case .toolResult(let result): add(result)
        case .runFinished(let reason): end(.finished(reason: reason))
        case .runFailed(let message): end(.failed(message: message))
        case .stopped: end(.stopped)
        case .runStarted, .messageEnded, .reasoningStarted, .toolCallArguments, .unknown: break
        }
    }

    private mutating func end(_ outcome: Outcome) {
        self.outcome = outcome
        runningTools = []
    }

    private mutating func add(_ result: CoachToolResult) {
        let id = result.toolCallId
        runningTools.removeAll { $0.id == id }
        let call = UIToolCall(
            id: id,
            name: result.toolName,
            arguments: arguments.removeValue(forKey: id) ?? [:],
            status: result.error == nil ? .done : .error,
            result: ToolResult(
                id: id, name: result.toolName, content: result.content, display: result.display, error: result.error))
        if let index = toolCalls.firstIndex(where: { $0.id == id }) {
            toolCalls[index] = call
        } else {
            toolCalls.append(call)
        }
    }
}
