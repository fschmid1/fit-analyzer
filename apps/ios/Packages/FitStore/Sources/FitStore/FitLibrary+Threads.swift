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
        do {
            return try await refresh(.history(threadId), API.Trainer.history(threadId)) { $0 }
        } catch let error as APIError where error.status == 404 {
            // Coach threads expire on the server after a day.
            await forgetThread(threadId)
            throw error
        }
    }

    /// The page of messages before `cursor`. It is not cached: offline, the
    /// newest messages are what matters.
    public func olderHistory(_ threadId: String, before cursor: String, limit: Int) async throws -> TrainerChatHistory {
        try await client.send(API.Trainer.history(threadId, cursor: cursor, limit: limit))
    }

    public func deleteThread(_ threadId: String) async throws {
        _ = try await client.send(API.Trainer.deleteThread(threadId))
        await forgetThread(threadId)
    }

    private func forgetThread(_ threadId: String) async {
        let epoch = await store.epoch
        await store.remove(.history(threadId))
        await store.update(.threads(TrainerThread.generalActivityId), epoch: epoch) {
            $0.removeAll { $0.id == threadId }
        }
    }
}
