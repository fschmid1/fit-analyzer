import FitAPI
import Foundation

extension CacheKey where Value == CoachCheckinsResponse {
    /// The check-ins of one kind, or all of them. Each list has its own pages.
    public static func checkins(of kind: CheckinKind?) -> Self {
        guard let kind else { return .checkins }
        return Self(name: "checkins/\(kind.rawValue)", isDetail: false)
    }

    fileprivate static var everyList: [Self] { [.checkins] + CheckinKind.known.map { .checkins(of: $0) } }
}

extension FitLibrary {
    private static let pageSize = 50
    /// The most the server sends at once.
    private static let pageLimit = 200

    /// The loaded check-ins of a kind. Before its own list was loaded, those of
    /// that kind among all check-ins.
    public func cachedCheckins(of kind: CheckinKind? = nil) async -> Cached<CoachCheckinsResponse>? {
        if let list = await store.value(for: .checkins(of: kind)) { return list }
        guard let kind, var all = await store.value(for: .checkins) else { return nil }
        all.value.checkins.removeAll { $0.kind != kind }
        all.value.nextCursor = nil
        return all.value.checkins.isEmpty ? nil : all
    }

    /// Loads the newest check-ins, as many as were loaded before, so that coming
    /// back to the list does not drop its older pages.
    public func refreshCheckins(of kind: CheckinKind? = nil) async throws -> Cached<CoachCheckinsResponse> {
        let loaded = await store.value(for: .checkins(of: kind))?.value.checkins.count ?? 0
        let limit = loaded > Self.pageSize ? min(loaded, Self.pageLimit) : nil
        let epoch = await store.epoch
        let list = try await refresh(
            .checkins(of: kind), API.Coach.checkins(CheckinQuery(limit: limit, kind: kind))
        ) { $0 }
        await keepUnreadCount(list.value.unreadCount, epoch: epoch)
        return list
    }

    /// Adds the next older page to the cached ones, if there is one.
    public func loadOlderCheckins(of kind: CheckinKind? = nil) async throws {
        let epoch = await store.epoch
        let key = CacheKey.checkins(of: kind)
        guard let cursor = await store.value(for: key)?.value.nextCursor else { return }
        let page = try await client.send(API.Coach.checkins(CheckinQuery(before: cursor, kind: kind)))
        await store.update(key, epoch: epoch) { list in
            // A refresh in the meantime started the list over.
            guard list.nextCursor == cursor else { return }
            let known = Set(list.checkins.map(\.id))
            list.checkins += page.checkins.filter { !known.contains($0.id) }
            list.nextCursor = page.nextCursor
            list.unreadCount = page.unreadCount
        }
    }

    public func cachedCheckin(_ id: String) async -> Cached<CoachCheckin>? {
        for key in CacheKey.everyList {
            guard let list = await store.value(for: key) else { continue }
            if let checkin = list.value.checkins.first(where: { $0.id == id }) {
                return Cached(value: checkin, updatedAt: list.updatedAt)
            }
        }
        return nil
    }

    /// The newest check-in that matches, for a place that shows only one.
    public func newestCheckin(_ query: CheckinQuery) async throws -> CoachCheckin? {
        var query = query
        query.limit = 1
        return try await client.send(API.Coach.checkins(query)).checkins.first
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

    public func markCheckinRead(_ id: String) async throws {
        _ = try await changeCheckin(id) { try await client.send(API.Coach.markRead(id)).checkin }
    }

    public func markAllCheckinsRead() async throws {
        let epoch = await store.epoch
        _ = try await client.send(API.Coach.markAllRead())
        await updateLists(epoch) { $0.markAllRead() }
    }

    public func dismissCheckin(_ id: String) async throws {
        _ = try await changeCheckin(id) { try await client.send(API.Coach.dismiss(id)).checkin }
    }

    /// Counts on the server, because the cache may hold only the newest page.
    public func unreadCheckinCount() async throws -> Int {
        let epoch = await store.epoch
        let count = try await client.send(API.Coach.unreadCount()).unreadCount
        await keepUnreadCount(count, epoch: epoch)
        return count
    }

    private func changeCheckin(
        _ id: String, _ request: () async throws -> CoachCheckin
    ) async throws -> Cached<CoachCheckin> {
        let epoch = await store.epoch
        do {
            let checkin = try await request()
            await updateLists(epoch) { $0.apply(checkin) }
            return Cached(value: checkin, updatedAt: .now)
        } catch let error as APIError where error.status == 404 {
            await updateLists(epoch) { $0.remove(id) }
            throw error
        }
    }

    private func updateLists(
        _ epoch: Int, _ change: @Sendable (inout CoachCheckinsResponse) -> Void
    ) async {
        for key in CacheKey.everyList { await store.update(key, epoch: epoch, change) }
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

    mutating func markAllRead() {
        for index in checkins.indices where checkins[index].status == .unread { checkins[index].status = .read }
        unreadCount = 0
    }
}
