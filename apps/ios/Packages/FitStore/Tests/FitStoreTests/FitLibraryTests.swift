import FitAPI
import FitCore
import Foundation
import Testing

@testable import FitStore

/// Answers requests from a table of "METHOD /path?query" to status and body.
final class StubServer: URLProtocol, @unchecked Sendable {
    typealias Answers = [String: (Int, String)]
    private static let lock = NSLock()
    nonisolated(unsafe) private static var servers: [String: Answers] = [:]

    static func client(_ answers: Answers) throws -> (APIClient, (Answers) -> Void) {
        let host = "\(UUID().uuidString.lowercased()).test"
        let set: (Answers) -> Void = { answers in lock.withLock { servers[host] = answers } }
        set(answers)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubServer.self]
        let tokens = TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)
        struct NoIssuer: TokenIssuer {
            func refresh(_ tokens: TokenSet) async throws -> TokenSet { tokens }
        }
        let client = APIClient(
            baseURL: try #require(URL(string: "https://\(host)")),
            session: Session(issuer: NoIssuer(), storage: InMemoryTokenStorage(tokens)),
            urlSession: URLSession(configuration: configuration))
        return (client, set)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let host = url.host() else { return }
        let key = "\(request.httpMethod ?? "GET") \(url.path())" + (url.query().map { "?\($0)" } ?? "")
        guard let (status, body) = Self.lock.withLock({ Self.servers[host]?[key] }),
            let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)
        else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

