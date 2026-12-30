import AVFoundation
@preconcurrency import Speech

/// Listens and tells what it hears. A test has one of its own.
protocol SpeechSource: Sendable {
    /// Asks the first time.
    func isAllowed() async throws -> Bool
    /// Listens until `finish`, an interruption, or nobody reads the stream any
    /// more. The first report comes when the microphone is on.
    func listen() -> AsyncThrowingStream<HeardWords, any Error>
    /// Stops listening; the stream still delivers the last words.
    func finish()
}

struct HeardWords: Sendable {
    var text: String
    var endsUtterance = false
}

/// The microphone and speech recognition of iOS. On the phone itself where iOS
/// can do that for the language.
///
/// Everything happens on one queue, because switching the audio session blocks
/// for a moment and because starting must not overtake the last stop.
final class SystemSpeech: SpeechSource, @unchecked Sendable {
    private let queue = DispatchQueue(label: "app.fitanalyzer.ios.dictation", qos: .userInitiated)
    private var current: Listening?

    struct Problem: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    func isAllowed() async throws -> Bool {
        let speech = await withCheckedContinuation { continuation in
            // Called on some other queue.
            SFSpeechRecognizer.requestAuthorization { @Sendable in continuation.resume(returning: $0) }
        }
        if speech == .restricted { throw Problem("Speech recognition is restricted on this phone.") }
        guard speech == .authorized else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }

    func listen() -> AsyncThrowingStream<HeardWords, any Error> {
        AsyncThrowingStream { continuation in
            let listening = Listening(queue: queue, output: continuation)
            continuation.onTermination = { [queue] _ in queue.async { listening.close() } }
            queue.async { [self] in
                current?.close()
                current = listening
                listening.open()
            }
        }
    }

    func finish() { queue.async { [self] in current?.endAudio() } }

    /// One dictation. Used on the queue only.
    private final class Listening: @unchecked Sendable {
        private let queue: DispatchQueue
        private let output: AsyncThrowingStream<HeardWords, any Error>.Continuation
        private let engine = AVAudioEngine()
        private let request = SFSpeechAudioBufferRecognitionRequest()
        private var recognizer: SFSpeechRecognizer?
        private var task: SFSpeechRecognitionTask?
        private var observers: [any NSObjectProtocol] = []
        private var isSessionActive = false
        private var hasTap = false
        private var isClosed = false
        private var hasHeard = false

        init(queue: DispatchQueue, output: AsyncThrowingStream<HeardWords, any Error>.Continuation) {
            self.queue = queue
            self.output = output
        }

        func open() {
            guard !isClosed else { return }
            do {
                try start()
                output.yield(HeardWords(text: ""))
            } catch {
                output.finish(throwing: error)
                close()
            }
        }

        private func start() throws {
            // Not the app's own language, which is always English.
            let recognizer = Locale.preferredLanguages.lazy
                .compactMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) }.first
            guard let recognizer else { throw Problem("iOS cannot recognize speech in your language.") }
            guard recognizer.isAvailable else {
                throw Problem("Speech recognition is not available right now. Check your connection and try again.")
            }
            self.recognizer = recognizer
            request.shouldReportPartialResults = true
            request.addsPunctuation = true
            request.taskHint = .dictation
            request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition

            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .allowBluetoothHFP)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            isSessionActive = true

            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { throw Problem("No microphone was found.") }
            // Runs on the audio thread.
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { @Sendable [request] buffer, _ in
                request.append(buffer)
            }
            hasTap = true
            observe()
            engine.prepare()
            try engine.start()
            task = recognizer.recognitionTask(with: request) { @Sendable [weak self] result, error in
                let words = result.map {
                    HeardWords(
                        text: $0.bestTranscription.formattedString,
                        endsUtterance: $0.isFinal || $0.speechRecognitionMetadata != nil)
                }
                let isFinal = result?.isFinal ?? false
                guard let self else { return }
                queue.async { self.heard(words, isFinal: isFinal, error) }
            }
        }

        private func heard(_ words: HeardWords?, isFinal: Bool, _ error: (any Error)?) {
            guard !isClosed else { return }
            if let words {
                if !words.text.isEmpty { hasHeard = true }
                output.yield(words)
            }
            if let error, !Self.isSilence(error) {
                output.finish(throwing: error)
                close()
            } else if isFinal || error != nil {
                output.finish()
                close()
            }
        }

        /// "No speech detected", which is no failure.
        private static func isSilence(_ error: any Error) -> Bool {
            let error = error as NSError
            return error.domain == "kAFAssistantErrorDomain" && error.code == 1110
        }

        /// A call, an alarm or headphones coming off end the dictation.
        private func observe() {
            let center = NotificationCenter.default
            let names = [
                AVAudioSession.interruptionNotification, AVAudioSession.mediaServicesWereResetNotification,
                .AVAudioEngineConfigurationChange,
            ]
            observers = names.map { name in
                // Any engine but this one is none of its business.
                let object = name == .AVAudioEngineConfigurationChange ? engine : nil
                return center.addObserver(forName: name, object: object, queue: nil) { @Sendable [weak self] _ in
                    guard let self else { return }
                    queue.async { self.endAudio() }
                }
            }
        }

        func endAudio() {
            guard !isClosed else { return }
            stopMicrophone()
            request.endAudio()
            // Without a word there is no last result to wait for.
            if !hasHeard {
                output.finish()
                close()
            }
        }

        func close() {
            guard !isClosed else { return }
            isClosed = true
            stopMicrophone()
            request.endAudio()
            task?.cancel()
            task = nil
        }

        /// Also hands the sound back, so that music goes on.
        private func stopMicrophone() {
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            if engine.isRunning { engine.stop() }
            if hasTap { engine.inputNode.removeTap(onBus: 0) }
            hasTap = false
            guard isSessionActive else { return }
            isSessionActive = false
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
}
