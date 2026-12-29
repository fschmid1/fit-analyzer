import FitAPI
import Foundation

/// What the coach carries between conversations, and its past Plan refreshes.
public struct TrainingState: Codable, Hashable, Sendable {
    public var notes: [TrainingNote]
    /// Newest Plan week first.
    public var refreshes: [PlanRefreshLogEntry]
    public var weeklyRefresh: PlanRefreshSettings
}

extension CacheKey where Value == TrainingState {
    public static var trainingState: Self { Self(name: "training-state", isDetail: false) }
}

extension CacheKey where Value == ZonesResponse {
    /// Only for the FTP behind a workout's targets.
    static var planZones: Self { Self(name: "plan/zones", isDetail: false) }
}

extension FitLibrary {
    /// The coming plan.
    public func refreshPlan() async throws -> Cached<TrainingPlanResponse> {
        try await refresh(.plan, API.Plan.get()) { $0 }
    }

    /// The plan around one day, which may be in the past. Not cached.
    public func plan(around date: String) async throws -> Cached<TrainingPlanResponse> {
        Cached(value: try await client.send(API.Plan.getAround(date)), updatedAt: .now)
    }

    /// Lets the coach plan anew, which can take minutes, and caches the result.
    /// Never repeated by itself: the coach may be done although no answer came.
    /// - Returns: The Plan week it was for, "2026-W40".
    public func replan() async throws -> String {
        let epoch = await store.epoch
        let answer = try await client.send(API.Plan.refresh())
        await store.save(answer.plan, for: .plan, epoch: epoch)
        return answer.weekKey
    }

    public func cachedFtp() async -> Double? { await store.value(for: .planZones)?.value.ftp }

    public func refreshFtp() async throws -> Double? {
        try await refresh(.planZones, API.Me.zones()) { $0 }.value.ftp
    }

    // MARK: Training state

    public func refreshTrainingState() async throws -> Cached<TrainingState> {
        let epoch = await store.epoch
        async let notes = client.send(API.TrainingState.notes()).notes
        async let refreshes = client.send(API.TrainingState.refreshLog()).entries
        async let settings = client.send(API.Me.settings()).planRefresh
        let state = try await TrainingState(notes: notes, refreshes: refreshes, weeklyRefresh: settings)
        await store.save(state, for: .trainingState, epoch: epoch)
        return Cached(value: state, updatedAt: .now)
    }

    public func createNote(_ body: CreateTrainingNoteBody) async throws {
        let epoch = await store.epoch
        let note = try await client.send(API.TrainingState.createNote(body)).note
        await store.update(.trainingState, epoch: epoch) { $0.notes.insert(note, at: 0) }
    }

    public func updateNote(_ id: String, _ body: UpdateTrainingNoteBody) async throws {
        try await changeNote(id) { epoch in
            let note = try await client.send(API.TrainingState.updateNote(id, body)).note
            await store.update(.trainingState, epoch: epoch) { state in
                guard let index = state.notes.firstIndex(where: { $0.id == id }) else { return }
                state.notes[index] = note
            }
        }
    }

    public func deleteNote(_ id: String) async throws {
        try await changeNote(id) { epoch in
            _ = try await client.send(API.TrainingState.deleteNote(id))
            await store.update(.trainingState, epoch: epoch) { $0.notes.removeAll { $0.id == id } }
        }
    }

    public func setWeeklyRefresh(_ isEnabled: Bool) async throws {
        let epoch = await store.epoch
        let settings = try await client.send(
            API.Me.updateSettings(UserSettingsPatch(planRefreshEnabled: isEnabled))
        ).planRefresh
        await store.update(.trainingState, epoch: epoch) { $0.weeklyRefresh = settings }
    }

    /// A note the server no longer has leaves the cache, too.
    private func changeNote(_ id: String, _ request: (_ epoch: Int) async throws -> Void) async throws {
        let epoch = await store.epoch
        do {
            try await request(epoch)
        } catch let error as APIError where error.status == 404 {
            await store.update(.trainingState, epoch: epoch) { $0.notes.removeAll { $0.id == id } }
            throw error
        }
    }
}
