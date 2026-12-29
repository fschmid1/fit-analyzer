import CoreGraphics
import FitAPI
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import FitCore

private func thread(_ name: String = "Thread 1", tokens: Int = 0) -> TrainerThread {
    TrainerThread(
        id: name, name: name, activityId: "general", createdAt: Timestamp(""), updatedAt: Timestamp(""),
        messageCount: 0, contextTokens: tokens)
}

/// "q1" is a question and "a1" an answer.
private func message(_ id: String) -> TrainerMessage {
    TrainerMessage(
        id: id, role: id.hasPrefix("q") ? .user : .assistant, content: id, createdAt: Timestamp("2026-01-01T00:00:00Z"))
}

private func page(_ ids: [String], next: String? = nil, total: Int) -> TrainerChatHistory {
    TrainerChatHistory(
        threadId: "t", thread: thread(), messages: ids.map(message), updatedAt: Timestamp(""), nextCursor: next,
        hasMore: next != nil, total: total)
}

@Suite struct ChatTranscriptTests {
    private func transcript() -> ChatTranscript {
        var transcript = ChatTranscript()
        transcript.refresh(page(["q3", "a3"], next: "c3", total: 6))
        transcript.prepend(page(["q2", "a2"], next: "c2", total: 6))
        return transcript
    }

    @Test func aRefreshKeepsOlderPages() {
        var transcript = transcript()
        #expect(transcript.messages.map(\.id) == ["q2", "a2", "q3", "a3"])
        transcript.refresh(page(["q3", "a3", "q4", "a4"], next: "c3", total: 8))
        #expect(transcript.messages.map(\.id) == ["q2", "a2", "q3", "a3", "q4", "a4"])
        #expect(transcript.olderCursor == "c2")
        #expect(transcript.total == 8)
    }

    @Test func aRefreshWithAGapStartsOver() {
        var transcript = transcript()
        transcript.refresh(page(["q9", "a9"], next: "c9", total: 18))
        #expect(transcript.messages.map(\.id) == ["q9", "a9"])
        #expect(transcript.olderCursor == "c9")
    }

    @Test func mergingAPageKeepsWhatWasAddedHere() {
        var transcript = ChatTranscript()
        transcript.refresh(page(["q1", "a1"], total: 2))
        transcript.put(message("q3"))
        transcript.put(message("a3"))
        // a1 is gone on the server; q3 is stored there already, a3 is not.
        transcript.merge(page(["a2", "q3"], next: "c", total: 8))
        #expect(transcript.messages.map(\.id) == ["a2", "q3", "a3"])
        #expect(transcript.olderCursor == "c")
        #expect(transcript.total == 9)
    }

    @Test func anOlderPageAddsNothingTwice() {
        var transcript = transcript()
        transcript.prepend(page(["a1", "q2"], total: 6))
        #expect(transcript.messages.map(\.id) == ["a1", "q2", "a2", "q3", "a3"])
        #expect(transcript.olderCursor == nil)
    }

    @Test func editsKeepTheCount() {
        var transcript = transcript()
        transcript.put(message("q4"))
        transcript.put(message("q4"))
        #expect(transcript.total == 7)
        transcript.remove("a2")
        transcript.remove("missing")
        #expect(transcript.total == 6)
        transcript.truncate(after: "q3")
        #expect(transcript.messages.map(\.id) == ["q2", "q3"])
        #expect(transcript.total == 4)
    }

    @Test func findsTheQuestionToRetry() {
        var transcript = ChatTranscript()
        transcript.refresh(page(["a0", "q1", "a1", "q2", "a2"], total: 5))
        #expect(transcript.question(for: "q1")?.id == "q1")
        #expect(transcript.question(for: "a2")?.id == "q2")
        #expect(transcript.question(for: "a0") == nil)
        #expect(transcript.question(for: "missing") == nil)
    }
}

@Suite struct CoachReplyTests {
    private struct Dropped: Error {}

    private func events(_ events: [CoachEvent], error: (any Error)? = nil) -> CoachRuns.Events {
        CoachRuns.Events { continuation in
            for event in events { continuation.yield(event) }
            continuation.finish(throwing: error)
        }
    }

    @Test func foldsAReplayAndKeepsTheEnd() async throws {
        let words = (0..<3000).map { CoachEvent.text(messageId: "m", delta: "\($0) ") }
        var updates = 0
        var last = CoachReply()
        for try await reply in events([.messageStarted(id: "m")] + words + [.runFinished(reason: "stop")]).replies() {
            updates += 1
            last = reply
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(updates < 300)
        #expect(last.outcome == .finished(reason: "stop"))
        #expect(last.text.hasSuffix("2999 "))
    }

    @Test func deliversWhatCameBeforeAnError() async {
        var last = CoachReply()
        await #expect(throws: Dropped.self) {
            for try await reply in events([.text(messageId: "m", delta: "Hi")], error: Dropped()).replies() {
                last = reply
            }
        }
        #expect(last.text == "Hi")
    }

