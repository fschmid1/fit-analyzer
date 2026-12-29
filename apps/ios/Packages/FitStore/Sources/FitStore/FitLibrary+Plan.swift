import FitAPI
import Foundation

extension FitLibrary {
    /// The coming plan.
    public func refreshPlan() async throws -> Cached<TrainingPlanResponse> {
        try await refresh(.plan, API.Plan.get()) { $0 }
    }

    /// The plan around one day, which may be in the past. Not cached.
    public func plan(around date: String) async throws -> Cached<TrainingPlanResponse> {
        Cached(value: try await client.send(API.Plan.getAround(date)), updatedAt: .now)
    }
}
