import FitAPI
import Foundation
import Testing
import UIKit

@testable import FitAnalyzer

private final class FakeSpeech: SpeechSource, @unchecked Sendable {
    private let lock = NSLock()
    private var output: AsyncThrowingStream<HeardWords, any Error>.Continuation?
    private var ends = 0
    let isGranted: Bool

    init(isGranted: Bool = true) { self.isGranted = isGranted }

    /// How often the microphone was given back.
    var released: Int { lock.withLock { ends } }

    func isAllowed() async throws -> Bool { isGranted }
    func listen() -> AsyncThrowingStream<HeardWords, any Error> {
        AsyncThrowingStream { continuation in
            continuation.onTermination = { [self] _ in lock.withLock { ends += 1 } }
            lock.withLock { output = continuation }
            continuation.yield(HeardWords(text: ""))
        }
    }
    func finish() {}
    func say(_ text: String) { _ = lock.withLock { output }?.yield(HeardWords(text: text)) }
    func end(_ error: (any Error)? = nil) { lock.withLock { output }?.finish(throwing: error) }
}

@MainActor
struct DictationTests {
    private let speech = FakeSpeech()
    private let composer: Composer
    private let server: ScriptedServer.Script

    init() throws {
        let (client, server) = try ScriptedServer.start()
        self.server = server
        composer = Composer(client: client, images: AttachmentImages(client: client))
    }

    private func listening(silence: Duration = .seconds(60)) async throws -> Dictation {
        let dictation = Dictation(source: speech, silence: silence, finishLimit: .milliseconds(30))
        dictation.start(in: composer)
        try await wait("It listens") { dictation.state == .listening }
        return dictation
    }

    @Test func wordsComeAfterWhatIsTyped() async throws {
        composer.text = "My legs"
        let dictation = try await listening()
        speech.say("our")
        speech.say("are tired")
        try await wait("They are written") { composer.text == "My legs are tired" }
        dictation.finish()
        #expect(dictation.state == .finishing)
        speech.say("are tired today")
        try await wait("The last word still counts") { composer.text == "My legs are tired today" }
        try await wait("It ends") { dictation.state == .idle && speech.released == 1 }
    }

    @Test func typingAndSendingEndItAndNothingIsOverwritten() async throws {
        let dictation = try await listening()
        speech.say("hello")
        try await wait("It is written") { composer.text == "hello" }
        _ = composer.takeMessage()
        dictation.textChanged()
        #expect(dictation.state == .idle)
        speech.say("hello there")
        try await wait("The microphone is free") { speech.released == 1 }
        #expect(composer.text.isEmpty)
    }

    @Test func silenceEndsIt() async throws {
        let dictation = try await listening(silence: .milliseconds(20))
        try await wait("It ends") { dictation.state == .idle && speech.released == 1 }
        #expect(dictation.problem == nil)
    }

    @Test func aFailureSaysSoAndKeepsTheWords() async throws {
        let dictation = try await listening()
        speech.say("hello")
        speech.end(URLError(.notConnectedToInternet))
        try await wait("It ends") { dictation.state == .idle }
        #expect(dictation.problem != nil)
        #expect(composer.text == "hello")
    }

    @Test func withoutPermissionItExplains() async throws {
        let dictation = Dictation(source: FakeSpeech(isGranted: false))
        dictation.start(in: composer)
        try await wait("It explains") { dictation.isDenied }
        #expect(dictation.state == .idle)
    }

    @Test func aPhotoFromTheCameraIsMadeSmallAndUploaded() async throws {
        server["POST attachments"] = .json(
            201,
            #"{"attachment":{"id":"p","kind":"image","bytes":9,"name":"photo.jpg","mediaType":"image/jpeg","width":1600,"height":1200}}"#)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let photo = UIGraphicsImageRenderer(size: CGSize(width: 4000, height: 3000), format: format).image {
            UIColor.orange.setFill()
            $0.fill(CGRect(x: 0, y: 0, width: 4000, height: 3000))
        }
        composer.add(photo: photo)
        #expect(!composer.canSend)
        try await wait("It is uploaded") { composer.canSend }
        #expect(composer.attachments.first?.preview != nil)
        #expect(composer.takeMessage().attachments.map(\.id) == ["p"])
    }
}
