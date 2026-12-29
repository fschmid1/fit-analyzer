import FitAPI
import FitCore
import Foundation
import Observation
import UIKit

/// Shows a coach run as a Live Activity once the athlete leaves the app while
/// it is going.
///
/// Nothing can update the activity while the app is suspended. So it goes stale
/// soon after the last update and then only asks to open the app, and what
/// became of the run is found out the next time the app runs. That only ever
/// reads: asking for an analysis with a POST could start a paid run.
@MainActor
final class RunActivities: AccountFeature {
    private typealias Phase = CoachRunAttributes.ContentState.Phase

    private enum Outcome: Equatable {
        case ended(Phase)
        /// There is nothing to show any more, such as after a stop.
        case gone
        /// The server cannot be asked. The next activation tries again.
        case unknown
    }

    private weak var app: AppModel?
    private let center: any RunActivityCenter
    private let isActive: @MainActor () -> Bool
    /// By the id of the activity.
    private var following: [String: Task<Void, Never>] = [:]
    private var assertion: BackgroundAssertion?
    private var isWatchingPlace = false

    /// iOS suspends an app about 30 seconds after it was left, and marks nothing
    /// as stale before two minutes are over.
    private static let staleAfter: TimeInterval = 120
    private static let refreshAfter: TimeInterval = 20

