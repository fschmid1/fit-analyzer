import FitAPI
import FitStore
import Foundation
import Observation

/// The coach's analysis of a ride. The run belongs to the server: this only
/// watches it, and leaving the screen does not end it.
@MainActor @Observable
final class RideAnalysisModel {
    enum State: Equatable {
        /// Only the cached copy is known, which may be behind.
        case unknown
        case running
        case done
        case failed(String)
    }

    private(set) var state = State.unknown
    /// The stored report.
    private(set) var report: String?
    private(set) var toolCalls: [UIToolCall] = []
    /// What the run in progress has written so far.
    private(set) var reply = CoachReply()
    private(set) var isStopping = false
    private(set) var isSending = false
    var problem: String?

    @ObservationIgnored var onHighlight: (ChartHighlight) -> Void = { _ in }
    @ObservationIgnored var onProfileChange: () -> Void = {}
    @ObservationIgnored private let id: String
    @ObservationIgnored private let library: FitLibrary
    @ObservationIgnored private let runs: CoachRuns
    @ObservationIgnored private var watching: Task<Void, Never>?
    /// A ride without an analysis gets one when it is opened, once.
    @ObservationIgnored private var mayStart = true
    /// The run went on when the connection to it was lost.
    @ObservationIgnored private var lostRun = false

    @ObservationIgnored private var wasStopped = false

    init(_ activity: StoredActivity, library: FitLibrary, runs: CoachRuns) {
        id = activity.id
        self.library = library
        self.runs = runs
        report = activity.analysis
        toolCalls = activity.analysisToolCalls ?? []
    }

    var isRunning: Bool { state == .running }
    var hasFailed: Bool { if case .failed = state { true } else { false } }
    var canSend: Bool { !isRunning && !isSending && report?.isEmpty == false }

    /// Takes over what the server has, and watches or starts a run if needed.
    func load(_ activity: StoredActivity) {
        guard watching == nil else { return }
        report = activity.analysis
        toolCalls = activity.analysisToolCalls ?? []
        lostRun = false
        switch activity.analysisStatus {
        case .queued?, .running?: watch()
        case .error?: state = .failed(activity.analysisError ?? "Analysis failed")
        case .done?: state = .done
        default:
            // Not after a stop: it would start what the athlete just ended.
            if mayStart { watch() } else { state = .done }
        }
        mayStart = false
    }

    func regenerate() { watch(regenerate: true) }

    /// Starts a failed analysis again. It may have come to an end meanwhile,
    /// and posting then would begin a new one.
    func retry() {
        catchUp { [self] activity in
            if activity.analysisStatus == .done { load(activity) } else { watch() }
        }
    }

    /// Finds out what became of a run whose connection was lost.
    func reconnect() {
        guard lostRun else { return }
        catchUp { [self] in load($0) }
    }

    /// Stops watching, because nobody is looking. The run goes on.
    func detach() {
        watching?.cancel()
        watching = nil
    }

    func stop() {
        guard !isStopping else { return }
        isStopping = true
        wasStopped = true
        Task {
            do {
                // The stream ends then, and `watch` reads what is stored.
                try await runs.stopAnalysis(activityId: id)
            } catch {
                problem = error.localizedDescription
            }
            isStopping = false
        }
    }

    /// Answers with the chat the report is in now.
    func sendToCoach() async -> String? {
        guard canSend, let report else { return nil }
        isSending = true
        defer { isSending = false }
        do {
            return try await library.sendReportToCoach(id, report, toolCalls: toolCalls)
        } catch {
            problem = "The analysis could not be sent to the coach. \(error.localizedDescription)"
            return nil
        }
    }

    private func catchUp(_ then: @escaping (StoredActivity) -> Void) {
        guard watching == nil else { return }
        state = .running
        reply = CoachReply()
        watching = Task {
            do {
                let activity = try await library.refreshActivity(id).value
                guard !Task.isCancelled else { return }
                watching = nil
                then(activity)
            } catch {
                guard !Task.isCancelled else { return }
                watching = nil
                state = .failed(error.localizedDescription)
            }
        }
    }

    private func watch(regenerate: Bool = false) {
        watching?.cancel()
        state = .running
        lostRun = false
        wasStopped = false
        reply = CoachReply()
        watching = Task {
            do {
                for try await event in runs.analyze(activityId: id, regenerate: regenerate) {
                    reply.apply(event)
                    if case .toolResult(let result) = event { apply(result) }
                }
                guard !Task.isCancelled else { return }
                await finish()
            } catch {
                guard !Task.isCancelled else { return }
                fail(error)
            }
            watching = nil
        }
    }

    private func finish() async {
        switch reply.outcome {
        case .finished:
            let text = reply.text.trimmingCharacters(in: .whitespacesAndNewlines)
            // The server stores that as a failure, too.
            guard !text.isEmpty else { return state = .failed("The coach produced no report") }
            report = text
            toolCalls = reply.toolCalls
            state = .done
            await library.keepReport(id, text, toolCalls: reply.toolCalls)
        case .failed(let message): state = .failed(message)
        case .stopped, nil:
            // Ended by someone, or while nobody was connected. Either way the
            // server knows what there is now.
            do {
                var activity = try await library.refreshActivity(id).value
                if wasStopped, activity.analysisStatus == .running {
                    // The stream ends a moment before the server notes it, and
                    // watching now would start the analysis again.
                    try await Task.sleep(for: .seconds(1))
                    activity = try await library.refreshActivity(id).value
                }
                guard !Task.isCancelled else { return }
                watching = nil
                load(activity)
            } catch {
                guard !Task.isCancelled else { return }
                state = .failed(error.localizedDescription)
            }
        }
    }

    private func fail(_ error: any Error) {
        lostRun = error as? CoachRunError == .connectionLost
        // The error's own words are about a chat message.
        let message =
            switch error as? CoachRunError {
            case .connectionLost: "Lost the connection to the analysis. Retry to reconnect."
            case .interrupted: "The analysis was interrupted. Retry to start it again."
            case .notReceived, .unreachable: "Could not reach the server. Check your connection and retry."
            case nil: error.localizedDescription
            }
        state = .failed(message)
    }

    private func apply(_ result: CoachToolResult) {
        guard result.error == nil else { return }
        switch result.toolName {
        case "highlight_chart":
            guard let display = result.display, var highlight = try? display.decoded(ChartHighlight.self),
                highlight.startSeconds >= 0, highlight.endSeconds >= highlight.startSeconds
            else { return }
            highlight.activityId = highlight.activityId ?? id
            onHighlight(highlight)
        case "update_profile", "set_zones", "reset_zones": onProfileChange()
        default: break
        }
    }
}

extension JSONValue {
    fileprivate func decoded<Value: Decodable>(_ type: Value.Type) throws -> Value {
        try JSONDecoder().decode(type, from: JSONEncoder().encode(self))
    }
}
