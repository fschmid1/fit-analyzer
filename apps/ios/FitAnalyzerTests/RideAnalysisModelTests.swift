import FitAPI
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

/// Each run of the coach costs money, so these say when one may start.
@MainActor
struct RideAnalysisModelTests {
    @Test func startsOnceForARideWithoutAnalysis() async throws {
        let model = try await model()
        model.load(try ride())
        #expect(model.isRunning)

        // Coming back, or a stop, is no reason to start another.
        model.detach()
        model.load(try ride())
        #expect(model.state == .done)
    }

    @Test func leavesAFailedAnalysisToTheAthlete() async throws {
        let model = try await model()
        model.load(try ride(status: "error", error: "No answer"))
        #expect(model.state == .failed("No answer"))
        #expect(!model.canSend)
    }

    @Test func showsAStoredReport() async throws {
        let model = try await model()
        model.load(try ride(status: "done", analysis: "Good ride"))
        #expect(model.state == .done)
        #expect(model.report == "Good ride")
        #expect(model.canSend)
    }

    @Test(arguments: ["queued", "running"])
    func joinsARunInProgress(status: String) async throws {
        let model = try await model()
        model.load(try ride(status: status))
        #expect(model.isRunning)
        model.detach()
        model.load(try ride(status: status))
        #expect(model.isRunning)
        model.detach()
    }

    /// Someone stopped the run while it was watched, and another one has begun.
    @Test func keepsHoldOfTheRunItMovesOnTo() async throws {
        let server = try await RideServer(try ride(status: "running"))
        await server.script([.events(events("one", "[DONE]")), .events(events("two"), end: .open)])
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { model.reply.text == "two" }
        // The first task has had the time to end.
        try await Task.sleep(for: .milliseconds(100))

        // Still watching, so this neither joins again nor loses the run.
        model.load(try ride(status: "running"))
        try await Task.sleep(for: .milliseconds(200))
        #expect(await server.joins == 2)
        #expect(await server.posts == 0)
        #expect(model.reply.text == "two")
        model.detach()
        #expect(!model.isRunning)
    }

    @Test func resumesARunThatWasLeft() async throws {
        let server = try await RideServer(try ride(status: "running"))
        await server.script([.events(events("one"), end: .open), .events(events("one two"), end: .open)])
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { model.reply.text == "one" }
        model.detach()
        #expect(model.state == .unknown)

        model.reconnect()
        try await until { model.reply.text == "one two" }
        #expect(model.isRunning)
        model.detach()
    }

    @Test(arguments: ["done", "error", nil])
    func neverStartsAnAnalysisOnComingBack(status: String?) async throws {
        let server = try await RideServer(try ride(status: "running"))
        await server.script([.events(events("one"), end: .open)])
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { model.reply.text == "one" }
        model.detach()

        try await server.store(ride(status: status, error: "No answer", analysis: "Good ride"))
        model.reconnect()
        try await until { !model.isRunning }
        #expect(model.state == (status == "error" ? .failed("No answer") : .done))
        #expect(model.report == "Good ride")
        #expect(await server.posts == 0)
    }

    /// A screen that comes back hands over its last answer again, which may
    /// have come before or after it was left.
    @Test(arguments: [true, false])
    func doesNotTrustTheLastAnswerOnComingBack(isFromBefore: Bool) async throws {
        let server = try await RideServer(try ride(status: "running"))
        await server.script([.events(events("one"), end: .open)])
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { model.reply.text == "one" }
        let before = Date.now
        model.detach()

        try await server.store(ride(status: "done", analysis: "Good ride"))
        model.load(try ride(status: "running"), at: isFromBefore ? before : .now)
        model.reconnect()
        try await until { model.state == .done }
        #expect(model.report == "Good ride")
        #expect(await server.posts == 0)
    }

    @Test func offersARetryWhenTheServerIsGone() async throws {
        let server = try await RideServer(try ride(status: "running"))
        await server.script([.events(events("one"), end: .open)])
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { model.reply.text == "one" }
        model.detach()

        await server.setDown(true)
        model.reconnect()
        try await until { model.hasFailed }

        // Being online again is enough to find the report.
        await server.setDown(false)
        try await server.store(ride(status: "done", analysis: "Good ride"))
        model.reconnect()
        try await until { model.state == .done }
        #expect(model.report == "Good ride")
        #expect(await server.posts == 0)
    }

    /// The server still says "running" while it takes the stop in.
    @Test func leavingDoesNotUndoAStop() async throws {
        let server = try await RideServer(try ride(status: "running"))
        await server.script([.events(events("one"), end: .open)])
        try await server.stopsInto(ride(status: "error", error: "Stopped"), after: .milliseconds(400))
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { model.reply.text == "one" }
        model.stop()
        model.detach()
        model.reconnect()
        try await until { model.hasFailed }
        #expect(model.state == .failed("Stopped"))
        #expect(await server.posts == 0)
    }

