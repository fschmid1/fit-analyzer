import FitAPI
import Foundation

/// What the screens read: each document comes from the cache at once and from
/// the server when it is refreshed. A failed refresh leaves the cache as it is,
/// so everything seen before stays readable offline.
public struct FitLibrary: Sendable {
    private let client: APIClient
    private let store: FitStore

    public init(client: APIClient, store: FitStore) {
        self.client = client
        self.store = store
    }

    public func cached<Value>(_ key: CacheKey<Value>) async -> Cached<Value>? {
        await store.value(for: key)
    }

    // MARK: - Activities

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

    // MARK: - Plan

    /// The coming plan.
    public func refreshPlan() async throws -> Cached<TrainingPlanResponse> {
        try await refresh(.plan, API.Plan.get()) { $0 }
    }

    /// The plan around one day, which may be in the past. Not cached.
    public func plan(around date: String) async throws -> Cached<TrainingPlanResponse> {
        Cached(value: try await client.send(API.Plan.getAround(date)), updatedAt: .now)
    }

    // MARK: - Check-ins

    /// Loads the newest page, which replaces every page loaded before.
    public func refreshCheckins() async throws -> Cached<CoachCheckinsResponse> {
        try await refresh(.checkins, API.Coach.checkins(CheckinQuery())) { $0 }
    }

    /// Adds the next older page to the cached ones, if there is one.
    public func loadOlderCheckins() async throws {
        let epoch = await store.epoch
        guard let cursor = await store.value(for: .checkins)?.value.nextCursor else { return }
        let page = try await client.send(API.Coach.checkins(CheckinQuery(before: cursor)))
        await store.update(.checkins, epoch: epoch) { list in
            // A refresh in the meantime started the list over.
            guard list.nextCursor == cursor else { return }
            let known = Set(list.checkins.map(\.id))
            list.checkins += page.checkins.filter { !known.contains($0.id) }
            list.nextCursor = page.nextCursor
            list.unreadCount = page.unreadCount
        }
    }

    public func cachedCheckin(_ id: String) async -> Cached<CoachCheckin>? {
        guard let list = await store.value(for: .checkins) else { return nil }
        return list.value.checkins.first { $0.id == id }.map { Cached(value: $0, updatedAt: list.updatedAt) }
    }

    /// Loads one check-in and marks it read, because it is about to be shown.
    public func openCheckin(_ id: String) async throws -> Cached<CoachCheckin> {
        try await changeCheckin(id) {
            let checkin = try await client.send(API.Coach.checkin(id))
            guard checkin.status == .unread else { return checkin }
            // Reading it matters more than the server knowing that it was read.
            return (try? await client.send(API.Coach.markRead(id)))?.checkin ?? checkin
        }
    }

    public func dismissCheckin(_ id: String) async throws {
        _ = try await changeCheckin(id) { try await client.send(API.Coach.dismiss(id)).checkin }
    }

    /// Counts on the server, because the cache may hold only the newest page.
    public func unreadCheckinCount() async throws -> Int {
        try await client.send(API.Coach.unreadCount()).unreadCount
    }

    private func changeCheckin(
        _ id: String, _ request: () async throws -> CoachCheckin
    ) async throws -> Cached<CoachCheckin> {
        let epoch = await store.epoch
        do {
            let checkin = try await request()
            await store.update(.checkins, epoch: epoch) { $0.apply(checkin) }
            return Cached(value: checkin, updatedAt: .now)
        } catch let error as APIError where error.status == 404 {
            await store.update(.checkins, epoch: epoch) { $0.remove(id) }
            throw error
        }
    }

    // MARK: - Threads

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

    // MARK: -

    private func refresh<Response, Value>(
        _ key: CacheKey<Value>, _ endpoint: Endpoint<Response>, _ value: (Response) -> Value
    ) async throws -> Cached<Value> {
        let epoch = await store.epoch
        let fresh = value(try await client.send(endpoint))
        await store.save(fresh, for: key, epoch: epoch)
        return Cached(value: fresh, updatedAt: .now)
    }
}

extension CoachCheckinsResponse {
    /// Takes over a check-in as the server now has it.
    mutating func apply(_ checkin: CoachCheckin) {
        guard let index = checkins.firstIndex(where: { $0.id == checkin.id }) else { return }
        // The count also covers check-ins that are not loaded, so it is
        // adjusted rather than counted again.
        if checkins[index].status == .unread, checkin.status != .unread { unreadCount = max(0, unreadCount - 1) }
        if checkin.status == .dismissed {
            checkins.remove(at: index)
        } else {
            checkins[index] = checkin
        }
    }

    mutating func remove(_ id: String) {
        guard let index = checkins.firstIndex(where: { $0.id == id }) else { return }
        if checkins[index].status == .unread { unreadCount = max(0, unreadCount - 1) }
        checkins.remove(at: index)
    }
}
