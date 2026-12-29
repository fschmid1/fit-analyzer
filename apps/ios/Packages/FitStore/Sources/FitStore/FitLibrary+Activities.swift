import FitAPI
import Foundation

extension FitLibrary {
    public func refreshActivities() async throws -> Cached<[ActivityListItem]> {
        try await refresh(.activities, API.Activities.list()) { $0.activities }
    }

    public func refreshActivity(_ id: String) async throws -> Cached<StoredActivity> {
        let epoch = await store.epoch
        do {
            return try await refresh(.activity(id), API.Activities.get(id)) { $0 }
        } catch let error as APIError where error.status == 404 {
            await store.remove(.activity(id))
            await store.update(.activities, epoch: epoch) { $0.removeAll { $0.id == id } }
            throw error
        }
    }
}
