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

    private(set) var state = State.unknown {
        // Unknown again means that only the watching ended.
        didSet { if state != oldValue, state != .unknown { onRunning(isRunning) } }
    }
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
    /// Hears when a run begins and when it is over.
    @ObservationIgnored var onRunning: (Bool) -> Void = { _ in } {
        didSet { if isRunning { onRunning(true) } }
    }
    @ObservationIgnored private let id: String
    @ObservationIgnored private let library: FitLibrary
    @ObservationIgnored private let runs: CoachRuns
    @ObservationIgnored private var watching: Task<Void, Never>?
    /// Goes up when `watching` changes hands, so that a task which was replaced
    /// or detached can tell, and leaves its successor alone.
    @ObservationIgnored private var turn = 0
    /// When what is known about the run was true. An older answer is out of
    /// date, and joining the run it speaks of could start a new one.
    @ObservationIgnored private var knownAt = Date.distantPast
    /// A ride without an analysis gets one when it is opened, once.
    @ObservationIgnored private var mayStart = true
    /// Nobody watched the run to its end, so what became of it is not known.
    @ObservationIgnored private var lostRun = false
    /// The athlete ended the run, but the server may not have noted it yet.
    @ObservationIgnored private var wasStopped = false
    @ObservationIgnored private var stopping: Task<Void, Never>?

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
    func load(_ activity: StoredActivity, at loadedAt: Date = .now) {
        guard watching == nil, loadedAt > knownAt else { return }
        // SwiftUI hands over the last answer again when the screen comes back,
        // and a run it speaks of may be over: that takes a new answer.
        if lostRun, activity.isBeingAnalyzed { return reconnect() }
        knownAt = loadedAt
        adopt(activity)
    }

    private func adopt(_ activity: StoredActivity) {
        report = activity.analysis
        toolCalls = activity.analysisToolCalls ?? []
        lostRun = false
        switch activity.analysisStatus {
        case .queued?, .running?:
            // Watching a run that is being stopped could start it again.
            // A queued one may need starting after a server restart; a running
            // one may be over by now, and posting would start it again.
            if wasStopped {
                catchUp { [self] in adopt($0) }
            } else {
                watch(join: activity.analysisStatus == .running)
            }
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
            if activity.analysisStatus == .done { adopt(activity) } else { watch() }
        }
    }

    /// Finds out what became of a run that was left or whose connection was lost.
    func reconnect() {
        guard lostRun else { return }
        catchUp { [self] in adopt($0) }
    }

    /// Stops watching, because nobody is looking. The run goes on, and
    /// `reconnect` finds it again.
    func detach() {
        guard let watching else { return }
        watching.cancel()
        self.watching = nil
        turn += 1
        knownAt = .now
        guard isRunning else { return }
        state = .unknown
        lostRun = true
    }

    func stop() {
        guard !isStopping else { return }
        isStopping = true
        wasStopped = true
        stopping = Task {
            do {
                // The stream ends then, and `watch` reads what is stored.
                try await runs.stopAnalysis(activityId: id)
            } catch {
                wasStopped = false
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

    /// Makes `work` the one task that watches. It gets its turn, to check with
    /// `isCurrent` after every wait.
    private func follow(_ work: @escaping (_ turn: Int) async -> Void) {
        watching?.cancel()
        turn += 1
        let mine = turn
        watching = Task {
            await work(mine)
            if isCurrent(mine) { watching = nil }
        }
    }

    private func isCurrent(_ turn: Int) -> Bool { turn == self.turn }

    private func catchUp(_ then: @escaping (StoredActivity) -> Void) {
        guard watching == nil else { return }
        state = .running
        reply = CoachReply()
        follow { [self] in await readStored($0, then) }
    }

    /// Hands over what the server has now, and with it the turn.
    private func readStored(_ turn: Int, _ then: (StoredActivity) -> Void) async {
        do {
            var stored = try await library.refreshActivity(id)
            if wasStopped, stored.value.isBeingAnalyzed {
                // The stream ends a moment before the server notes it, and
                // watching now would start the analysis again.
                await stopping?.value
                try await Task.sleep(for: .seconds(1))
                try Task.checkCancellation()
                wasStopped = false
                stored = try await library.refreshActivity(id)
            }
            guard isCurrent(turn) else { return }
            watching = nil
            knownAt = stored.updatedAt
            then(stored.value)
        } catch {
            guard isCurrent(turn) else { return }
            lostRun = true
            state = .failed(error.localizedDescription)
        }
    }

    private func watch(regenerate: Bool = false, join: Bool = false) {
        state = .running
        lostRun = false
        wasStopped = false
        reply = CoachReply()
        follow { [self] turn in
            do {
                let events =
                    join ? runs.joinAnalysis(activityId: id) : runs.analyze(activityId: id, regenerate: regenerate)
                for try await event in events {
                    // Events that were already waiting arrive in spite of a cancel.
                    guard isCurrent(turn) else { return }
                    reply.apply(event)
                    if case .toolResult(let result) = event { apply(result) }
                }
                guard isCurrent(turn) else { return }
                knownAt = .now
                await finish(turn)
            } catch {
                guard isCurrent(turn) else { return }
                knownAt = .now
                fail(error)
            }
        }
    }

    private func finish(_ turn: Int) async {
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
            await readStored(turn) { adopt($0) }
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

extension StoredActivity {
    fileprivate var isBeingAnalyzed: Bool { analysisStatus == .queued || analysisStatus == .running }
}

extension JSONValue {
    fileprivate func decoded<Value: Decodable>(_ type: Value.Type) throws -> Value {
        try JSONDecoder().decode(type, from: JSONEncoder().encode(self))
    }
}