    @Test func becomesAMessageOnlyWithSomethingInIt() {
        var reply = CoachReply()
        reply.apply(.messageStarted(id: "m"))
        reply.apply(.reasoning(stepId: "s", delta: "hm"))
        #expect(TrainerMessage(reply) == nil)
        #expect(!reply.isEmpty)
        reply.apply(.text(messageId: "m", delta: "Hello\n"))
        #expect(TrainerMessage(reply)?.content == "Hello")
        #expect(TrainerMessage(reply)?.id == "m")
    }

    @Test func saysInPlainWordsWhatTheCoachDoes() {
        var reply = CoachReply()
        #expect(reply.step == "Thinking")
        reply.apply(.text(messageId: "m", delta: "Let me"))
        #expect(reply.step == "Writing")
        reply.apply(.toolCallStarted(id: "1", name: "training_load"))
        #expect(reply.step == "Looking at your training load")
        reply.apply(.toolCallStarted(id: "2", name: "brand_new"))
        #expect(reply.step == "Working")
        reply.apply(.toolCallStarted(id: "3", name: "record_training_note"))
        #expect(reply.step == "Working")
    }

    @Test func showsRunningToolsAndHidesSilentOnes() {
        var reply = CoachReply()
        reply.apply(.toolCallStarted(id: "1", name: "power_curve"))
        reply.apply(.toolCallStarted(id: "2", name: "record_training_note"))
        #expect(reply.shownToolCalls.map(\.status) == [.executing])
        reply.apply(
            .toolResult(CoachToolResult(toolCallId: "1", toolName: "power_curve", content: "x", display: nil, error: nil)))
        #expect(reply.shownToolCalls.map(\.status) == [.done])
    }

    @Test func aStoredCallIsNeverRunning() {
        var message = message("a1")
        message.toolCalls = [
            UIToolCall(id: "1", name: "power_curve", arguments: [:], status: .executing),
            UIToolCall(id: "2", name: "record_training_note", arguments: [:], status: .done),
        ]
        #expect(message.settledToolCalls.map(\.status) == [.done])
    }
}

@Suite struct ThreadTests {
    @Test func namesTheNextThread() {
        #expect([TrainerThread]().nextThreadName == "Thread 1")
        #expect([thread("Base plan")].nextThreadName == "Thread 2")
        #expect([thread("Thread 7"), thread("Thread 12 · Copy")].nextThreadName == "Thread 8")
    }

    @Test(arguments: [(0, "0"), (999, "999"), (12_345, "12.3k"), (999_999, "1000.0k"), (1_234_567, "1.23M")])
    func writesTheContextSize(_ tokens: Int, _ expected: String) {
        #expect(thread(tokens: tokens).contextSize == expected)
    }

    @Test func readsTheExportFilename() {
        #expect(
            exportFilename(
                contentDisposition: "attachment; filename=\"Plan_1.md\"; filename*=UTF-8''Plan%20%C2%B7%201.md")
                == "Plan · 1.md")
        #expect(exportFilename(contentDisposition: "attachment; filename=\"a.md\"") == "a.md")
        #expect(
            exportFilename(contentDisposition: "attachment; filename*=UTF-8''..%2F..%2Fx.md") == "_.._x.md")
        #expect(exportFilename(contentDisposition: nil) == nil)
    }
}

@Suite struct ModelCatalogTests {
    private let catalog = ModelCatalog(models: [
        ModelEntry(id: "a/kimi", name: "Kimi", provider: .openrouter, vision: false),
        ModelEntry(id: "qwen-vl", name: "Qwen VL", provider: .ollamaCloud),
        ModelEntry(id: "kimi-k2.6", name: "kimi-k2.6", provider: .ollamaCloud),
    ])

    @Test func picksTheModel() {
        #expect(catalog.activeModel(thread: "x", default: "y") == "x")
        #expect(catalog.activeModel(thread: nil, default: "y") == "y")
        #expect(catalog.activeModel(thread: nil, default: nil) == "a/kimi")
        #expect(ModelCatalog(models: []).activeModel(thread: nil, default: nil) == "moonshotai/kimi-k2.6")
        #expect(catalog.name(of: "gone") == "gone")
        #expect(catalog.provider(of: "deepseek-v4-pro") == .ollamaCloud)
    }