    /// The run a cached answer speaks of may be over by the time it is joined.
    @Test(arguments: ["done", "idle"])
    func joinsARunningAnalysisWithoutStartingOne(status: String) async throws {
        let server = try await RideServer(try ride(status: status, analysis: "Good ride"))
        let model = try await model(server)
        model.load(try ride(status: "running"))
        try await until { !model.isRunning }
        #expect(model.state == .done)
        #expect(model.report == "Good ride")
        #expect(await server.joins == 1)
        #expect(await server.posts == 0)
    }

    /// An answer from before the run ended must not start another.
    @Test func ignoresAnAnswerFromBeforeTheEnd() async throws {
        let server = try await RideServer(try ride(status: "running"))
        let end = #"{"type":"RUN_FINISHED","finishReason":"stop"}"#
        await server.script([.events(events("Good ride", end))])
        let model = try await model(server)
        model.load(try ride(status: "running"))
        let early = Date.now
        try await until { model.state == .done }
        try await Task.sleep(for: .milliseconds(100))
        model.load(try ride(status: "running"), at: early)
        #expect(model.state == .done)
        #expect(model.report == "Good ride")
    }

    /// One text event for plain words; JSON and "[DONE]" go out as they are.
    private func events(_ items: String...) -> Data {
        let lines = items.map { item in
            item.hasPrefix("{") || item == "[DONE]"
                ? item : #"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"\#(item)"}"#
        }
        return Data(lines.map { "data: \($0)\n\n" }.joined().utf8)
    }

    private func until(_ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(10)
        while !condition() {
            try #require(ContinuousClock.now < deadline, "It did not happen in time")
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    private func model(_ server: RideServer) async throws -> RideAnalysisModel {
        let client = await server.stub.client()
        return RideAnalysisModel(
            try ride(), library: FitLibrary(client: client, store: try await FitStore.inMemory()),
            runs: CoachRuns(client: client))
    }

    private func model() async throws -> RideAnalysisModel {
        struct NoIssuer: TokenIssuer {
            func refresh(_ tokens: TokenSet) async throws -> TokenSet { tokens }
        }
        let tokens = TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)
        // Nobody listens on port 1.
        let client = APIClient(
            baseURL: try #require(URL(string: "http://127.0.0.1:1")),
            session: Session(issuer: NoIssuer(), storage: InMemoryTokenStorage(tokens)))
        return RideAnalysisModel(
            try ride(), library: FitLibrary(client: client, store: try await FitStore.inMemory()),
            runs: CoachRuns(client: client))
    }

    private func ride(status: String? = nil, error: String? = nil, analysis: String? = nil) throws -> StoredActivity {
        StoredActivity(
            id: "ride", date: "2026-12-28",
            summary: try JSONDecoder().decode(ActivitySummary.self, from: Data(summary.utf8)),
            records: [], laps: [], intervals: [], intervalMinutes: "", customRanges: [],
            createdAt: try JSONDecoder().decode(Timestamp.self, from: Data(#""2026-12-28T12:00:00.000Z""#.utf8)),
            analysis: analysis, analysisStatus: status.flatMap(AnalysisStatus.init(rawValue:)), analysisError: error)
    }

    private let summary = """
        {"date":"2026-12-28","totalTimerTime":60,"recordCount":0}
        """
}

/// A server with one ride and the streams its analysis answers with, in turn.
private actor RideServer {
    private(set) var stub: StubServer!
    private(set) var posts = 0
    /// Attaches to the run in progress, which never start one.
    private(set) var joins = 0
    private var ride: Data
    private var streams: [StubServer.Response] = []
    private var isDown = false
    private var stopped: (ride: Data, delay: Duration)?

    init(_ ride: StoredActivity) async throws {
        self.ride = try JSONEncoder().encode(ride)
        stub = try await StubServer { [weak self] in await self?.answer($0) ?? .noAnswer }
    }

    func script(_ streams: [StubServer.Response]) { self.streams = streams }
    func store(_ ride: StoredActivity) throws { self.ride = try JSONEncoder().encode(ride) }
    func setDown(_ isDown: Bool) { self.isDown = isDown }
    func stopsInto(_ ride: StoredActivity, after delay: Duration) throws {
        stopped = (try JSONEncoder().encode(ride), delay)
    }

    private func answer(_ request: StubServer.Request) async -> StubServer.Response {
        if isDown { return .noAnswer }
        switch request.method {
        case "POST":
            posts += 1
            return streams.isEmpty ? .json(#"{"error":"Unexpected run"}"#, status: 500) : streams.removeFirst()
        case "GET" where request.target.hasPrefix("/api/trainer/analyze/"):
            joins += 1
            return streams.isEmpty ? .json(#"{"error":"No analysis is running"}"#, status: 404) : streams.removeFirst()
        case "DELETE":
            if let stopped {
                try? await Task.sleep(for: stopped.delay)
                ride = stopped.ride
            }
            return .json(#"{"cancelled":true}"#)
        default: return .json(String(decoding: ride, as: UTF8.self))
        }
    }
}
