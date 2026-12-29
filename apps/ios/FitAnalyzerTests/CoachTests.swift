import FitAPI
import FitCore
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

private let now = "2026-12-29T07:00:00.000Z"

private func thread(_ id: String = "t", name: String = "Thread 1", messages: Int = 0) -> String {
    """
    {"id":"\(id)","name":"\(name)","activityId":"general","createdAt":"\(now)","updatedAt":"\(now)",
     "messageCount":\(messages),"contextTokens":10}
    """
}

private func message(_ id: String, _ role: String, _ text: String) -> String {
    #"{"id":"\#(id)","role":"\#(role)","content":"\#(text)","createdAt":"\#(now)"}"#
}

private func history(_ messages: [String] = [], active: String? = nil) -> ScriptedServer.Answer {
    .json(
        200,
        """
        {"threadId":"t","thread":\(thread(messages: messages.count)),"messages":[\(messages.joined(separator: ","))],
         "updatedAt":"\(now)","nextCursor":null,"hasMore":false,"total":\(messages.count),
         "activeStreamId":\(active.map { "\"\($0)\"" } ?? "null")}
        """)
}

private func says(_ text: String) -> [String] {
    [
        #"{"type":"TEXT_MESSAGE_START","messageId":"m"}"#,
        #"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"\#(text)"}"#,
    ]
}
private let finished = #"{"type":"RUN_FINISHED","finishReason":"stop"}"#

@MainActor
struct CoachTests {
    private let server: ScriptedServer.Script
    private let coach: CoachStore
    private var chat: ChatModel { coach.chat("t") }