    @Test func groupsSearchesAndMarksFavourites() {
        #expect(catalog.sections().map(\.provider) == [.openrouter, .ollamaCloud])
        #expect(catalog.sections(search: " QWEN").flatMap(\.models).map(\.id) == ["qwen-vl"])
        #expect(catalog.favorites(["kimi-k2.6", "gone"]).map(\.id) == ["kimi-k2.6"])
    }

    /// The server strips images by its own list, also from an Ollama model.
    @Test func knowsWhichModelsCannotSee() {
        #expect(catalog.isTextOnly("a/kimi"))
        #expect(catalog.isTextOnly("kimi-k2.6"))
        #expect(!catalog.isTextOnly("qwen-vl"))
        #expect(!catalog.isTextOnly("gone"))
    }
}

@Suite struct OnboardingFormTests {
    @Test func writesThePromptOfTheWebApp() throws {
        let prompts: [String] = try coachFixture("onboardingPrompts")
        var form = OnboardingForm()
        #expect(form.prompt == prompts[0])
        form.primaryGoal = "Prepare for a specific event"
        form.secondaryGoal = "Lose 2kg"
        form.targetDate = "2027-05-09"
        form.ridesPerWeek = "7+"
        form.hoursPerWeek = "15+"
        form.trainingDescription = "Zwift races"
        form.strengthSessions = "0"
        form.currentFtp = "265"
        form.maxHours = 18
        form.outdoorPercent = 40
        form.hrMonitor = false
        form.powerMeter = false
        form.cadence = false
        #expect(form.prompt == prompts[1])
    }
}

@Suite struct MarkdownSectionTests {
    @Test(arguments: [
        "One\n\nTwo\n\n## Three\nfour",
        "1. a\n\n2. b\n\n   more of b\n\nText\n\n- x\n\n- y",
        "```swift\nlet a = 1\n\nlet b = 2\n```\n\nAfter",
        "| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote\n\n---\n\nEnd",
        "Half **bold\n\n```\nopen fence\n\nstill open",
    ]) func rendersLikeTheWhole(_ text: String) {
        #expect(Markdown.sections(text).flatMap(Markdown.blocks) == Markdown.blocks(text))
    }

    @Test func splitsAtBlocks() {
        #expect(Markdown.sections("One\n\nTwo\n\n- a\n\n- b").count == 2)
        #expect(Markdown.sections("One\n\n- a\n\nTwo").count == 2)
        #expect(Markdown.sections(" \n\n").isEmpty)
    }

    /// Finished sections stay the same while the text grows.
    @Test func growsAtTheEnd() {
        let text = "## A\n\nFirst.\n\n1. x\n2. y\n\nSecond.\n\n| a |\n|---|\n| 1 |\n\nThird."
        for length in 0...text.count {
            let sections = Markdown.sections(String(text.prefix(length)))
            #expect(sections.joined().filter { $0 != "\n" } == text.prefix(length).filter { $0 != "\n" })
        }
    }
}

@Suite struct AttachmentImageTests {
    /// A picture with a place in its metadata.
    private func picture(_ width: Int, _ height: Int, type: UTType = .jpeg, orientation: Int = 1) throws -> Data {
        let context = try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let data = NSMutableData()
        let destination = try #require(
            CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil))
        let properties: [CFString: Any] = [
            kCGImagePropertyOrientation: orientation,
            kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 52.5, kCGImagePropertyGPSLatitudeRef: "N"],
        ]
        CGImageDestinationAddImage(destination, try #require(context.makeImage()), properties as CFDictionary)
        #expect(CGImageDestinationFinalize(destination))
        return data as Data
    }

    private func properties(_ data: Data) throws -> [CFString: Any] {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        return try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    }

    @Test func shrinksToTheLongEdge() throws {
        let image = try AttachmentImage(photo: picture(4000, 3000))
        #expect((image.width, image.height) == (1600, 1200))
        #expect(try properties(image.data)[kCGImagePropertyPixelWidth] as? Int == 1600)
    }

    @Test func neverEnlarges() throws {
        let image = try AttachmentImage(photo: picture(300, 200, type: .png))
        #expect((image.width, image.height) == (300, 200))
        #expect(image.data.starts(with: [0xFF, 0xD8]))
    }

    @Test func turnsUprightAndForgetsThePlace() throws {
        let original = try picture(400, 200, orientation: 6)
        #expect(try properties(original)[kCGImagePropertyGPSDictionary] != nil)
        let image = try AttachmentImage(photo: original)
        #expect((image.width, image.height) == (200, 400))
        #expect(try properties(image.data)[kCGImagePropertyGPSDictionary] == nil)
    }

    @Test func refusesWhatIsNoImage() {
        #expect(throws: AttachmentImage.Unreadable.self) { try AttachmentImage(photo: Data("text".utf8)) }
    }
}
