import FitCore
import Foundation

@testable import FitHealth

/// Apple Health with samples a test can change. An anchor is the number of
/// changes seen.
actor FakeHealth: HealthSource {
    private enum Change { case added(DateInterval), deleted(UUID) }

    private var log: [HealthKind: [Change]] = [:]
    private var sleepSamples: [SleepSample] = []
    private var quantities: [HealthKind: [(id: UUID, date: Date, value: Double)]] = [:]
    private var workoutSamples: [WorkoutSample] = []
    private var wrist: [NightlyValue] = []
    var problem: HealthSourceError?
    /// Kinds without permission.
    private var hidden: Set<HealthKind> = []
    private(set) var askedSleep: [DateInterval] = []

    func fail(_ problem: HealthSourceError?) { self.problem = problem }
    func forgetQuestions() { askedSleep = [] }

    func hide(_ kinds: HealthKind...) { hidden = Set(kinds) }

    func deleteSleep(endingAt end: Date) {
        let gone = sleepSamples.filter { $0.end == end }
        sleepSamples.removeAll { $0.end == end }
        log[.sleep, default: []] += gone.map { _ in .deleted(UUID()) }
    }

    func add(_ samples: SleepSample...) {
        sleepSamples += samples
        log[.sleep, default: []] += samples.map { .added(DateInterval(start: $0.start, end: $0.end)) }
    }

    @discardableResult func add(_ kind: HealthKind, _ value: Double, _ date: Date) -> UUID {
        let id = UUID()
        quantities[kind, default: []].append((id, date, value))
        log[kind, default: []].append(.added(DateInterval(start: date, duration: 0)))
        return id
    }

    func delete(_ kind: HealthKind, _ id: UUID) {
        quantities[kind]?.removeAll { $0.id == id }
        workoutSamples.removeAll { $0.id == id }
        log[kind, default: []].append(.deleted(id))
    }

    func add(_ workout: WorkoutSample) {
        workoutSamples.append(workout)
        log[.workouts, default: []].append(.added(DateInterval(start: workout.start, end: workout.end)))
    }

    func addWrist(_ value: NightlyValue) {
        wrist.append(value)
        log[.wristTemperature, default: []].append(.added(DateInterval(start: value.end - 8 * 3600, end: value.end)))
    }

    private func check() throws { if let problem { throw problem } }

    func changes(of kind: HealthKind, since anchor: Data?, from start: Date) async throws -> HealthChanges {
        try check()
        let all = log[kind] ?? []
        let seen = anchor.flatMap { Int(String(decoding: $0, as: UTF8.self)) } ?? 0
        if hidden.contains(kind) { return HealthChanges(anchor: anchor ?? Data("0".utf8)) }
        var changes = HealthChanges(anchor: Data("\(all.count)".utf8))
        for change in all[seen...] {
            switch change {
            case .added(let interval): if interval.end >= start { changes.added.append(interval) }
            case .deleted(let id): changes.deleted.append(id)
            }
        }
        return changes
    }

    func sleep(in interval: DateInterval) async throws -> [SleepSample] {
        try check()
        askedSleep.append(interval)
        if hidden.contains(.sleep) { return [] }
        return sleepSamples.filter { $0.start < interval.end && $0.end > interval.start }
    }

    func dailyValues(of kind: HealthKind, in interval: DateInterval, zone: TimeZone) async throws -> [String: Double] {
        try check()
        if hidden.contains(kind) { return [:] }
        let own = (quantities[kind] ?? []).filter { interval.contains($0.date) }
        return Dictionary(grouping: own) { CalendarDay.string($0.date, in: zone) }.mapValues { values in
            kind == .weight
                ? values.max { $0.date < $1.date }!.value : values.map(\.value).reduce(0, +) / Double(values.count)
        }
    }

    func wristTemperatures(in interval: DateInterval) async throws -> [NightlyValue] {
        try check()
        if hidden.contains(.wristTemperature) { return [] }
        return wrist.filter { interval.contains($0.end) }
    }

    private func heartRates(_ interval: DateInterval) -> [Double] {
        (quantities[.heartRate] ?? []).filter { interval.contains($0.date) }.map(\.value)
    }

    func averageHeartRate(during intervals: [DateInterval]) async throws -> Double? {
        try check()
        let values = intervals.flatMap(heartRates)
        return values.isEmpty ? nil : values.reduce(0, +) / Double(values.count)
    }

    func lowestHeartRate(in interval: DateInterval) async throws -> Double? {
        try check()
        return heartRates(interval).min()
    }

    func workouts(in interval: DateInterval) async throws -> [WorkoutSample] {
        try check()
        return workoutSamples.filter { $0.start >= interval.start && $0.start < interval.end }
    }
}
