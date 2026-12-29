import FitCore
import Foundation
import HealthKit

extension HealthKind {
    public var sampleType: HKSampleType {
        switch self {
        case .sleep: HKCategoryType(.sleepAnalysis)
        case .workouts: .workoutType()
        default: quantityType!
        }
    }

    fileprivate var quantityType: HKQuantityType? {
        switch self {
        case .restingHeartRate: HKQuantityType(.restingHeartRate)
        case .hrv: HKQuantityType(.heartRateVariabilitySDNN)
        case .respiratoryRate: HKQuantityType(.respiratoryRate)
        case .spo2: HKQuantityType(.oxygenSaturation)
        case .wristTemperature: HKQuantityType(.appleSleepingWristTemperature)
        case .bodyTemperature: HKQuantityType(.bodyTemperature)
        case .weight: HKQuantityType(.bodyMass)
        case .heartRate: HKQuantityType(.heartRate)
        case .sleep, .workouts: nil
        }
    }

    fileprivate var unit: HKUnit {
        switch self {
        case .hrv: .secondUnit(with: .milli)
        case .spo2: .percent()
        case .wristTemperature, .bodyTemperature: .degreeCelsius()
        case .weight: .gramUnit(with: .kilo)
        default: .count().unitDivided(by: .minute())
        }
    }
}

/// Reads the phone's Apple Health.
///
/// Nothing is asked for in an order: a `SortDescriptor` for workouts makes
/// HealthKit crash, and the maths sorts what it needs.
public struct HealthKitSource: HealthSource {
    private let store: HKHealthStore
    /// How many changes come at once. Sleep and workouts of years are thousands.
    private static let page = 5000

    public init(store: HKHealthStore) { self.store = store }

