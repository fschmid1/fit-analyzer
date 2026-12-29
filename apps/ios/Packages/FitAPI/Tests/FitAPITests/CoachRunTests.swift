import Foundation
import Testing

@testable import FitAPI

private func sse(_ chunks: [String], done: Bool = false) -> Data {
    Data((chunks + (done ? ["[DONE]"] : [])).map { "data: \($0)\n\n" }.joined().utf8)
}

private let start = #"{"type":"TEXT_MESSAGE_START","messageId":"m"}"#
private func text(_ delta: String) -> String { #"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"\#(delta)"}"# }
private let finished = #"{"type":"RUN_FINISHED","finishReason":"stop"}"#
private let notFound = StubServer.Response.json(#"{"error":"Stream not found"}"#, status: 404)

/// Answers the nth request with the nth response; the last one repeats.
private actor Script {
    private var responses: [StubServer.Response]
    init(_ responses: [StubServer.Response]) { self.responses = responses }
    func next() -> StubServer.Response { responses.count > 1 ? responses.removeFirst() : responses[0] }
}

private func server(_ responses: StubServer.Response...) async throws -> StubServer {
    let script = Script(responses)
    return try await StubServer { _ in await script.next() }
}

private func runs(_ server: StubServer) -> CoachRuns {
    CoachRuns(client: server.client(), delays: Array(repeating: .milliseconds(1), count: 5))
}

private let request = ChatRequest(threadId: "thread", streamId: "stream", message: ChatUserMessage(text: "Hi"))

private func collect(_ events: CoachRuns.Events) async -> ([CoachEvent], (any Error)?) {
    var result: [CoachEvent] = []
    do {
        for try await event in events { result.append(event) }
        return (result, nil)
    } catch {
        return (result, error)
    }
}

private let hello: [CoachEvent] = [
    .messageStarted(id: "m"), .text(messageId: "m", delta: "Hel"), .text(messageId: "m", delta: "lo"),
    .runFinished(reason: "stop"),
]
private let helloChunks = [start, text("Hel"), text("lo"), finished]

@Suite struct CoachRunTests {
    @Test func deliversARunAndPostsOnce() async throws {
        let server = try await server(.events(sse(helloChunks, done: true)))
        let (events, error) = await collect(runs(server).send(request))
        #expect(events == hello)
        #expect(error == nil)
        #expect(await server.requests.map { "\($0.method) \($0.target)" } == ["POST /api/trainer/chat"])
    }

    @Test(arguments: [StubServer.Response.End.clean, .dropped])
    func attachesAgainAndSkipsWhatWasDelivered(_ end: StubServer.Response.End) async throws {
        let server = try await server(
            .events(sse(Array(helloChunks.prefix(2))) + Data("data: {\"typ".utf8), end: end),
            .json("{}", status: 503),
            .noAnswer,
            .events(sse(helloChunks, done: true)))
        let (events, error) = await collect(runs(server).send(request))
        #expect(events == hello)
        #expect(error == nil)
        #expect(
            await server.requests.map { "\($0.method) \($0.target)" }
                == ["POST /api/trainer/chat"] + Array(repeating: "GET /api/trainer/chat/stream", count: 3))
    }

    @Test func aDropAfterTheFinalEventIsTheEnd() async throws {
        let server = try await server(.events(sse(helloChunks), end: .dropped))
        let (events, error) = await collect(runs(server).send(request))
        #expect(events == hello)
        #expect(error == nil)
        #expect(await server.requests.count == 1)
    }

    @Test func theEndMarkerAloneMeansStopped() async throws {
        let server = try await server(.events(sse([start, text("a")], done: true)))
        let (events, error) = await collect(runs(server).attach(streamId: "stream"))
        #expect(events == [.messageStarted(id: "m"), .text(messageId: "m", delta: "a"), .stopped])
        #expect(error == nil)
        #expect(await server.requests.count == 1)
    }

    /// Like a proxy that closes quiet connections during a long tool call.
    @Test func cleanEndsAtTheSameEventAreLostConnections() async throws {
        let quiet = StubServer.Response.events(sse(Array(helloChunks.prefix(2))))
        let server = try await server(quiet, quiet, quiet, .events(sse(helloChunks, done: true)))
        let (events, error) = await collect(runs(server).send(request))
        #expect(events == hello)
        #expect(error == nil)
        #expect(await server.requests.count == 4)
    }

    /// Such as a stopped run on a server that does not mark its end.
    @Test func givesUpOnARunThatNeverEnds() async throws {
        let server = try await server(.events(sse([start])))
        let (events, error) = await collect(runs(server).send(request))
        #expect(events == [.messageStarted(id: "m")])
        #expect(error as? CoachRunError == .connectionLost)
        #expect(await server.requests.count == 6)
    }

    @Test func findsOutWhetherALostMessageArrived() async throws {
        let arrived = try await server(.noAnswer, .events(sse(helloChunks, done: true)))
        let (events, error) = await collect(runs(arrived).send(request))
        #expect(events == hello)
        #expect(error == nil)
        #expect(await arrived.requests.last?.method == "GET")

        let lost = try await server(.noAnswer, notFound)
        #expect(await collect(runs(lost).send(request)).1 as? CoachRunError == .notReceived)

        let offline = try await server(.noAnswer)
        #expect(await collect(runs(offline).send(request)).1 as? CoachRunError == .unreachable)
        #expect(await offline.requests.filter { $0.method == "POST" }.count == 1)
    }

    @Test func reportsARunThatIsGoneOrOutOfReach() async throws {
        let gone = try await server(.events(sse([start]), end: .dropped), notFound)
        #expect(await collect(runs(gone).send(request)).1 as? CoachRunError == .interrupted)
        let attached = try await server(notFound)
        #expect(await collect(runs(attached).attach(streamId: "s")).1 as? CoachRunError == .interrupted)
        let away = try await server(.events(sse([start]), end: .dropped), .noAnswer)
        #expect(await collect(runs(away).send(request)).1 as? CoachRunError == .connectionLost)
    }

    @Test func anAnswerToTheFirstRequestIsNotRetried() async throws {
        let server = try await server(.json(#"{"error":"Conflict"}"#, status: 409))
        let (_, error) = await collect(runs(server).send(request))
        #expect(error as? APIError == .server(status: 409, message: "Conflict"))
        #expect(await server.requests.count == 1)
    }

    @Test func endingTheIterationOnlyDetaches() async throws {
        let server = try await server(.events(sse([start]), end: .open))
        for try await event in runs(server).attach(streamId: "s") {
            #expect(event == .messageStarted(id: "m"))
            break
        }
        try await Task.sleep(for: .milliseconds(30))
        #expect(await server.requests.map(\.method) == ["GET"])
    }

    @Test func stoppingARunThatIsOverIsFine() async throws {
        let server = try await server(notFound)
        try await runs(server).stop(streamId: "stream")
        #expect(await server.requests.first?.method == "DELETE")
    }

    /// Posting again after the analysis ended would start a new one.
    @Test(arguments: [("running", hello), ("done", [hello[0], .stopped]), ("idle", [hello[0], .stopped])])
    func reattachesToAnAnalysisWithoutStartingOne(_ status: String, _ expected: [CoachEvent]) async throws {
        let server = try await StubServer { request in
            switch (request.method, request.target) {
            case ("POST", _): .events(sse([start]), end: .dropped)
            case ("GET", "/api/trainer/analyze/a"):
                status == "running"
                    ? .events(sse(helloChunks, done: true)) : .json(#"{"error":"none"}"#, status: 404)
            default: .json(#"{"analysisStatus":"\#(status)"}"#)
            }
        }
        let (events, error) = await collect(runs(server).analyze(activityId: "a", regenerate: true))
        #expect(events == expected)
        #expect(error == nil)
        #expect(
            await server.requests.filter { $0.method == "POST" }.map(\.target)
                == ["/api/trainer/analyze/a?regenerate=true"])
    }

    /// The run the app last heard of may be over, and posting would start another.
    @Test(arguments: [("running", hello), ("done", [CoachEvent.stopped]), ("idle", [.stopped])])
    func joinsAnAnalysisWithoutEverPosting(_ status: String, _ expected: [CoachEvent]) async throws {
        let server = try await StubServer { request in
            switch (request.method, request.target) {
            case ("GET", "/api/trainer/analyze/a"):
                status == "running"
                    ? .events(sse(helloChunks, done: true)) : .json(#"{"error":"none"}"#, status: 404)
            case ("POST", _): .events(sse(helloChunks, done: true))
            default: .json(#"{"analysisStatus":"\#(status)"}"#)
            }
        }
        let (events, error) = await collect(runs(server).joinAnalysis(activityId: "a"))
        #expect(events == expected)
        #expect(error == nil)
        #expect(await server.requests.allSatisfy { $0.method == "GET" })
    }

    @Test func joiningAnAnalysisTheServerLostIsAnInterruption() async throws {
        let server = try await StubServer { request in
            request.target == "/api/trainer/analyze/a"
                ? .json(#"{"error":"none"}"#, status: 404) : .json(#"{"analysisStatus":"running"}"#)
        }
        let (events, error) = await collect(runs(server).joinAnalysis(activityId: "a"))
        #expect(events.isEmpty)
        #expect(error as? CoachRunError == .interrupted)
        #expect(await server.requests.allSatisfy { $0.method == "GET" })
    }

    @Test func buildsTheReplyLikeTheServer() {
        var reply = CoachReply()
        let result = CoachToolResult(toolCallId: "t", toolName: "zones", content: "c", display: nil, error: nil)
        for event: CoachEvent in [
            .messageStarted(id: "m"), .reasoning(stepId: "s", delta: "hm"), .text(messageId: "m", delta: "a"),
            .toolCallStarted(id: "t", name: "zones"), .toolCallStarted(id: "u", name: "load"),
            .toolCallEnded(id: "t", name: "zones", input: .object(["days": .number(7)])), .toolResult(result),
        ] { reply.apply(event) }
        #expect(reply.runningTools.map(\.id) == ["u"])
        #expect(reply.toolCalls.first?.arguments == ["days": .number(7)])
        reply.apply(
            .toolResult(CoachToolResult(toolCallId: "u", toolName: "load", content: "", display: nil, error: "no")))
        reply.apply(.runFailed(message: "bad"))
        #expect(reply.toolCalls.map(\.status) == [.done, .error])
        #expect(reply.text == "a")
        #expect(reply.reasoning == "hm")
        #expect(reply.outcome == .failed(message: "bad"))
    }
}

/// `chat.sse` is what the server really sent (apps/server/src/iosContract.test.ts).
@Suite struct RecordedRunTests {
    private let recording: Data
    private let expected: [CoachEvent]

    init() throws {
        let url = Bundle.module.url(forResource: "chat", withExtension: "sse", subdirectory: "Fixtures")
        recording = try Data(contentsOf: #require(url, "Missing chat.sse"))
        var parser = SSEParser()
        expected = recording.compactMap { parser.feed($0) }.filter { $0 != "[DONE]" }.map(CoachEvent.init(data:))
    }

    @Test func isFullyUnderstood() {
        var reply = CoachReply()
        for event in expected {
            if case .unknown(let type) = event { Issue.record("Unknown event \(type)") }
            reply.apply(event)
        }
        #expect(reply.messageId?.isEmpty == false)
        #expect(!reply.text.isEmpty)
        #expect(!reply.reasoning.isEmpty)
        #expect(!reply.toolCalls.isEmpty)
        #expect(reply.toolCalls.allSatisfy { $0.result != nil })
        #expect(reply.runningTools.isEmpty)
        #expect(reply.outcome == .finished(reason: "stop"))
    }

    @Test func survivesRandomSplits() async throws {
        var chunks: [Data] = []
        var rest = recording[...]
        while !rest.isEmpty {
            let count = min(rest.count, Int.random(in: 1...200))
            chunks.append(Data(rest.prefix(count)))
            rest = rest.dropFirst(count)
        }
        let server = try await server(.init(chunks: chunks))
        #expect(await collect(runs(server).attach(streamId: "s")).0 == expected)
    }

    /// Every connection breaks a bit further on.
    @Test(arguments: [97, 313, 1009])
    func deliversEveryEventOnceAcrossDrops(_ step: Int) async throws {
        let recording = recording
        let stride = max(step, recording.count / 60)
        let progress = Progress()
        let server = try await StubServer { _ in
            let count = await progress.advance(by: stride)
            return count < recording.count ? .events(recording.prefix(count), end: .dropped) : .events(recording)
        }
        let client = server.client()
        // A connection that brings no whole new event counts as a failure.
        let runs = CoachRuns(client: client, delays: Array(repeating: .zero, count: 1000))
        let (events, error) = await collect(runs.attach(streamId: "s"))
        #expect(error == nil)
        #expect(events == expected)
        #expect(await server.requests.count > 2)
    }

    private actor Progress {
        private var count = 0
        func advance(by step: Int) -> Int {
            count += step
            return count
        }
    }
}
