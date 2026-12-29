import FitAPI
import FitCore
import FitStore
import Foundation
import Observation

/// One open thread: its messages, the run answering right now and the composer.
/// It belongs to `CoachStore` and not to a view, so a reply goes on while the
/// athlete looks at something else.
@MainActor @Observable
final class ChatModel: Identifiable {
    enum Activity: Equatable {
        case idle
        /// The server has not answered yet.
        case sending
        case responding
    }

    let id: String
    let composer: Composer
    private(set) var thread: TrainerThread?
    private(set) var transcript = ChatTranscript()
    /// Whether there is content, be it from the cache.
    private(set) var isLoaded = false
    private(set) var updatedAt: Date?
    /// Why the content is not up to date.
    private(set) var loadProblem: String?
    /// The server no longer has the thread.
    private(set) var isGone = false

    /// The reply being written; it changes many times a second, so only the
    /// row that shows it may read it.
    private(set) var reply: CoachReply?
    private(set) var liveMessageId: String?
    private(set) var activity = Activity.idle
    /// A run is over, and what became of it is being read from the server.
    private(set) var isCheckingEnd = false
    /// Why the last run or action failed.
    private(set) var problem: String?
    /// The last run ended without a word.
    private(set) var hasNoReply = false
    /// The last question has no full answer, so asking again makes sense.
    private(set) var canAskAgain = false
    /// What the coach thought on the way to a reply. The server does not store it.
    private(set) var reasoning: [String: String] = [:]

    private(set) var isLoadingOlder = false
    private(set) var olderProblem: String?
    /// Goes up when the athlete sends something, which is worth scrolling to.
    private(set) var sends = 0

    @ObservationIgnored private let library: FitLibrary
    @ObservationIgnored private let runs: CoachRuns
    @ObservationIgnored private let client: APIClient
    @ObservationIgnored private let onToolFinished: (UIToolCall) -> Void
    @ObservationIgnored private var run: Run?
    @ObservationIgnored private var isEditing = false
    /// Whether the server's messages were read, not just cached ones.
    @ObservationIgnored private var hasReadHistory = false
    /// Goes up with every change made here, so that an answer that was asked
    /// for earlier does not undo it.
    @ObservationIgnored private var revision = 0

    /// About 15 updates a second: fluent to read, cheap to draw.
    private static let updateInterval = Duration.milliseconds(66)

    private struct Run {
        let streamId: String
        /// The id of the message it answers.
        let question: String
        let startedAt: Date
        /// The message to give back when it does not arrive.
        var unsent: ChatUserMessage?
        var task: Task<Void, Never>?
    }

    init(
        id: String, client: APIClient, library: FitLibrary, runs: CoachRuns, images: AttachmentImages,
        onToolFinished: @escaping (UIToolCall) -> Void
    ) {
        self.id = id
        self.client = client
        self.library = library
        self.runs = runs
        self.onToolFinished = onToolFinished
        composer = Composer(client: client, images: images)
    }

    var isRunning: Bool { activity != .idle }
    /// The run in progress: the message it answers, and since when.
    var going: (question: String, startedAt: Date)? { run.map { ($0.question, $0.startedAt) } }
    /// Nothing here would be lost with the model.
    var isDisposable: Bool { !isRunning && !isEditing && composer.isEmpty && composer.unconfirmed == nil }

    // MARK: - Loading

    /// Shows what is cached, then what the server has. Joins a run in progress.
    func open() async {
        if !isLoaded, let cached = await library.cached(.history(id)), !isLoaded {
            show(cached)
        }
        await refresh()
    }

    func refresh() async { _ = await readHistory() }

