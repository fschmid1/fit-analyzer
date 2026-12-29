import FitAPI
import Foundation
import SwiftData
import Testing

@testable import FitStore

private func activity(_ id: String) -> ActivityListItem {
    ActivityListItem(
        id: id, date: "2026-12-29", summary: ActivitySummary(date: "2026-12-29", totalTimerTime: 3600),
        createdAt: Timestamp("2026-12-29 10:00:00"))
}

private func history(_ id: String) -> TrainerChatHistory {
    let now = Timestamp("2026-12-29T10:00:00.000Z")
    let thread = TrainerThread(
        id: id, name: id, activityId: TrainerThread.generalActivityId, createdAt: now, updatedAt: now,
        messageCount: 0, contextTokens: 0)
    return TrainerChatHistory(threadId: id, thread: thread, messages: [], updatedAt: now, hasMore: false, total: 0)
}

private func temporaryURL() throws -> URL {
    let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder.appending(path: "cache.store")
}

struct FitStoreTests {
    @Test func keepsValuesAcrossLaunches() async throws {
        let url = try temporaryURL()
        let first = try await FitStore.open(at: url)
        #expect(await first.value(for: .activities) == nil)
        await first.save([activity("a"), activity("b")], for: .activities, epoch: 0)

        let second = try await FitStore.open(at: url)
        let cached = try #require(await second.value(for: .activities))
        #expect(cached.value.map(\.id) == ["a", "b"])
        #expect(abs(cached.updatedAt.timeIntervalSinceNow) < 60)
    }

    @Test func replacesAnUnreadableStore() async throws {
        let url = try temporaryURL()
        try Data("this is not a database, whatever its name says".utf8).write(to: url)
        let store = try await FitStore.open(at: url)
        await store.save([activity("a")], for: .activities, epoch: 0)
        let reopened = try await FitStore.open(at: url)
        #expect(await reopened.value(for: .activities)?.value.count == 1)
    }

    @Test func dropsAPayloadItCannotDecode() async throws {
        let store = try await FitStore.inMemory()
        let old = CacheKey<[String]>(name: CacheKey.activities.name, isDetail: false)
        await store.save(["from another version"], for: old, epoch: 0)
        #expect(await store.value(for: .activities) == nil)
        #expect(await store.value(for: old) == nil)
    }

    @Test func aWipeAlsoStopsWritesThatStartedBeforeIt() async throws {
        let store = try await FitStore.inMemory()
        await store.save([activity("a")], for: .activities, epoch: 0)
        let epoch = await store.epoch
        await store.wipe()
        #expect(await store.value(for: .activities) == nil)
        await store.save([activity("late")], for: .activities, epoch: epoch)
        #expect(await store.value(for: .activities) == nil)
        await store.save([activity("new")], for: .activities, epoch: await store.epoch)
        #expect(await store.value(for: .activities)?.value.map(\.id) == ["new"])
    }

    @Test func aWipeLeavesNoBytesOnDisk() async throws {
        let url = try temporaryURL()
        func filesWithSecret() throws -> [String] {
            let folder = url.deletingLastPathComponent().path
            return try FileManager.default.subpathsOfDirectory(atPath: folder).filter {
                FileManager.default.contents(atPath: "\(folder)/\($0)")?.range(of: Data("secret".utf8)) != nil
            }
        }
        let store = try await FitStore.open(at: url)
        // One payload in the row, and one large enough for a file of its own.
        await store.save([activity("secret")], for: .activities, epoch: 0)
        await store.save(history(String(repeating: "secret", count: 100_000)), for: .history("t"), epoch: 0)
        #expect(try filesWithSecret().count > 1)

        await store.wipe()
        #expect(try filesWithSecret() == [])
        await store.save([activity("new")], for: .activities, epoch: await store.epoch)
        let reopened = try await FitStore.open(at: url)
        #expect(await reopened.value(for: .activities)?.value.map(\.id) == ["new"])
    }

    @Test func keepsOnlyRecentlyUsedDetails() async throws {
        let store = try await FitStore.inMemory()
        await store.save([activity("a")], for: .activities, epoch: 0)
        for index in 0..<FitStore.detailLimit {
            await store.save(history("\(index)"), for: .history("\(index)"), epoch: 0)
        }
        // Read again, so the next oldest has to go.
        #expect(await store.value(for: .history("0")) != nil)
        await store.save(history("new"), for: .history("new"), epoch: 0)
        #expect(await store.value(for: .history("0")) != nil)
        #expect(await store.value(for: .history("1")) == nil)
        #expect(await store.value(for: .history("new")) != nil)
        #expect(await store.value(for: .activities) != nil)
    }

    @Test func updatesInPlaceAndKeepsTheAge() async throws {
        let store = try await FitStore.inMemory()
        await store.save([activity("a"), activity("b")], for: .activities, epoch: 0)
        let before = try #require(await store.value(for: .activities))
        await store.update(.activities, epoch: 0) { $0.removeAll { $0.id == "a" } }
        let after = try #require(await store.value(for: .activities))
        #expect(after.value.map(\.id) == ["b"])
        #expect(after.updatedAt == before.updatedAt)
    }
}
