import FitAPI
import FitCore
import Foundation

/// Sends what is new in Apple Health to the server, one sync at a time.
///
/// Each sync first writes down which days it has to send and then works them
/// off in batches. One that is interrupted goes on there. The place it read
/// Apple Health up to is only kept once the server has everything before it.
public actor HealthSyncEngine {
    public enum Outcome: Equatable, Sendable {
        case done
        /// Apple Health gave nothing at all: no data, or no permission.
        case nothingFound
        case locked
        case notAsked
        /// Cancelled, or signed out. It goes on next time.
        case interrupted
        case failed(String)
    }

    public struct Progress: Equatable, Sendable {
        public var sentDays: Int
        public var totalDays: Int
    }

    public typealias Upload = @Sendable (HealthSyncBody) async throws -> HealthSyncStatus
    public typealias Report = @Sendable (Progress) async -> Void

    static let historyDays = 365
    /// Small enough to finish one while iOS lets the app run in the background.
    static let batchDays = 30
    /// The heart rate of a night can reach the phone after the night did, and
    /// its samples are not followed.
    private static let recentDays = 3

    private let source: any HealthSource
    private let store: HealthSyncStore
    private let zone: @Sendable () -> TimeZone
    private let now: @Sendable () -> Date

    private var running: Task<Void, Never>?
    private var waiting: [UUID: CheckedContinuation<Outcome, Never>] = [:]
    /// Something may have changed after the running sync looked.
    private var again: (upload: Upload, report: Report)?
    private var stops = 0

    public init(
        source: any HealthSource, store: HealthSyncStore, zone: @escaping @Sendable () -> TimeZone = { .current },
        now: @escaping @Sendable () -> Date = { .now }
    ) {
        self.source = source
        self.store = store
        self.zone = zone
        self.now = now
    }

    /// While a sync runs, any number of calls lead to one more after it.
    /// Cancelling the last caller that waits stops the sync.
    public func sync(report: @escaping Report = { _ in }, upload: @escaping Upload) async -> Outcome {
        guard stops == 0, !Task.isCancelled else { return .interrupted }
        let id = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                waiting[id] = continuation
                if running == nil {
                    running = Task { await self.run(upload, report) }
                } else {
                    again = (upload, report)
                }
            }
        } onCancel: {
            Task { await self.leave(id) }
        }
    }

    /// Stops the sync. The next one goes on with it.
    public func stop() async { await end() }

    /// Stops the sync and forgets everything, so that the next one sends it all.
    public func reset() async { await end { try? store.clear() } }

    private func end(_ afterwards: () -> Void = {}) async {
        // Nothing may start before this is through.
        stops += 1
        defer { stops -= 1 }
        again = nil
        running?.cancel()
        await running?.value
        afterwards()
    }

    private func leave(_ id: UUID) {
        guard let continuation = waiting.removeValue(forKey: id) else { return }
        continuation.resume(returning: .interrupted)
        if waiting.isEmpty {
            again = nil
            running?.cancel()
        }
    }

    private func run(_ upload: Upload, _ report: Report) async {
        var outcome = await attempt(upload, report)
        while let next = again, !Task.isCancelled {
            again = nil
            outcome = await attempt(next.upload, next.report)
        }
        running = nil
        // Somebody came after the last one that waited had left.
        if stops == 0, Task.isCancelled, let next = again {
            again = nil
            running = Task { await self.run(next.upload, next.report) }
            return
        }
        again = nil
        let waiting = waiting
        self.waiting = [:]
        for continuation in waiting.values { continuation.resume(returning: outcome) }
    }

    private func attempt(_ upload: Upload, _ report: Report) async -> Outcome {
        do {
            var state = try store.load()
            state.plan = try await makePlan(state)
            try await workOff(&state, upload, report)
            return state.isEmpty ? .nothingFound : .done
        } catch {
            if Task.isCancelled { return .interrupted }
            switch error {
            case HealthSourceError.locked: return .locked
            case HealthSourceError.notAsked: return .notAsked
            case is CancellationError, APIError.signedOut: return .interrupted
            default: return .failed(error.localizedDescription)
            }
        }
    }

    // MARK: - What to send

    /// Everything new, and what an interrupted sync left. Together, because the
    /// newest days have to go first: from an upload the server concludes that it
    /// has the workouts up to then.
    private func makePlan(_ state: HealthSyncState) async throws -> HealthSyncState.Plan {
        let left = state.plan
        let known = left?.anchors ?? state.anchors
        let zone = zone()
        let today = CalendarDay.calendar(in: zone).startOfDay(for: now())
        func day(_ offset: Int, from date: Date) -> String {
            CalendarDay.string(CalendarDay.adding(offset, to: date, in: zone), in: zone)
        }
        let history = (0...Self.historyDays).map { day(-$0, from: today) }
        let range = history.last!...history.first!
        let start = CalendarDay.date(range.lowerBound, in: zone) ?? today

        let whole = DateInterval(start: start, end: CalendarDay.adding(2, to: today, in: zone))

        let source = source
        let changes = try await withThrowingTaskGroup(of: (HealthKind, HealthChanges).self) { group in
            for kind in HealthKind.followed {
                let anchor = known?[kind]
                group.addTask { (kind, try await source.changes(of: kind, since: anchor, from: start)) }
            }
            return try await group.reduce(into: [:]) { $0[$1.0] = $1.1 }
        }

        var anchors = known ?? [:]
        for (kind, change) in changes where anchors[kind] != nil || !change.added.isEmpty { anchors[kind] = change.anchor }
        let gone = changes[.workouts]?.deleted.map(\.uuidString) ?? []
        let deletedWorkouts = (left?.deletedWorkouts ?? []) + gone
        guard known != nil else {
            return HealthSyncState.Plan(
                days: history.reversed(), workoutDays: Set(history), deletedWorkouts: deletedWorkouts, anchors: anchors,
                total: history.count)
        }

        var days = Set(history.prefix(Self.recentDays))
        var workoutDays = Set(gone.compactMap { state.preferredWorkouts[$0] }.filter(range.contains))
        days.formUnion(workoutDays)
        for (kind, change) in changes {
            // A changed piece of sleep can decide where the nights around it end.
            let around = kind == .sleep || kind == .wristTemperature ? 1 : 0
            for sample in Set(change.added.compactMap { $0.intersection(with: whole) }) {
                let last = day(around, from: sample.end)
                var offset = -around
                while case let date = day(offset, from: sample.start), date <= last {
                    if range.contains(date) {
                        if kind == .workouts { workoutDays.insert(date) }
                        days.insert(date)
                    }
                    offset += 1
                }
            }
            if !change.deleted.isEmpty, known?[kind] != nil {
                days.formUnion(try await HealthDays(source: source, zone: zone).changed(kind, in: range, sent: state.sent))
            }
        }
        if let left {
            days.formUnion(left.days.filter(range.contains))
            workoutDays.formUnion(left.workoutDays)
        }
        return HealthSyncState.Plan(
            days: days.sorted(), workoutDays: workoutDays, deletedWorkouts: deletedWorkouts, anchors: anchors,
            total: max(days.count, left?.total ?? 0))
    }

    // MARK: - Sending

    private func workOff(_ state: inout HealthSyncState, _ upload: Upload, _ report: Report) async throws {
        guard var plan = state.plan else { return }
        if plan.total > Self.batchDays || !plan.deletedWorkouts.isEmpty { try save(state) }
        while !plan.days.isEmpty || !plan.deletedWorkouts.isEmpty {
            try Task.checkCancellation()
            await report(Progress(sentDays: plan.total - plan.days.count, totalDays: plan.total))
            let batch = Set(plan.days.suffix(Self.batchDays))
            let samples = HealthDays(source: source, zone: zone())
            let days = try await samples.days(batch)
            let changed = days.filter { state.sent[$0.date] != $0 }
            let workouts = try await samples.workouts(batch.intersection(plan.workoutDays))
            // Reading can end early without an error when it is cancelled.
            try Task.checkCancellation()

            // A twin may have been sent before the better one was there.
            var deleted = (plan.deletedWorkouts + workouts.twins.keys.sorted())[...]
            var rest = workouts.found[...]
            // The days last, so that the workouts are there when they count.
            var isSent = changed.isEmpty
            while !isSent || !rest.isEmpty || !deleted.isEmpty {
                let isLast = rest.count <= HealthSyncBody.maxWorkouts
                try await send(
                    HealthSyncBody(
                        days: isLast && !isSent ? changed : [], workouts: Array(rest.prefix(HealthSyncBody.maxWorkouts)),
                        deletedWorkoutIds: Array(deleted.prefix(HealthSyncBody.maxWorkouts))), &state, upload)
                if isLast { isSent = true }
                rest = rest.dropFirst(HealthSyncBody.maxWorkouts)
                deleted = deleted.dropFirst(HealthSyncBody.maxWorkouts)
            }

            // The server keeps what it has of a day that became empty.
            for day in batch { state.sent[day] = nil }
            for day in days { state.sent[day.date] = day }
            if !workouts.found.isEmpty { state.hasSentWorkouts = true }
            state.preferredWorkouts.merge(workouts.preferred) { $1 }
            for id in plan.deletedWorkouts { state.preferredWorkouts[id] = nil }
            plan.days.removeLast(min(plan.days.count, Self.batchDays))
            plan.workoutDays.subtract(batch)
            plan.deletedWorkouts = []
            state.plan = plan
            if !plan.days.isEmpty { try save(state) }
        }
        await report(Progress(sentDays: plan.total, totalDays: plan.total))
        // Tells the server once a day that there was nothing: only then a
        // planned workout that is not there counts as missed.
        if !state.isEmpty, state.lastUpload != today() { try await send(HealthSyncBody(), &state, upload) }
        state.anchors = plan.anchors
        state.plan = nil
        let oldest = CalendarDay.string(CalendarDay.adding(-Self.historyDays, to: now(), in: zone()), in: zone())
        state.sent = state.sent.filter { $0.key >= oldest }
        state.preferredWorkouts = state.preferredWorkouts.filter { $0.value >= oldest }
        try save(state)
    }

    private func send(_ body: HealthSyncBody, _ state: inout HealthSyncState, _ upload: Upload) async throws {
        _ = try await upload(body)
        state.lastUpload = today()
    }

    private func today() -> String { CalendarDay.string(now(), in: zone()) }

    private func save(_ state: HealthSyncState) throws {
        // After a reset, nothing of the last account may come back.
        try Task.checkCancellation()
        try store.save(state)
    }
}
