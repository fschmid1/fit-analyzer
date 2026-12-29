import FitAPI
import HealthKit
import Testing

@testable import FitHealth

struct WorkoutSportTests {
    @Test func ridesAreLeftOut() {
        #expect(HKWorkoutActivityType.cycling.sport == nil)
        #expect(HKWorkoutActivityType.running.sport == .run)
        #expect(HKWorkoutActivityType.pilates.sport == .workout)
    }
}
