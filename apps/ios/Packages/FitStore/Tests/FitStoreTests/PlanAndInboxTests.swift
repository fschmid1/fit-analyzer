import FitAPI
import Foundation
import Testing

@testable import FitStore

private func checkin(_ id: String, _ kind: String, _ status: String = "unread") -> String {
    """
    {"id":"\(id)","kind":"\(kind)","title":"T","body":"B","toolCalls":[],
     "subject":{"type":"date","date":"2026-12-29"},"status":"\(status)","pushStatus":"none","pushedAt":null,
     "pushError":null,"createdAt":"2026-12-29T07:00:00.000Z","localDate":"2026-12-29","activityId":null,"action":null}
    """
}

private func page(_ checkins: [String], unread: Int, next: String? = nil) -> String {
    let cursor = next.map { "\"\($0)\"" } ?? "null"
    return """
        {"checkins":[\(checkins.joined(separator: ","))],"unreadCount":\(unread),"timezone":"UTC","nextCursor":\(cursor)}
        """
}

private func note(_ id: String, _ text: String) -> String {
    """
    {"id":"\(id)","type":"constraint","text":"\(text)","untilDate":null,"writtenDate":"2026-12-29",
     "author":"athlete","weekKey":null,"createdAt":"2026-12-29 07:00:00","updatedAt":"2026-12-29 07:00:00"}
    """
}

struct InboxCacheTests {
    private let all = "GET /api/coach/checkins"
    private let readiness = "GET /api/coach/checkins?kind=readiness"

    @Test func aChangeReachesEveryList() async throws {
        let (client, set) = try StubServer.client([
            all: (200, page([checkin("a", "readiness"), checkin("b", "ride_debrief")], unread: 2)),
            readiness: (200, page([checkin("a", "readiness")], unread: 2)),
            "POST /api/coach/checkins/a/read": (200, #"{"checkin":\#(checkin("a", "readiness", "read"))}"#),
            "POST /api/coach/checkins/read-all": (200, #"{"ok":true,"updated":1}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshCheckins()
        _ = try await library.refreshCheckins(of: .readiness)

        try await library.markCheckinRead("a")
        for kind in [nil, CheckinKind.readiness] {
            let list = try #require(await library.cachedCheckins(of: kind)).value
            #expect(list.checkins.first?.status == .read)
            #expect(list.unreadCount == 1)
        }
        try await library.markAllCheckinsRead()
        #expect(await library.cachedCheckins()?.value.checkins.map(\.status) == [.read, .read])

        // Offline, a failed dismiss leaves the check-in in place.
        set([:])
        await #expect(throws: URLError.self) { try await library.dismissCheckin("a") }
        #expect(await library.cachedCheckins(of: .readiness)?.value.checkins.map(\.id) == ["a"])
    }

    @Test func everyCountReachesTheDaySummary() async throws {
        let today = #"{"date":"2026-12-29","plan":{"status":"ready","workouts":[],"tomorrow":[]},"unreadCheckins":2}"#
        let (client, _) = try StubServer.client([
            "GET /api/today": (200, today),
            "GET /api/coach/checkins/unread-count": (200, #"{"unreadCount":1}"#),
            all: (200, page([checkin("a", "readiness", "read")], unread: 0)),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.unreadCheckinCount()
        #expect(await library.cached(.today) == nil)

        #expect(try await library.refreshToday().value.unreadCheckins == 2)
        _ = try await library.unreadCheckinCount()
        #expect(await library.cached(.today)?.value.unreadCheckins == 1)
        _ = try await library.refreshCheckins()
        #expect(await library.cached(.today)?.value.unreadCheckins == 0)
    }

    @Test func aFilterStartsFromWhatIsLoaded() async throws {
        let (client, _) = try StubServer.client([
            all: (200, page([checkin("a", "readiness"), checkin("b", "ride_debrief")], unread: 2, next: "c1"))
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        #expect(await library.cachedCheckins(of: .readiness) == nil)
        _ = try await library.refreshCheckins()
        let list = try #require(await library.cachedCheckins(of: .readiness)).value
        #expect(list.checkins.map(\.id) == ["a"])
        #expect(list.nextCursor == nil)
        #expect(await library.cachedCheckins(of: .missedWorkout) == nil)
    }

    @Test func aRefreshKeepsTheOlderPages() async throws {
        let first = (0..<50).map { checkin("n\($0)", "readiness") }
        let (client, _) = try StubServer.client([
            all: (200, page(first, unread: 0, next: "c1")),
            "GET /api/coach/checkins?before=c1": (200, page([checkin("old", "readiness")], unread: 0)),
            "GET /api/coach/checkins?limit=51": (200, page(first + [checkin("old", "readiness")], unread: 0)),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshCheckins()
        try await library.loadOlderCheckins()
        #expect(try await library.refreshCheckins().value.checkins.count == 51)
    }
}

struct TrainingStateCacheTests {
    @Test func notesFollowTheServer() async throws {
        // Recorded from the real route, so that it is a complete answer.
        let settings = try #require(try settingsJSON())
        let (client, set) = try StubServer.client([
            "GET /api/training-state/notes": (200, #"{"notes":[\#(note("a", "Old"))]}"#),
            "GET /api/training-state/refresh-log": (200, #"{"entries":[]}"#),
            "GET /api/me/settings": (200, settings),
            "POST /api/training-state/notes": (201, #"{"note":\#(note("b", "New"))}"#),
            "PATCH /api/training-state/notes/a": (200, #"{"note":\#(note("a", "Edited"))}"#),
            "DELETE /api/training-state/notes/b": (200, #"{"ok":true}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        #expect(try await library.refreshTrainingState().value.notes.map(\.id) == ["a"])
        func texts() async -> [String]? { await library.cached(.trainingState)?.value.notes.map(\.text) }

        try await library.createNote(CreateTrainingNoteBody(type: .constraint, text: "New"))
        #expect(await texts() == ["New", "Old"])
        try await library.updateNote("a", UpdateTrainingNoteBody(text: "Edited", untilDate: .clear))
        #expect(await texts() == ["New", "Edited"])
        try await library.deleteNote("b")
        #expect(await texts() == ["Edited"])

        set(["DELETE /api/training-state/notes/a": (404, #"{"error":"Training note not found"}"#)])
        await #expect(throws: APIError.server(status: 404, message: "Training note not found")) {
            try await library.deleteNote("a")
        }
        #expect(await texts() == [])
    }

    private func settingsJSON() throws -> String? {
        struct Recording: Decodable {
            let method: String
            let path: String
            let responseBody: JSONValue?
        }
        let url = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../FitAPI/Tests/FitAPITests/Fixtures/recordings.json")
        let recordings = try JSONDecoder().decode([Recording].self, from: Data(contentsOf: url))
        let body = recordings.first { $0.method == "GET" && $0.path == "/api/me/settings" }?.responseBody
        return try body.map { String(decoding: try JSONEncoder().encode($0), as: UTF8.self) }
    }
}