    /// Answers whether the messages are now those of the server.
    private func readHistory() async -> Bool {
        let revision = revision
        do {
            let fresh = try await library.refreshHistory(id)
            loadProblem = nil
            isGone = false
            if revision == self.revision, run == nil {
                show(fresh)
                hasReadHistory = true
                if let streamId = fresh.value.activeStreamId {
                    let question = fresh.value.messages.last { $0.role == .user }
                    watch(
                        runs.attach(streamId: streamId), streamId, question: question?.id ?? "",
                        startedAt: question?.createdAt.date ?? .now)
                }
                return true
            } else if !hasReadHistory {
                // The first message went out before the thread was read.
                show(fresh)
                hasReadHistory = true
            } else {
                thread = fresh.value.thread
            }
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch let error as APIError where error.status == 404 {
            isGone = true
        } catch APIError.signedOut where isLoaded {
            // The root view asks for a new sign-in; the content stays.
        } catch {
            loadProblem = error.localizedDescription
        }
        return false
    }

    /// `willShow` is called right before the messages go in.
    func loadOlder(willShow: () -> Void = {}) async {
        guard let cursor = transcript.olderCursor, !isLoadingOlder else { return }
        isLoadingOlder = true
        olderProblem = nil
        defer { isLoadingOlder = false }
        do {
            let page = try await library.olderHistory(id, before: cursor, limit: ChatTranscript.pageSize)
            guard transcript.olderCursor == cursor else { return }
            if !page.messages.isEmpty { willShow() }
            transcript.prepend(page)
        } catch {
            olderProblem = error.localizedDescription
        }
    }

    /// The thread as changed elsewhere, such as its name or model.
    func update(_ thread: TrainerThread) { self.thread = thread }

    private func show(_ history: Cached<TrainerChatHistory>) {
        thread = history.value.thread
        // Until the server's messages were read once, the ones written here may
        // be newer than the page.
        if hasReadHistory { transcript.refresh(history.value) } else { transcript.merge(history.value) }
        updatedAt = history.updatedAt
        isLoaded = true
        for message in history.value.messages where message.role == .user {
            composer.confirm(message.id)
            if run?.unsent?.id == message.id { run?.unsent = nil }
        }
    }

    // MARK: - Asking

    func send() {
        guard !isRunning, !isEditing, composer.canSend else { return }
        let message = composer.takeMessage()
        transcript.put(TrainerMessage(message))
        ask(message, unsent: message)
    }

    /// Asks the question of a message again. What followed it is deleted.
    func retry(_ messageId: String) async {
        guard let question = transcript.question(for: messageId), !isEditing else { return }
        isEditing = true
        defer { isEditing = false }
        await stop()
        guard !isRunning else { return }
        do {
            _ = try await client.send(API.Trainer.truncateAfter(id, messageId: question.id))
        } catch {
            problem = error.localizedDescription
            return
        }
        transcript.truncate(after: question.id)
        ask(
            ChatUserMessage(
                id: question.id, text: question.content, attachments: question.attachments ?? [],
                createdAt: question.createdAt.date ?? .now))
    }

    func delete(_ messageId: String) async {
        problem = nil
        do {
            _ = try await client.send(API.Trainer.deleteMessage(id, messageId: messageId))
            revision += 1
            transcript.remove(messageId)
            hasNoReply = false
            canAskAgain = false
        } catch {
            problem = error.localizedDescription
        }
    }

    private func ask(_ message: ChatUserMessage, unsent: ChatUserMessage? = nil) {
        let request = ChatRequest(threadId: id, message: message)
        sends += 1
        watch(runs.send(request), request.streamId, question: message.id, startedAt: .now, unsent: unsent)
    }

    // MARK: - Running

    /// Ends the run on the server. When that fails the run goes on, and so does
    /// watching it.
    func stop() async {
        guard let run else { return }
        do {
            try await runs.stop(streamId: run.streamId)
        } catch {
            if self.run?.streamId == run.streamId { problem = "Could not stop the coach. \(error.localizedDescription)" }
            return
        }
        guard self.run?.streamId == run.streamId else { return }
        let last = reply ?? CoachReply()
        run.task?.cancel()
        settle(last)
        hasNoReply = TrainerMessage(last) == nil && composer.unconfirmed == nil
        canAskAgain = hasNoReply
    }

    /// Forgets the thread without touching its run on the server.
    func detach() {
        run?.task?.cancel()
        run = nil
        composer.clear()
    }

    private func watch(
        _ events: CoachRuns.Events, _ streamId: String, question: String, startedAt: Date,
        unsent: ChatUserMessage? = nil
    ) {
        run?.task?.cancel()
        revision += 1
        problem = nil
        hasNoReply = false
        canAskAgain = false
        reply = CoachReply()
        liveMessageId = nil
        activity = .sending
        run = Run(streamId: streamId, question: question, startedAt: startedAt, unsent: unsent)
        run?.task = Task { [weak self] in
            var last = CoachReply()
            var failure: (any Error)?
            var finishedTools: Set<String> = []
            do {
                for try await reply in events.replies() {
                    guard let self, self.run?.streamId == streamId else { return }
                    last = reply
                    self.show(reply)
                    for call in reply.toolCalls where finishedTools.insert(call.id).inserted { onToolFinished(call) }
                    try await Task.sleep(for: Self.updateInterval)
                }
            } catch {
                failure = error
            }
            guard let self, !Task.isCancelled, self.run?.streamId == streamId else { return }
            await end(last, failure)
        }
    }

    private func show(_ reply: CoachReply) {
        self.reply = reply
        if liveMessageId != reply.messageId { liveMessageId = reply.messageId }
        if activity != .responding { activity = .responding }
        // The server stores the question before it answers.
        if let message = run?.unsent {
            run?.unsent = nil
            composer.confirm(message.id)
        }
    }

    private func end(_ last: CoachReply, _ failure: (any Error)?) async {
        isCheckingEnd = true
        defer { isCheckingEnd = false }
        // A message that did not arrive is in the composer again.
        let hasArrived = run?.unsent == nil
        settle(last)
        switch (failure, last.outcome) {
        case (let failure?, _):
            problem = failure.localizedDescription
            // Sending again would fail the same way in a thread that is gone.
            if (failure as? APIError)?.status == 404 { isGone = true }
        case (nil, .failed(let message)): problem = message
        default: hasNoReply = TrainerMessage(last) == nil
        }
        canAskAgain = hasArrived && (problem != nil || hasNoReply)
        // A run stopped from elsewhere may take a moment to be stored.
        guard last.outcome != .stopped || !hasReadHistory, !isGone else { return }
        let isCurrent = await readHistory()
        guard isCurrent, run == nil, let failure = failure as? CoachRunError else { return }
        // The run was lost from sight, but the thread tells what became of it.
        let isAnswered = transcript.messages.last?.role == .assistant
        switch failure {
        case .connectionLost,
            .interrupted where isAnswered:
            problem = nil
            hasNoReply = !isAnswered
            canAskAgain = !isAnswered
        default: break
        }
    }

    /// Ends watching: what the coach said becomes a message, and a message that
    /// never arrived goes back to the composer.
    private func settle(_ last: CoachReply) {
        revision += 1
        if let message = TrainerMessage(last) { transcript.put(message) }
        if let id = last.messageId, !last.reasoning.isEmpty { reasoning[id] = last.reasoning }
        if let unsent = run?.unsent {
            transcript.remove(unsent.id)
            composer.giveBack(unsent)
        }
        run = nil
        reply = nil
        liveMessageId = nil
        activity = .idle
    }
}