private func checkin(_ id: String, _ status: String = "unread") -> String {
    """
    {"id":"\(id)","kind":"readiness","title":"T","body":"B","toolCalls":[],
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

struct FitLibraryTests {
    private let list = "GET /api/coach/checkins"

    @Test func aFailedRefreshKeepsTheCache() async throws {
        let store = try await FitStore.inMemory()
        let (client, set) = try StubServer.client([list: (200, page([checkin("a")], unread: 1))])
        let library = FitLibrary(client: client, store: store)
        _ = try await library.refreshCheckins()

        set([list: (500, #"{"error":"broken"}"#)])
        await #expect(throws: APIError.server(status: 500, message: "broken")) { try await library.refreshCheckins() }
        set([:])
        await #expect(throws: URLError.self) { try await library.refreshCheckins() }
        #expect(await library.cached(.checkins)?.value.checkins.map(\.id) == ["a"])
    }

    @Test func openingMarksReadAndDismissingRemoves() async throws {
        let (client, _) = try StubServer.client([
            list: (200, page([checkin("a"), checkin("b")], unread: 5)),
            "GET /api/coach/checkins/a": (200, checkin("a")),
            "POST /api/coach/checkins/a/read": (200, #"{"checkin":\#(checkin("a", "read"))}"#),
            "POST /api/coach/checkins/b/dismiss": (200, #"{"checkin":\#(checkin("b", "dismissed"))}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshCheckins()

        let opened = try await library.openCheckin("a")
        #expect(opened.value.status == .read)
        #expect(await library.cachedCheckin("a")?.value.status == .read)
        #expect(await library.cached(.checkins)?.value.unreadCount == 4)

        try await library.dismissCheckin("b")
        let cached = try #require(await library.cached(.checkins)).value
        #expect(cached.checkins.map(\.id) == ["a"])
        #expect(cached.unreadCount == 3)
    }

    @Test func loadsOlderPagesOnce() async throws {
        let (client, _) = try StubServer.client([
            list: (200, page([checkin("a")], unread: 1, next: "c1")),
            "GET /api/coach/checkins?before=c1": (200, page([checkin("a"), checkin("b")], unread: 2)),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshCheckins()
        try await library.loadOlderCheckins()
        try await library.loadOlderCheckins()
        let cached = try #require(await library.cached(.checkins)).value
        #expect(cached.checkins.map(\.id) == ["a", "b"])
        #expect(cached.nextCursor == nil)
    }

    @Test func aDeletedRideLeavesTheCache() async throws {
        let summary = #"{"date":"2026-12-29","totalTimerTime":60}"#
        let item = #"{"id":"a","date":"2026-12-29","summary":\#(summary),"createdAt":"2026-12-29 10:00:00"}"#
        let (client, _) = try StubServer.client([
            "GET /api/activities": (200, #"{"activities":[\#(item)]}"#),
            "GET /api/activities/a": (404, #"{"error":"Activity not found"}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        #expect(try await library.refreshActivities().value.count == 1)
        await #expect(throws: APIError.server(status: 404, message: "Activity not found")) {
            try await library.refreshActivity("a")
        }
        #expect(await library.cached(.activities)?.value.isEmpty == true)
    }

    private func ride(_ id: String) -> String {
        #"{"id":"\#(id)","date":"2026-12-29","summary":{"date":"2026-12-29","totalTimerTime":60},"createdAt":"x"}"#
    }

    private let session = """
        {"id":"s","date":"2026-12-28","sport":"Run","name":"","durationSeconds":60,"tags":[],"source":"GARMIN",
         "createdAt":"x"}
        """

    @Test func sessionsStayWhenOnlyTheirRefreshFails() async throws {
        let rides = "GET /api/activities"
        let (client, set) = try StubServer.client([
            rides: (200, #"{"activities":[\#(ride("a"))]}"#), "GET /api/sessions": (200, #"{"sessions":[\#(session)]}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        #expect(await library.cachedLog() == nil)
        #expect(try await library.refreshLog().value.sessions.map(\.id) == ["s"])

        set([rides: (200, #"{"activities":[]}"#), "GET /api/sessions": (502, #"{"error":"down"}"#)])
        let log = try await library.refreshLog().value
        #expect(log.activities.isEmpty)
        #expect(log.sessions.map(\.id) == ["s"])
        #expect(await library.cachedLog()?.value == log)
    }

    @Test func deletingForgetsTheRideOnlyWhenTheServerDid() async throws {
        let list = "GET /api/activities"
        let rides = #"{"activities":[\#(ride("a")),\#(ride("b"))]}"#
        let (client, _) = try StubServer.client([
            list: (200, rides), "DELETE /api/activities/a": (404, #"{"error":"Activity not found"}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshActivities()
        await #expect(throws: URLError.self) { try await library.deleteActivity("b") }
        try await library.deleteActivity("a")
        #expect(await library.cached(.activities)?.value.map(\.id) == ["b"])
    }

    @Test func savedIntervalsAreInTheCacheToo() async throws {
        let stored = """
            {"id":"a","date":"2026-12-29","summary":{"date":"2026-12-29","totalTimerTime":60},"createdAt":"x",
             "records":[],"laps":[],"intervals":[],"intervalMinutes":"","customRanges":[]}
            """
        let (client, set) = try StubServer.client(["GET /api/activities/a": (200, stored)])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshActivity("a")
        let edit = UpdateIntervalsBody(intervals: [], intervalMinutes: "4", customRanges: [[0, 9]])
        await #expect(throws: URLError.self) { try await library.saveIntervals("a", edit) }
        #expect(await library.cached(.activity("a"))?.value.customRanges == [])

        set(["PATCH /api/activities/a/intervals": (200, #"{"ok":true}"#)])
        try await library.saveIntervals("a", edit)
        #expect(await library.cached(.activity("a"))?.value.customRanges == [[0, 9]])
    }

    @Test func aReportGoesIntoTheLatestChatOrANewOne() async throws {
        func thread(_ id: String, _ updated: String) -> String {
            """
            {"id":"\(id)","name":"N","activityId":"a","createdAt":"x","updatedAt":"\(updated)","messageCount":0,
             "contextTokens":0}
            """
        }
        let threads = "GET /api/trainer/threads/a"
        let (client, set) = try StubServer.client([
            threads: (200, #"{"threads":[\#(thread("new", "2026-12-29 09:00:00")),\#(thread("old", "2026-12-28 09:00:00"))]}"#),
            "POST /api/trainer/history/new/messages": (200, "{}"),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        #expect(try await library.sendReportToCoach("a", "Good", toolCalls: []) == "new")

        set([
            threads: (200, #"{"threads":[]}"#),
            "POST /api/trainer/threads/a": (201, #"{"thread":\#(thread("made", "x"))}"#),
            "POST /api/trainer/history/made/messages": (200, "{}"),
        ])
        #expect(try await library.sendReportToCoach("a", "Good", toolCalls: []) == "made")
    }

    @Test func aDeletedOrExpiredThreadLeavesTheCache() async throws {
        func thread(_ id: String) -> String {
            """
            {"id":"\(id)","name":"T","activityId":"general","createdAt":"2026-12-29T07:00:00.000Z",
             "updatedAt":"2026-12-29T07:00:00.000Z","messageCount":0,"contextTokens":0}
            """
        }
        let history = """
            {"threadId":"a","thread":\(thread("a")),"messages":[],"updatedAt":"2026-12-29T07:00:00.000Z",
             "nextCursor":null,"hasMore":false,"total":0,"activeStreamId":null}
            """
        let (client, _) = try StubServer.client([
            "GET /api/trainer/threads/general": (200, #"{"threads":[\#(thread("a")),\#(thread("b"))]}"#),
            "GET /api/trainer/history/a": (200, history),
            "DELETE /api/trainer/threads/a": (200, #"{"ok":true,"deleted":true}"#),
            "GET /api/trainer/history/b": (404, #"{"error":"Thread not found"}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        #expect(try await library.refreshThreads().value.count == 2)
        _ = try await library.refreshHistory("a")

        try await library.deleteThread("a")
        #expect(await library.cached(.history("a")) == nil)
        #expect(await library.cached(.threads("general"))?.value.map(\.id) == ["b"])

        await #expect(throws: APIError.server(status: 404, message: "Thread not found")) {
            try await library.refreshHistory("b")
        }
        #expect(await library.cached(.threads("general"))?.value.isEmpty == true)
    }

    @Test func aSavedChangeIsWhatTheCacheHolds() async throws {
        let (client, _) = try StubServer.client([
            "GET /api/me/training-timezone": (200, #"{"timezone":"UTC"}"#),
            "PATCH /api/me/training-timezone": (200, #"{"timezone":"Europe/Berlin"}"#),
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.fetch(API.Me.trainingTimezone(), as: .trainingTimezone)
        _ = try await library.fetch(API.Me.setTrainingTimezone("Europe/Berlin"), as: .trainingTimezone)
        #expect(await library.cached(.trainingTimezone)?.value.timezone == "Europe/Berlin")
    }

    @Test func cachesTheHeatmapAsTracks() async throws {
        let (start, end) = StatsRange.last(7).days()
        let points = (0..<100).map { #"{"lat":50,"lng":\#(8 + Double($0) / 2000)}"# }.joined(separator: ",")
        let (client, _) = try StubServer.client([
            "GET /api/heatmap?startDate=\(start)&endDate=\(end)":
                (200, #"{"points":[\#(points)],"rideStarts":[0,50]}"#)
        ])
        let library = FitLibrary(client: client, store: try await FitStore.inMemory())
        _ = try await library.refreshHeatmap(.last(7))
        let tracks = try #require(await library.cached(.heatmap(.last(7)))).value
        #expect(tracks.pointCount == 100)
        #expect(tracks.rides.map { $0.map(\.count) } == [[2], [2]])
        #expect(await library.cached(.heatmap(.last(30))) == nil)
    }
}
