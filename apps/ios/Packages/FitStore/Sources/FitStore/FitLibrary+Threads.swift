import FitAPI
import Foundation

extension FitLibrary {
    public func refreshThreads(
        _ activityId: String = TrainerThread.generalActivityId
    ) async throws -> Cached<[TrainerThread]> {
        try await refresh(.threads(activityId), API.Trainer.threads(activityId)) { $0.threads }
    }

    /// The newest messages of a thread.
    public func refreshHistory(_ threadId: String) async throws -> Cached<TrainerChatHistory> {
        let epoch = await store.epoch
        do {
            return try await refresh(.history(threadId), API.Trainer.history(threadId)) { $0 }
        } catch let error as APIError where error.status == 404 {
            // Coach threads expire on the server after a day.
            await store.remove(.history(threadId))
            await store.update(.threads(TrainerThread.generalActivityId), epoch: epoch) {
                $0.removeAll { $0.id == threadId }
            }
            throw error
        }
    }
}
