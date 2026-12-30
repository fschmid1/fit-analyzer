import FitAPI
import Foundation

extension CacheKey where Value == [CrossTrainingSession] {
    public static var sessions: Self { Self(name: "sessions", isDetail: false) }
}

/// Everything the history is made of.
public struct TrainingLog: Sendable, Equatable {
    public var activities: [ActivityListItem]
    public var sessions: [CrossTrainingSession]

    public init(activities: [ActivityListItem], sessions: [CrossTrainingSession]) {
        self.activities = activities
        self.sessions = sessions
    }
}

extension FitLibrary {
    public func cachedLog() async -> Cached<TrainingLog>? {
        guard let activities = await cached(.activities) else { return nil }
        let sessions = await cached(.sessions)?.value ?? []
        return Cached(value: TrainingLog(activities: activities.value, sessions: sessions), updatedAt: activities.updatedAt)
    }

    /// The sessions come from another provider and only add to the rides, so
    /// the last known ones do when they cannot be refreshed.
    public func refreshLog() async throws -> Cached<TrainingLog> {
        async let sessions = try? refresh(.sessions, API.Sessions.list()) { $0.sessions }
        let activities = try await refreshActivities()
        var known = await sessions?.value
        if known == nil { known = await cached(.sessions)?.value }
        return Cached(
            value: TrainingLog(activities: activities.value, sessions: known ?? []), updatedAt: activities.updatedAt)
    }

    public func refreshActivities() async throws -> Cached<[ActivityListItem]> {
        try await refresh(.activities, API.Activities.list()) { $0.activities }
    }

    public func refreshActivity(_ id: String) async throws -> Cached<StoredActivity> {
        let epoch = await store.epoch
        do {
            return try await refresh(.activity(id), API.Activities.get(id)) { $0 }
        } catch let error as APIError where error.status == 404 {
            await forgetActivity(id, epoch: epoch)
            throw error
        }
    }

    /// Uploads a .fit file and answers with the id of its ride. Never repeat it
    /// when the answer got lost: every upload becomes a ride of its own.
    /// - Parameter onUpload: How much has been sent, from 0 to 1.
    public func uploadFit(
        _ data: Data, onUpload: @escaping @Sendable (Double) -> Void = { _ in }
    ) async throws(SendOnceError) -> String {
        do {
            // Asked for alone, so that failing here is known to be harmless.
            _ = try await client.session.accessToken()
        } catch {
            throw .notSent(error.localizedDescription)
        }
        let sent = SentData()
        do {
            return try await client.send(API.Activities.uploadFit(data)) { progress in
                sent.note()
                onUpload(progress)
            }.id
        } catch {
            throw SendOnceError(error, hasSentData: sent.value)
        }
    }

    /// Deletes a ride. One that is already gone is fine.
    public func deleteActivity(_ id: String) async throws {
        let epoch = await store.epoch
        do {
            _ = try await client.send(API.Activities.delete(id))
        } catch let error as APIError where error.status == 404 {}
        await forgetActivity(id, epoch: epoch)
    }

    /// Saves the intervals of a ride, which replace the stored ones.
    public func saveIntervals(_ id: String, _ body: UpdateIntervalsBody) async throws {
        let epoch = await store.epoch
        _ = try await client.send(API.Activities.updateIntervals(id, body))
        await store.update(.activity(id), epoch: epoch) {
            $0.intervals = body.intervals
            $0.intervalMinutes = body.intervalMinutes
            $0.customRanges = body.customRanges
        }
    }

    /// Takes over a report that was watched until its end. The server stored
    /// the same one.
    public func keepReport(_ id: String, _ report: String, toolCalls: [UIToolCall]) async {
        await store.update(.activity(id), epoch: await store.epoch) {
            $0.analysis = report
            $0.analysisToolCalls = toolCalls
            $0.analysisStatus = .done
            $0.analysisError = nil
        }
    }

    /// Puts the report into the ride's most recent chat, or a new one, and
    /// answers with the id of that chat.
    public func sendReportToCoach(_ id: String, _ report: String, toolCalls: [UIToolCall]) async throws -> String {
        let threads = try await client.send(API.Trainer.threads(id)).threads
        // Both are written by the server in one format, so the texts compare.
        let latest = threads.max { $0.updatedAt.rawValue < $1.updatedAt.rawValue }
        let thread =
            if let latest { latest } else {
                try await client.send(API.Trainer.createThread(id, name: "Analysis follow-up")).thread
            }
        let messages = [
            AppendedMessage(
                id: UUID().uuidString.lowercased(), role: .user,
                content: "Here is the generated analysis for this ride. Let's discuss it and dig deeper where useful."),
            AppendedMessage(
                id: UUID().uuidString.lowercased(), role: .assistant, content: report,
                toolCalls: toolCalls.isEmpty ? nil : toolCalls),
        ]
        _ = try await client.send(API.Trainer.appendMessages(thread.id, AppendTrainerMessagesBody(messages: messages)))
        return thread.id
    }

    public func stravaDescription(_ id: String) async throws -> StravaDescriptionPreview {
        try await client.send(API.Activities.stravaDescription(id))
    }

    public func publishStravaDescription(
        _ id: String, text: String?, force: Bool
    ) async throws -> StravaDescriptionPublishResponse {
        try await client.send(API.Activities.publishStravaDescription(id, text: text, force: force))
    }

    public func removeStravaDescription(_ id: String) async throws -> StravaDescriptionPublishResponse {
        try await client.send(API.Activities.removeStravaDescription(id))
    }

    private func forgetActivity(_ id: String, epoch: Int) async {
        await store.remove(.activity(id))
        await store.update(.activities, epoch: epoch) { $0.removeAll { $0.id == id } }
    }
}
