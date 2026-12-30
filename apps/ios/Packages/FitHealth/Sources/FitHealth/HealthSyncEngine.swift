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
    /// How long a sync may stand still, more than an upload may take.
    private let patience: Duration
    private var lastStep = ContinuousClock.now

    private var running: (id: UUID, task: Task<Void, Never>)?
    private var waiting: [UUID: CheckedContinuation<Outcome, Never>] = [:]
    /// Something may have changed after the running sync looked.
    private var again: (upload: Upload, report: Report)?

    public init(
        source: any HealthSource, store: HealthSyncStore, zone: @escaping @Sendable () -> TimeZone = { .current },
        now: @escaping @Sendable () -> Date = { .now }, patience: Duration = .seconds(120)
    ) {
        self.source = source
        self.store = store
        self.zone = zone
        self.now = now
        self.patience = patience
    }

    /// While a sync runs, any number of calls lead to one more after it.
    /// Cancelling the last caller that waits stops the sync.
    public func sync(report: @escaping Report = { _ in }, upload: @escaping Upload) async -> Outcome {
        guard !Task.isCancelled else { return .interrupted }
        // HealthKit can leave a question unanswered, and all later syncs would
        // wait for it.
        if running != nil, lastStep.duration(to: .now) > patience { stop() }
        let id = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                waiting[id] = continuation
                if running == nil {
                    let run = UUID()
                    running = (run, Task { await self.run(run, upload, report) })
                } else {
                    again = (upload, report)
                }
            }
        } onCancel: {
            Task { await self.leave(id) }
        }
    }

    /// Stops the sync. The next one goes on with it.
    ///
    /// Does not wait for it to end: HealthKit can leave a question unanswered,
    /// and a sign-out must not hang on that. A sync that was given up can no
    /// longer write anything.
    public func stop() {
        again = nil
        running?.task.cancel()
        running = nil
        answer(.interrupted)
    }

    /// Stops the sync and forgets everything, so that the next one sends it all.
    public func reset() {
        stop()
        try? store.clear()
    }

    /// Lets the next sync send the whole history again. Keeps the place in Apple
    /// Health, or deletions that were not sent yet would be forgotten.
    public func startOver() {
        stop()
        // Without a place everything is sent anyway.
        guard var state = try? store.load(), var anchors = state.plan?.anchors ?? state.anchors else { return }
        // Deleted workouts say which they are, so all of them can be repeated.
        anchors[.workouts] = nil
        let history = history(zone())
        state.plan = HealthSyncState.Plan(
            days: history.reversed(), workoutDays: Set(history), deletedWorkouts: state.plan?.deletedWorkouts ?? [],
            anchors: anchors, total: history.count, cleared: state.plan?.cleared, isRepeat: true)
        try? store.save(state)
    }

    private func leave(_ id: UUID) {
        waiting.removeValue(forKey: id)?.resume(returning: .interrupted)
        if waiting.isEmpty { stop() }
    }

    private func answer(_ outcome: Outcome) {
        let all = waiting.values
        waiting = [:]
        for continuation in all { continuation.resume(returning: outcome) }
    }

    private func run(_ id: UUID, _ upload: Upload, _ report: Report) async {
        var outcome = await attempt(id, upload, report)
        while running?.id == id, let next = again {
            again = nil
            outcome = await attempt(id, next.upload, next.report)
        }
        guard running?.id == id else { return }
        running = nil
        answer(outcome)
    }

    private func attempt(_ id: UUID, _ upload: Upload, _ report: Report) async -> Outcome {
        do {
            step(id)
            var state = try store.load()
            state.plan = try await makePlan(state)
            let hasFound = try await workOff(id, &state, upload, report)
            return state.isEmpty || !hasFound ? .nothingFound : .done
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

    /// Today and the days before, the newest first.
    private func history(_ zone: TimeZone) -> [String] {
        let today = now()
        return (0...Self.historyDays).map { CalendarDay.string(CalendarDay.adding(-$0, to: today, in: zone), in: zone) }
    }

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
        let history = history(zone)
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
        var cleared = left?.cleared ?? [:]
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
                let samples = HealthDays(source: source, zone: zone)
                let changed = try await samples.changed(kind, in: range, sent: state.sent)
                days.formUnion(changed.days)
                let empty = changed.empty.filter { cleared[$0, default: []].isDisjoint(with: kind.values) }
                // More empty days than deleted samples: some are only hidden, as
                // without the permission for the other thermometer, and nothing
                // tells which.
                let deleted = changes.filter { $0.key.values == kind.values }.map(\.value.deleted.count).reduce(0, +)
                guard empty.count <= deleted else { continue }
                for day in empty {
                    cleared[day, default: []].formUnion(kind.values.filter { state.sent[day]?.has($0) == true })
                }
            }
        }
        days.formUnion(cleared.keys)
        if let left {
            days.formUnion(left.days.filter(range.contains))
            workoutDays.formUnion(left.workoutDays)
        }
        return HealthSyncState.Plan(
            days: days.sorted(), workoutDays: workoutDays, deletedWorkouts: deletedWorkouts, anchors: anchors,
            total: max(days.count, left?.total ?? 0), cleared: cleared.isEmpty ? nil : cleared,
            isRepeat: left?.isRepeat)
    }

    // MARK: - Sending

    /// False when the whole history was looked through again and is empty.
    private func workOff(
        _ id: UUID, _ state: inout HealthSyncState, _ upload: Upload, _ report: Report
    ) async throws -> Bool {
        guard var plan = state.plan else { return true }
        var hasFound = plan.isRepeat != true
        if plan.total > Self.batchDays || !plan.deletedWorkouts.isEmpty || plan.cleared != nil { try save(state, id) }
        while !plan.days.isEmpty || !plan.deletedWorkouts.isEmpty {
            try Task.checkCancellation()
            step(id)
            await report(Progress(sentDays: plan.total - plan.days.count, totalDays: plan.total))
            let batch = Set(plan.days.suffix(Self.batchDays))
            let samples = HealthDays(source: source, zone: zone())
            let found = Dictionary(uniqueKeysWithValues: try await samples.days(batch).map { ($0.date, $0) })
            var changed: [HealthSyncDay] = []
            for date in batch.sorted() {
                var day = found[date] ?? HealthSyncDay(date: date)
                // Values that came back since are not among them.
                day.clear((plan.cleared?[date] ?? []).filter { !day.has($0) })
                let isNew = state.sent[date] != (state.sent[date] ?? HealthSyncDay(date: date)).updated(with: day)
                if day.cleared != nil || !day.isEmpty && (isNew || plan.isRepeat == true) { changed.append(day) }
            }
            let workouts = try await samples.workouts(batch.intersection(plan.workoutDays))
            // Reading can end early without an error when it is cancelled.
            try Task.checkCancellation()

            if !found.isEmpty || !workouts.found.isEmpty { hasFound = true }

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
                        deletedWorkoutIds: Array(deleted.prefix(HealthSyncBody.maxWorkouts))), &state, upload, id)
                if isLast { isSent = true }
                rest = rest.dropFirst(HealthSyncBody.maxWorkouts)
                deleted = deleted.dropFirst(HealthSyncBody.maxWorkouts)
            }

            for day in changed {
                let known = (state.sent[day.date] ?? HealthSyncDay(date: day.date)).updated(with: day)
                state.sent[day.date] = known.isEmpty ? nil : known
            }
            for day in batch { plan.cleared?[day] = nil }
            if !workouts.found.isEmpty { state.hasSentWorkouts = true }
            state.preferredWorkouts.merge(workouts.preferred) { $1 }
            for id in plan.deletedWorkouts { state.preferredWorkouts[id] = nil }
            plan.days.removeLast(min(plan.days.count, Self.batchDays))
            plan.workoutDays.subtract(batch)
            plan.deletedWorkouts = []
            state.plan = plan
            if !plan.days.isEmpty { try save(state, id) }
        }
        await report(Progress(sentDays: plan.total, totalDays: plan.total))
        // Tells the server once a day that there was nothing: only then a
        // planned workout that is not there counts as missed.
        if !state.isEmpty, state.lastUpload != today() { try await send(HealthSyncBody(), &state, upload, id) }
        state.anchors = plan.anchors
        state.plan = nil
        let oldest = CalendarDay.string(CalendarDay.adding(-Self.historyDays, to: now(), in: zone()), in: zone())
        state.sent = state.sent.filter { $0.key >= oldest }
        state.preferredWorkouts = state.preferredWorkouts.filter { $0.value >= oldest }
        try save(state, id)
        return hasFound
    }

    private func send(_ body: HealthSyncBody, _ state: inout HealthSyncState, _ upload: Upload, _ id: UUID) async throws {
        step(id)
        _ = try await upload(body)
        state.lastUpload = today()
    }

    private func step(_ id: UUID) {
        if running?.id == id { lastStep = .now }
    }

    private func today() -> String { CalendarDay.string(now(), in: zone()) }

    private func save(_ state: HealthSyncState, _ id: UUID) throws {
        // After a reset, nothing of the last account may come back.
        guard running?.id == id else { throw CancellationError() }
        try store.save(state)
    }
}
