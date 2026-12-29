import Foundation
import HealthKit

/// HealthKit read and background delivery.
enum HealthProbe {
    private static let store = HKHealthStore()
    private static let sleep = HKCategoryType(.sleepAnalysis)
    private static let hrv = HKQuantityType(.heartRateVariabilitySDNN)

    static func read() async throws -> String {
        try await authorize()
        let week = HKQuery.predicateForSamples(withStart: .now - 7 * 86_400, end: nil)

        let sleepSamples = try await HKSampleQueryDescriptor(
            predicates: [.categorySample(type: sleep, predicate: week)],
            sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)]
        ).result(for: store)
        let hrvSamples = try await HKSampleQueryDescriptor(
            predicates: [.quantitySample(type: hrv, predicate: week)],
            sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)]
        ).result(for: store)

        // iOS does not say whether reading was denied; it just returns nothing.
        guard !sleepSamples.isEmpty || !hrvSamples.isEmpty else {
            throw ProbeError(
                "HealthKit answered without an error but returned no samples from the last 7 days. "
                    + "Either there is no data or read access is off (Settings > Health > Data Access).")
        }

        var lines: [String] = []
        if let last = sleepSamples.first {
            lines.append("Sleep: \(sleepSamples.count) samples, latest ends \(stamp(last.endDate))")
        } else {
            lines.append("Sleep: no samples")
        }
        if let last = hrvSamples.first {
            let ms = last.quantity.doubleValue(for: .secondUnit(with: .milli))
            lines.append("HRV: \(hrvSamples.count) samples, latest \(Int(ms.rounded())) ms at \(stamp(last.endDate))")
        } else {
            lines.append("HRV: no samples")
        }
        return lines.joined(separator: "\n")
    }

    static func enableBackgroundDelivery() async throws -> String {
        try await authorize()
        for type in [sleep, hrv] as [HKSampleType] {
            try await store.enableBackgroundDelivery(for: type, frequency: .immediate)
        }
        if !UserDefaults.standard.bool(forKey: LogKey.healthDeliveryEnabled) {
            UserDefaults.standard.set(true, forKey: LogKey.healthDeliveryEnabled)
            startObservers()
        }
        return "Registered for sleep and HRV. Now wait for a wake-up in the log below."
    }

    /// iOS relaunches the app for a delivery and expects the observers to be
    /// set up again during launch.
    static func resumeObservers() {
        if UserDefaults.standard.bool(forKey: LogKey.healthDeliveryEnabled) { startObservers() }
    }

    private static func startObservers() {
        for type in [sleep, hrv] as [HKSampleType] {
            let name = type == sleep ? "sleep" : "HRV"
            store.execute(
                HKObserverQuery(sampleType: type, predicate: nil) { _, completion, error in
                    if let error {
                        EventLog.record("\(name) error: \(describe(error))", key: LogKey.healthLastError)
                    } else if !UserDefaults.standard.bool(forKey: LogKey.isForeground) {
                        // An observer also fires when it starts, so only
                        // background calls say anything about delivery.
                        EventLog.record("\(name) update in background", key: LogKey.healthLastWake)
                    }
                    completion()
                })
        }
    }

    private static func authorize() async throws {
        guard HKHealthStore.isHealthDataAvailable() else { throw ProbeError("HealthKit is not available") }
        try await store.requestAuthorization(toShare: [], read: [sleep, hrv])
    }

    private static func stamp(_ date: Date) -> String {
        date.formatted(date: .abbreviated, time: .shortened)
    }
}
