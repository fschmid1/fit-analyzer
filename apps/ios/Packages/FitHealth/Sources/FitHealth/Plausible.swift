import FitAPI
import Foundation

/// The server turns a whole upload away for one value outside its limits
/// (`apps/server/src/lib/healthSync.ts`). A broken sample must not stop the
/// sync, so what it would refuse is left out here.
enum Plausible {
    static let heartRate = 20.0...300
    static let hrv = 1.0...1000
    static let respiratoryRate = 1.0...100
    static let spo2 = 30.0...100
    static let temperature = 20.0...45
    static let weight = 20.0...500
    static let sleepMinutes = 0.0...1440
    static let inBedMinutes = 0.0...2880
    static let workoutSeconds = 0.0...604_800
    static let distanceKm = 0.0...2000
}

extension Double {
    func ifIn(_ range: ClosedRange<Double>) -> Double? { range.contains(self) ? self : nil }
}

extension HealthSyncSleep {
    /// Nil when it cannot have been a night.
    var plausible: Self? {
        guard durationMinutes > 0, durationMinutes.ifIn(Plausible.sleepMinutes) != nil else { return nil }
        var result = self
        result.inBedMinutes = inBedMinutes?.ifIn(Plausible.inBedMinutes)
        if let stages, stages.awakeMinutes.ifIn(Plausible.sleepMinutes) == nil { result.stages = nil }
        return result
    }
}
