import FitHealth
import HealthKit

/// The parts of HealthKit that need the running app: the permission, and being
/// woken for new data.
@MainActor
protocol HealthAccess: AnyObject {
    var isAvailable: Bool { get }
    /// Shows the permission sheet, once. iOS does not tell what was allowed.
    func request() async throws
    /// `onChange` has to call its last argument, or iOS stops waking the app.
    func startObserving(_ onChange: @escaping @MainActor (HealthKind, (any Error)?, HealthDelivery) -> Void)
    func stopObserving()
}

/// Tells HealthKit that a change was dealt with, at most once.
@MainActor
final class HealthDelivery {
    private var completion: (() -> Void)?

    init(_ completion: @escaping () -> Void) { self.completion = completion }

    func finish() {
        completion?()
        completion = nil
    }
}

@MainActor
final class PhoneHealthAccess: HealthAccess {
    private let store: HKHealthStore
    private var queries: [HKObserverQuery] = []
    /// Switching background delivery on and off must not overtake each other.
    private var delivery: Task<Void, Never>?

    /// What is worth waking the app for. The rest arrives with the night.
    private static let observed: [HealthKind] = [.sleep, .workouts, .hrv, .restingHeartRate, .wristTemperature, .weight]

    init(store: HKHealthStore) { self.store = store }

    var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    func request() async throws {
        try await store.requestAuthorization(toShare: [], read: Set(HealthKind.allCases.map(\.sampleType)))
    }

    func startObserving(_ onChange: @escaping @MainActor (HealthKind, (any Error)?, HealthDelivery) -> Void) {
        guard isAvailable, queries.isEmpty else { return }
        queries = Self.observed.map { kind in
            HKObserverQuery(sampleType: kind.sampleType, predicate: nil) { _, completion, error in
                // HealthKit takes the call on any thread.
                nonisolated(unsafe) let completion = completion
                Task { @MainActor in onChange(kind, error, HealthDelivery { completion() }) }
            }
        }
        queries.forEach(store.execute)
        let before = delivery
        delivery = Task { [store] in
            await before?.value
            for kind in Self.observed {
                do {
                    try await store.enableBackgroundDelivery(
                        for: kind.sampleType, frequency: kind == .sleep || kind == .workouts ? .immediate : .hourly)
                } catch {
                    EventLog.record("background delivery of \(kind.rawValue): \(describe(error))", key: LogKey.healthLastError)
                }
            }
        }
    }

    /// Does not wait for HealthKit, which may still be showing its sheet.
    func stopObserving() {
        queries.forEach(store.stop)
        queries = []
        let before = delivery
        delivery = Task { [store] in
            await before?.value
            try? await store.disableAllBackgroundDelivery()
        }
    }
}