    init() async throws {
        let (client, server) = try ScriptedServer.start()
        self.server = server
        coach = CoachStore(
            client: client, library: FitLibrary(client: client, store: try await FitStore.inMemory()),
            runs: CoachRuns(client: client, delays: [.milliseconds(1)]),
            exports: ExportedFiles(folder: temporaryFolder()))
        server["GET history/t"] = history()
        server["GET threads/general"] = .json(200, #"{"threads":[\#(thread())]}"#)
    }

    private func sentMessageIds() throws -> [String] {
        struct Body: Decodable {
            struct Message: Decodable { let id: String }
            let messages: [Message]?
            let message: Message?
        }
        return try server.bodies("POST chat").compactMap {
            let body = try JSONDecoder().decode(Body.self, from: Data($0.utf8))
            return body.message?.id ?? body.messages?.last?.id
        }
    }

    @Test func aReplyBecomesAMessage() async throws {
        await chat.open()
        server["POST chat"] = .run(says("Ride easy.") + [finished])
        chat.composer.text = " How? "
        chat.send()
        #expect(chat.composer.text.isEmpty)
        #expect(chat.transcript.messages.map(\.content) == ["How?"])

        server["GET history/t"] = .offline
        try await wait("The run ends") { !chat.isRunning }
        #expect(chat.transcript.messages.map(\.content) == ["How?", "Ride easy."])
        #expect(!chat.hasNoReply)
        #expect(chat.problem == nil)
    }

    @Test func aMessageThatDidNotArriveGoesBackAndKeepsItsId() async throws {
        await chat.open()
        server["POST chat"] = .json(500, #"{"error":"broken"}"#)
        chat.composer.text = "How?"
        chat.send()
        try await wait("The run ends") { !chat.isRunning }
        #expect(chat.composer.text == "How?")
        #expect(chat.transcript.messages.isEmpty)
        #expect(chat.problem == "broken")

        server["POST chat"] = .run(says("Hi") + [finished])
        chat.send()
        try await wait("The run ends") { !chat.isRunning }
        let ids = try sentMessageIds()
        #expect(ids.count == 2)
        #expect(Set(ids).count == 1)
        #expect(chat.composer.text.isEmpty)
    }

    @Test func whatWasWrittenMeanwhileStaysBehindTheReturnedMessage() async throws {
        await chat.open()
        server["POST chat"] = .offline
        chat.composer.text = "First"
        chat.send()
        chat.composer.text = "Second"
        try await wait("The run ends") { !chat.isRunning }
        #expect(chat.composer.text == "First\n\nSecond")
    }

    @Test func stopEndsTheRunOnTheServerAndKeepsTheText() async throws {
        await chat.open()
        server["POST chat"] = .run(says("Ride"), finished: false)
        server["GET history/t"] = .offline
        chat.composer.text = "How?"
        chat.send()
        try await wait("The reply starts") { chat.reply?.text == "Ride" }

        // The server cannot be reached, so the run is still going.
        await chat.stop()
        #expect(chat.isRunning)
        #expect(chat.problem != nil)

        let streamId = try #require(server.keys.last { $0.hasPrefix("DELETE chat/") })
        server[streamId] = .json(200, #"{"cancelled":true}"#)
        await chat.stop()
        #expect(!chat.isRunning)
        #expect(chat.transcript.messages.map(\.content) == ["How?", "Ride"])
    }

    /// Like the setup, which sends before the thread is on screen.
    @Test func aFirstMessageShowsWhileItIsAnswered() async throws {
        server["POST chat"] = .run(says("Ride"), finished: false)
        chat.composer.text = "How?"
        chat.send()
        await chat.open()
        #expect(chat.isRunning)
        #expect(chat.isLoaded)
        #expect(chat.transcript.messages.map(\.content) == ["How?"])
        coach.reset()
    }

    @Test func aFirstMessageKeepsWhatTheServerHadBefore() async throws {
        server["GET history/t"] = history([message("q", "user", "Old"), message("a", "assistant", "Older reply")])
        server["POST chat"] = .run(says("Ride"), finished: false)
        chat.composer.text = "How?"
        chat.send()
        await chat.open()
        #expect(chat.isRunning)
        #expect(chat.transcript.messages.map(\.content) == ["Old", "Older reply", "How?"])
        coach.reset()
    }

    @Test func aFirstMessageStoppedElsewhereStillReadsTheThread() async throws {
        server["GET history/t"] = .offline
        server["POST chat"] = .run(says("Ride"), finished: false)
        chat.composer.text = "How?"
        chat.send()
        await chat.open()
        // Nothing may look complete that was never read.
        #expect(!chat.isLoaded)
        #expect(chat.loadProblem != nil)
        coach.reset()

        server["GET history/t"] = history([message("q", "user", "Old")])
        server["POST chat"] = .run(says("Ride"))
        chat.composer.text = "How?"
        chat.send()
        try await wait("The thread is read") { chat.isLoaded }
        #expect(!chat.isRunning)
        #expect(chat.transcript.messages.map(\.content) == ["Old", "How?", "Ride"])
        #expect(chat.problem == nil)
    }

    /// Such as on a server that does not mark the end of a stopped run.
    @Test func aRunLostFromSightEndsAsTheThreadSays() async throws {
        await chat.open()
        server["POST chat"] = .cut(says("Ri"))
        chat.composer.text = "How?"
        server["GET history/t"] = history([message("q", "user", "How?"), message("m", "assistant", "Ride")])
        chat.send()
        // The attach request has a random id, so it finds the server away.
        try await wait("The thread is read") { !chat.isRunning && chat.transcript.messages.last?.content == "Ride" }
        try await wait("The problem is settled") { chat.problem == nil }
        #expect(!chat.canAskAgain)
        #expect(!chat.hasNoReply)
    }

    @Test func opensOntoARunInProgress() async throws {
        server["GET history/t"] = history([message("q", "user", "How?")], active: "s")
        server["GET chat/s"] = .run(says("Ride"), finished: false)
        await chat.open()
        try await wait("The reply is shown") { chat.reply?.text == "Ride" }
        #expect(chat.activity == .responding)
        #expect(chat.liveMessageId == "m")
        coach.reset()
    }

    @Test func retryDeletesWhatFollowedAndAsksTheSameMessage() async throws {
        server["GET history/t"] = history([
            message("q", "user", "How?"), message("a", "assistant", "Old"), message("q2", "user", "More"),
        ])
        await chat.open()

        server["DELETE history/t/after/q"] = .json(500, #"{"error":"broken"}"#)
        await chat.retry("a")
        #expect(chat.transcript.messages.count == 3)
        #expect(chat.problem == "broken")

        server["DELETE history/t/after/q"] = .json(200, #"{"ok":true,"deleted":2}"#)
        server["POST chat"] = .run(says("New") + [finished])
        server["GET history/t"] = .offline
        await chat.retry("a")
        try await wait("The run ends") { !chat.isRunning }
        #expect(chat.transcript.messages.map(\.content) == ["How?", "New"])
        #expect(try sentMessageIds() == ["q"])
    }

    @Test func aRunWithoutAWordSaysSo() async throws {
        await chat.open()
        server["POST chat"] = .run([finished])
        server["GET history/t"] = .offline
        chat.composer.text = "How?"
        chat.send()
        try await wait("The run ends") { !chat.isRunning }
        #expect(chat.hasNoReply)
        #expect(chat.transcript.messages.map(\.content) == ["How?"])
    }

    @Test func finishedToolsAreReportedOnce() async throws {
        var finishedTools: [String] = []
        coach.onToolFinished = { finishedTools.append($0.name) }
        await chat.open()
        server["POST chat"] = .run([
            #"{"type":"TOOL_CALL_START","toolCallId":"c","toolName":"set_zones"}"#,
            #"{"type":"TOOL_RESULT","toolCallId":"c","toolName":"set_zones","content":"Done"}"#,
        ] + says("Done") + [finished])
        chat.composer.text = "Set my zones"
        chat.send()
        try await wait("The run ends") { !chat.isRunning }
        #expect(finishedTools == ["set_zones"])
    }

    @Test func aMissingThreadIsGone() async throws {
        server["GET history/t"] = .json(404, #"{"error":"Thread not found"}"#)
        await chat.open()
        #expect(chat.isGone)
    }

    @Test func aFreshThreadIsAnUnusedOneOrNew() async throws {
        #expect(try await coach.freshThread().id == "t")
        // What was written there is not to be replaced.
        chat.composer.text = "Unsent"
        server["POST threads/general"] = .json(200, #"{"thread":\#(thread("n", name: "Thread 2"))}"#)
        #expect(try await coach.freshThread().id == "n")
        #expect(server.bodies("POST threads/general").first?.contains("Thread 2") == true)
        #expect(coach.threads?.map(\.id) == ["t", "n"])
    }

    @Test func aPhotoThatFailedCanBeTriedAgain() async throws {
        let composer = chat.composer
        let png = try #require(Data(base64Encoded: onePixel))
        composer.add(name: "photo.jpg") { png }
        #expect(!composer.canSend)
        try await wait("The upload fails") { composer.attachments.first.map { !$0.isBusy } ?? false }
        guard case .failed = composer.attachments.first?.state else {
            Issue.record("Not failed")
            return
        }
        #expect(!composer.canSend)

        server["POST attachments"] = .json(
            201,
            #"{"attachment":{"id":"p","kind":"image","mediaType":"image/jpeg","width":1,"height":1,"bytes":1,"name":"photo.jpg"}}"#)
        composer.retry(composer.attachments[0].id)
        try await wait("The upload ends") { composer.canSend }
        #expect(composer.takeMessage().attachments.map(\.id) == ["p"])
        #expect(composer.isEmpty)
    }
}

private let onePixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