    init(
        _ app: AppModel, center: any RunActivityCenter = SystemRunActivities(),
        notifications: NotificationCenter = .default,
        isActive: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .active }
    ) {
        self.app = app
        self.center = center
        self.isActive = isActive
        // In the background it is too late: iOS starts activities only for the
        // app in front.
        notifications.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) {
            [weak self] _ in
            MainActor.assumeIsolated { self?.leave() }
        }
    }

    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
        switch moment {
        case .active:
            assertion?.end()
            assertion = nil
            catchUp(connection)
            await endSeen()
            await endLeftOver()
            watchPlace()
        case .leaving:
            // A short run may well end in the time this gives.
            if !following.isEmpty, !isActive() { assertion = assertion ?? BackgroundAssertion(name: "Coach run") }
        case .background:
            catchUp(connection)
            let deadline = ContinuousClock.now + .seconds(15)
            while !following.isEmpty, !Task.isCancelled, ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
    }

    func forgetAccount() async {
        for task in following.values { task.cancel() }
        following = [:]
        assertion?.end()
        assertion = nil
        for run in center.shown { await center.end(run.id, nil) }
    }

    // MARK: - Starting

    private func leave() {
        guard center.isEnabled, let app, app.state == .signedIn, let connection = app.connection,
            app.isCurrent(connection)
        else { return }
        let shown = center.shown
        for run in connection.coach.runsGoing {
            let known = shown.filter { $0.attributes.url == run.url }
            if known.contains(where: { $0.attributes.subject == run.subject && $0.state.phase == .running }) { continue }
            for old in known { Task { await center.end(old.id, nil) } }
            let state = CoachRunAttributes.ContentState(step: "Thinking")
            guard let id = center.start(run, state, staleAt: .now + Self.staleAfter) else { continue }
            follow(ShownRun(id: id, attributes: run, state: state), connection, isNew: true)
        }
        watchPlace()
    }

    /// Goes on with activities nobody follows, such as those of an earlier launch.
    private func catchUp(_ connection: AppModel.Connection) {
        for run in center.shown where run.state.phase == .running && following[run.id] == nil {
            follow(run, connection, isNew: false)
        }
    }

    // MARK: - Following

    /// What a run is doing, from whoever watches it to the activity.
    private final class Progress {
        var step: String { didSet { if step != oldValue { nudge() } } }
        /// Ticks when there may be something to send.
        let ticks: AsyncStream<Void>
        private let ticker: AsyncStream<Void>.Continuation

        init(step: String) {
            self.step = step
            (ticks, ticker) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(1))
        }
        func nudge() { ticker.yield() }
    }

    private func follow(_ run: ShownRun, _ connection: AppModel.Connection, isNew: Bool) {
        let progress = Progress(step: run.state.step)
        let updates = Task { await sendUpdates(of: progress, to: run.id) }
        following[run.id] = Task {
            let outcome =
                switch run.attributes.subject {
                case .reply(let thread, let question):
                    await watchReply(connection.coach.chat(thread), to: question, progress)
                case .analysis(let ride): await watchAnalysis(of: ride, connection, progress, isNew: isNew)
                }
            updates.cancel()
            await updates.value
            guard !Task.isCancelled, app?.isCurrent(connection) == true else { return }
            await show(outcome, of: run)
            guard !Task.isCancelled else { return }
            following[run.id] = nil
            if following.isEmpty {
                assertion?.end()
                assertion = nil
            }
        }
    }

    /// Repeats itself now and then, because an activity without news goes stale.
    private func sendUpdates(of progress: Progress, to id: String) async {
        let refresh = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(Self.refreshAfter))
                progress.nudge()
            }
        }
        defer { refresh.cancel() }
        var sent = progress.step
        var sentAt = Date.now
        // The step may have changed before this began to listen.
        progress.nudge()
        for await _ in progress.ticks where progress.step != sent || sentAt < .now - Self.refreshAfter / 2 {
            guard !Task.isCancelled else { return }
            sent = progress.step
            sentAt = .now
            await center.update(id, .init(step: sent), staleAt: .now + Self.staleAfter)
        }
    }

    /// Waits until the chat has news. Not by looking again and again: iOS
    /// stretches the timers of an app in the background, and there are only
    /// about 30 seconds.
    private func news(in chat: ChatModel) async {
        let (changes, change) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
        withObservationTracking {
            _ = (chat.activity, chat.reply, chat.isCheckingEnd)
        } onChange: {
            change.yield()
        }
        for await _ in changes { return }
    }

    private func watchReply(_ chat: ChatModel, to question: String, _ progress: Progress) async -> Outcome {
        // After a new launch the chat knows nothing yet; this joins its run.
        if !chat.isRunning { await chat.refresh() }
        while !Task.isCancelled {
            if let run = chat.going {
                // The athlete has moved on to another question.
                guard run.question == question else { return .gone }
                progress.step = chat.reply?.step ?? "Thinking"
            } else if !chat.isCheckingEnd {
                if chat.isGone { return .gone }
                // Lost from sight is not failed: the thread will tell.
                if chat.loadProblem != nil { return .unknown }
                return chat.problem == nil ? answer(to: question, in: chat) : .ended(.failed)
            }
            await news(in: chat)
        }
        return .unknown
    }

    private func answer(to question: String, in chat: ChatModel) -> Outcome {
        if chat.isGone { return .gone }
        let messages = chat.transcript.messages
        guard let index = messages.firstIndex(where: { $0.id == question }) else { return .ended(.failed) }
        return .ended(messages[index...].contains { $0.role == .assistant } ? .done : .failed)
    }

    /// The ride's screen stops watching when it goes away, so this watches the
    /// run itself.
    private func watchAnalysis(
        of ride: String, _ connection: AppModel.Connection, _ progress: Progress, isNew: Bool
    ) async -> Outcome {
        var reply = CoachReply()
        var hasSeenIt = !isNew
        // A lost connection shows in what the server has stored.
        do {
            for try await event in connection.coachRuns.joinAnalysis(activityId: ride) {
                if event != .stopped { hasSeenIt = true }
                reply.apply(event)
                progress.step = reply.step
            }
        } catch {}
        switch reply.outcome {
        case .finished: return .ended(reply.text.allSatisfy(\.isWhitespace) ? .failed : .done)
        case .failed: return .ended(.failed)
        case .stopped, nil: break
        }
        // The server notes the end a moment after the stream ends.
        for _ in 0..<3 where !Task.isCancelled {
            do {
                switch try await connection.library.refreshActivity(ride).value.analysisStatus {
                case .queued?, .running?: try await Task.sleep(for: .seconds(2))
                // It was over before the app was left.
                case .done?: return hasSeenIt ? .ended(.done) : .gone
                case .error?: return hasSeenIt ? .ended(.failed) : .gone
                default: return .gone
                }
            } catch {
                return (error as? APIError)?.status == 404 ? .gone : .unknown
            }
        }
        return .unknown
    }

    // MARK: - Ending

    private func show(_ outcome: Outcome, of run: ShownRun) async {
        switch outcome {
        case .unknown: break
        case .gone: await center.end(run.id, nil)
        case .ended where isSeen(run): await center.end(run.id, nil)
        case .ended(let phase):
            let state = CoachRunAttributes.ContentState(phase: phase)
            if !isActive() {
                let isDone = phase == .done
                await center.announce(
                    run.id, state, title: isDone ? "Your coach is done" : "Your coach could not finish",
                    text: "Open the app to see more.")
                // Ending takes it out of the Dynamic Island, so leave it a moment.
                try? await Task.sleep(for: .seconds(8))
                guard !Task.isCancelled else { return }
            }
            await center.end(run.id, isSeen(run) ? nil : state)
        }
    }

    /// Whether the athlete looks at the chat or the ride right now.
    private func isSeen(_ run: ShownRun) -> Bool {
        guard isActive(), let router = app?.router else { return false }
        return switch (run.attributes.subject, router[path: router.tab].last) {
        case (.reply(let thread, _), .thread(let id)?): thread == id
        case (.analysis(let ride), .activity(let id)?): ride == id
        default: false
        }
    }

    private func endSeen() async {
        for run in center.shown where run.state.phase != .running && isSeen(run) { await center.end(run.id, nil) }
    }

    /// iOS may have stopped the app between showing a result and ending it,
    /// which leaves it in the Dynamic Island.
    private func endLeftOver() async {
        for run in center.shown where run.state.phase != .running && !run.isOver && following[run.id] == nil {
            await center.end(run.id, run.state)
        }
    }

    /// Ends a result when the athlete gets to it, for as long as there is one.
    private func watchPlace() {
        guard !isWatchingPlace, !center.shown.isEmpty, let app else { return }
        isWatchingPlace = true
        withObservationTracking {
            _ = app.router[path: app.router.tab]
        } onChange: { [weak self] in
            // This comes before the change.
            Task { @MainActor in
                guard let self else { return }
                self.isWatchingPlace = false
                await self.endSeen()
                self.watchPlace()
            }
        }
    }
}
