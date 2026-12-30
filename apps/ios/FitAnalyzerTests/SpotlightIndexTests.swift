import FitAPI
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

private actor FakeIndex: SearchIndex {
    private(set) var entries: [String: String] = [:]
    private(set) var log: [String] = []
    private var isSlow = false
    private var isSilent = false

    func slowDown() { isSlow = true }
    func silence(_ isSilent: Bool) { self.isSilent = isSilent }
    func lose() { entries = [:] }
    func clearLog() { log = [] }

    func add(_ new: [SearchEntry]) async throws {
        log.append("add \(new.map(\.id).sorted().joined(separator: ","))")
        // Like the real one, it does not care about a cancelled caller.
        if isSlow { await Task { try? await Task.sleep(for: .milliseconds(100)) }.value }
        for entry in new { entries[entry.id] = "\(entry.title) \(entry.detail)" }
    }
    func delete(_ ids: [String]) async throws {
        log.append("delete \(ids.joined(separator: ","))")
        if isSilent { await withUnsafeContinuation { (_: UnsafeContinuation<Void, Never>) in } }
        for id in ids { entries[id] = nil }
    }
}

@MainActor
struct SpotlightIndexTests {
    private let test: TestApp
    private let index = FakeIndex()
    private let file = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
    private let spotlight: SpotlightIndex

    init() async throws {
        test = try TestApp()
        spotlight = SpotlightIndex(index: index, file: file, limit: .milliseconds(300))
        test.server["GET sessions"] = .json(200, #"{"sessions":[]}"#)
        await test.app.start()
        try await test.signIn("alex")
    }

    private func setRides(_ rides: [String: Int]) async throws {
        let items = rides.map { id, km in
            """
            {"id":"\(id)","date":"2026-12-28","createdAt":"2026-12-28T12:00:00.000Z",
             "summary":{"date":"2026-12-28","totalTimerTime":3600,"totalDistanceKm":\(km),"locationCity":"Berlin"}}
            """
        }
        test.server["GET activities"] = .json(200, #"{"activities":[\#(items.joined(separator: ","))]}"#)
        _ = try await test.connection().library.refreshLog()
    }

    @Test func onlyTheDifferenceIsIndexed() async throws {
        try await setRides(["a": 10, "b": 20])
        await spotlight.update(try test.connection(), .active)
        #expect(await index.log == ["add a,b"])
        #expect(await index.entries["a"]?.contains("Berlin") == false)
        await index.clearLog()
        await spotlight.update(try test.connection(), .leaving)
        #expect(await index.log.isEmpty)

        try await setRides(["b": 25, "c": 30])
        // Another launch knows what is in the index.
        await SpotlightIndex(index: index, file: file, limit: .milliseconds(300)).update(try test.connection(), .active)
        #expect(await index.log == ["delete a", "add b,c"])
    }

    @Test func anIndexThatIOSLostIsBuiltAnewAfterAWeek() async throws {
        try await setRides(["a": 10])
        await spotlight.update(try test.connection(), .active)
        await index.lose()
        await spotlight.update(try test.connection(), .active)
        #expect(await index.entries.isEmpty)
        await spotlight.update(try test.connection(), now: .now + 8 * 86_400)
        #expect(await index.entries.keys.sorted() == ["a"])
    }

    @Test func aRunningJobBringsNothingBack() async throws {
        try await setRides(["a": 10])
        await index.slowDown()
        let connection = try test.connection()
        let update = Task { await spotlight.update(connection, .active) }
        while await index.log.last != "add a" { try await Task.sleep(for: .milliseconds(2)) }
        await spotlight.forgetAccount()
        await update.value
        #expect(await index.entries.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: file.path()))
    }

    @Test func aSilentIndexDoesNotHoldUpTheSignOut() async throws {
        try await setRides(["a": 10])
        await spotlight.update(try test.connection(), .active)
        await index.silence(true)
        await spotlight.forgetAccount()
        #expect(await !index.entries.isEmpty)
        // The next launch makes up for it, signed in or not.
        await index.silence(false)
        let next = SpotlightIndex(index: index, file: file)
        await next.finishClearing()
        #expect(await index.entries.isEmpty)
    }

    @Test func theSystemIndexTakesAndForgets() async throws {
        // The one part a fake cannot stand in for. It fails instead of hanging.
        try await answering(within: .seconds(30)) {
            let system = SystemSearchIndex()
            try await system.add([SearchEntry(id: "test", title: "Ride", detail: "1 km", day: "2026-12-28")])
            try await system.delete(["test"])
        }
    }
}