    public func changes(of kind: HealthKind, since anchor: Data?, from start: Date) async throws -> HealthChanges {
        try await query {
            var position = try anchor.flatMap { try NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: $0) }
            var added: [DateInterval] = []
            var deleted: [UUID] = []
            while true {
                let result = try await HKAnchoredObjectQueryDescriptor(
                    predicates: [.sample(type: kind.sampleType, predicate: HKQuery.predicateForSamples(withStart: start, end: nil))],
                    anchor: position, limit: Self.page
                ).result(for: store)
                position = result.newAnchor
                added += result.addedSamples.map { DateInterval(start: $0.startDate, end: max($0.startDate, $0.endDate)) }
                deleted += result.deletedObjects.map(\.uuid)
                if result.addedSamples.isEmpty && result.deletedObjects.isEmpty {
                    let data = try NSKeyedArchiver.archivedData(withRootObject: result.newAnchor, requiringSecureCoding: true)
                    return HealthChanges(added: added, deleted: deleted, anchor: data)
                }
            }
        }
    }

    public func sleep(in interval: DateInterval) async throws -> [SleepSample] {
        try await query {
            try await HKSampleQueryDescriptor(
                predicates: [.categorySample(type: HKCategoryType(.sleepAnalysis), predicate: during(interval))],
                sortDescriptors: []
            ).result(for: store).compactMap { sample in
                let stage: SleepSample.Stage
                switch HKCategoryValueSleepAnalysis(rawValue: sample.value) {
                case .inBed: stage = .inBed
                case .awake: stage = .awake
                case .asleepCore: stage = .core
                case .asleepDeep: stage = .deep
                case .asleepREM: stage = .rem
                case .asleepUnspecified: stage = .asleep
                default: return nil
                }
                return SleepSample(
                    start: sample.startDate, end: sample.endDate, stage: stage,
                    source: sample.sourceRevision.source.bundleIdentifier, zone: sample.zone)
            }
        }
    }

    public func dailyValues(
        of kind: HealthKind, in interval: DateInterval, zone: TimeZone
    ) async throws -> [String: Double] {
        guard let type = kind.quantityType else { return [:] }
        let isWeight = kind == .weight
        var day = DateComponents()
        day.day = 1
        return try await query {
            let days = try await HKStatisticsCollectionQueryDescriptor(
                predicate: .quantitySample(type: type, predicate: startedIn(interval)),
                options: isWeight ? .mostRecent : .discreteAverage, anchorDate: interval.start, intervalComponents: day
            ).result(for: store).statistics()
            var values: [String: Double] = [:]
            for statistics in days {
                let quantity = isWeight ? statistics.mostRecentQuantity() : statistics.averageQuantity()
                guard let quantity else { continue }
                // The middle is on the right day even when the clock changed.
                let middle = statistics.startDate + statistics.endDate.timeIntervalSince(statistics.startDate) / 2
                values[CalendarDay.string(middle, in: zone)] = quantity.doubleValue(for: kind.unit)
            }
            return values
        } ?? [:]
    }

    public func wristTemperatures(in interval: DateInterval) async throws -> [NightlyValue] {
        try await query {
            try await HKSampleQueryDescriptor(
                predicates: [
                    .quantitySample(type: HKQuantityType(.appleSleepingWristTemperature), predicate: during(interval))
                ],
                sortDescriptors: []
            ).result(for: store).map {
                NightlyValue(end: $0.endDate, value: $0.quantity.doubleValue(for: .degreeCelsius()), zone: $0.zone)
            }
        }
    }

    public func averageHeartRate(during intervals: [DateInterval]) async throws -> Double? {
        guard !intervals.isEmpty else { return nil }
        return try await heartRate(
            NSCompoundPredicate(orPredicateWithSubpredicates: intervals.map(startedIn)), .discreteAverage
        )?.averageQuantity()?.doubleValue(for: HealthKind.heartRate.unit)
    }

    public func lowestHeartRate(in interval: DateInterval) async throws -> Double? {
        try await heartRate(startedIn(interval), .discreteMin)?.minimumQuantity()?
            .doubleValue(for: HealthKind.heartRate.unit)
    }

    public func workouts(in interval: DateInterval) async throws -> [WorkoutSample] {
        let workouts: [HKWorkout] = try await query {
            try await HKSampleQueryDescriptor(
                predicates: [.workout(startedIn(interval))], sortDescriptors: []
            ).result(for: store)
        }
        var result: [WorkoutSample] = []
        for workout in workouts {
            let sport = workout.workoutActivityType.sport
            var heart = workout.statistics(for: HKQuantityType(.heartRate))
            if heart?.averageQuantity() == nil, sport != nil {
                // Not every app attaches the heart rate to its workout.
                heart = try await heartRate(
                    startedIn(DateInterval(start: workout.startDate, end: workout.endDate)),
                    [.discreteAverage, .discreteMax])
            }
            let unit = HealthKind.heartRate.unit
            result.append(
                WorkoutSample(
                    id: workout.uuid, sport: sport, start: workout.startDate, end: workout.endDate,
                    // HealthKit has taken the pauses out.
                    activeSeconds: workout.duration, distanceMeters: distance(workout),
                    avgHeartRate: heart?.averageQuantity()?.doubleValue(for: unit),
                    maxHeartRate: heart?.maximumQuantity()?.doubleValue(for: unit),
                    source: workout.sourceRevision.source.bundleIdentifier, zone: workout.zone))
        }
        return result
    }

    // MARK: - Queries

    /// Every sport has a distance type of its own.
    private func distance(_ workout: HKWorkout) -> Double? {
        workout.allStatistics.compactMap { type, statistics in
            guard type.identifier.contains("Distance"), let sum = statistics.sumQuantity(), sum.is(compatibleWith: .meter())
            else { return nil }
            return sum.doubleValue(for: .meter())
        }.max()
    }

    private func heartRate(_ predicate: NSPredicate, _ options: HKStatisticsOptions) async throws -> HKStatistics? {
        try await query {
            try await HKStatisticsQueryDescriptor(
                predicate: .quantitySample(type: HKQuantityType(.heartRate), predicate: predicate), options: options
            ).result(for: store)
        } ?? nil
    }

    private func during(_ interval: DateInterval) -> NSPredicate {
        HKQuery.predicateForSamples(withStart: interval.start, end: interval.end)
    }

    private func startedIn(_ interval: DateInterval) -> NSPredicate {
        HKQuery.predicateForSamples(withStart: interval.start, end: interval.end, options: .strictStartDate)
    }

    /// Nil when there is no data, which statistics report as an error.
    private func query<Value>(_ run: () async throws -> Value?) async throws -> Value? {
        do {
            return try await translate(run)
        } catch let error as HKError where error.code == .errorNoData {
            return nil
        }
    }

    private func query<Value>(_ run: () async throws -> [Value]) async throws -> [Value] {
        try await translate(run)
    }

    private func query(_ run: () async throws -> HealthChanges) async throws -> HealthChanges {
        try await translate(run)
    }

    private func translate<Value>(_ run: () async throws -> Value) async throws -> Value {
        do {
            return try await run()
        } catch let error as HKError {
            switch error.code {
            case .errorDatabaseInaccessible: throw HealthSourceError.locked
            case .errorAuthorizationNotDetermined: throw HealthSourceError.notAsked
            default: throw error
            }
        }
    }
}

extension HKSample {
    /// The Watch notes it with nights and workouts.
    fileprivate var zone: TimeZone? {
        (metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:))
    }
}
