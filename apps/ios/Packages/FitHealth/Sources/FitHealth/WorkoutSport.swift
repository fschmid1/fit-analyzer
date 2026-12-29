import FitAPI
import HealthKit

extension HKWorkoutActivityType {
    /// The sport the server knows it as. Nil for rides, which arrive as
    /// recordings and would otherwise be stored twice.
    public var sport: PlannedSport? {
        switch self {
        case .cycling, .handCycling: nil
        case .traditionalStrengthTraining, .functionalStrengthTraining, .coreTraining: .weightTraining
        case .running: .run
        case .swimming: .swim
        case .rowing: .rowing
        case .yoga: .yoga
        case .walking: .walk
        case .hiking: .hike
        case .highIntensityIntervalTraining, .crossTraining: .crossfit
        default: .workout
        }
    }
}
