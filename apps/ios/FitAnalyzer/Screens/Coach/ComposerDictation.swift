import FitCore
import Observation
import SwiftUI

/// Writes what the athlete says at the end of the composer's text. It never
/// sends: that stays a tap of its own.
@MainActor @Observable
final class Dictation {
    enum State: Equatable {
        case idle, starting, listening
        /// The microphone is off; the last words are still on their way.
        case finishing
    }

    private(set) var state = State.idle
    /// Why it ended.
    var problem: String?
    /// The microphone or speech recognition is switched off in Settings.
    var isDenied = false

    @ObservationIgnored private let source: any SpeechSource
    @ObservationIgnored private let silence: Duration
    @ObservationIgnored private let finishLimit: Duration
    @ObservationIgnored private var run: Task<Void, Never>?
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private weak var composer: Composer?
    /// What this has written last. Any other text comes from someone else.
    @ObservationIgnored private var written = ""

    /// The parameters are for tests.
    init(
        source: any SpeechSource = SystemSpeech(), silence: Duration = .seconds(6),
        finishLimit: Duration = .milliseconds(1500)
    ) {
        self.source = source
        self.silence = silence
        self.finishLimit = finishLimit
    }

    func start(in composer: Composer) {
        guard state == .idle else { return }
        state = .starting
        self.composer = composer
        run = Task {
            do {
                guard try await source.isAllowed() else {
                    guard !Task.isCancelled else { return }
                    isDenied = true
                    return end()
                }
                // While iOS asked, the screen may have gone.
                try Task.checkCancellation()
                var text = DictatedText(after: composer.text)
                written = composer.text
                for try await words in source.listen() {
                    guard !Task.isCancelled else { return }
                    guard composer.text == written else { return end() }
                    if state == .starting { state = .listening }
                    let before = text
                    text.hear(words.text, endsUtterance: words.endsUtterance)
                    guard text != before || timer == nil else { continue }
                    if composer.text != text.text {
                        written = text.text
                        composer.text = written
                    }
                    if state == .listening { finish(after: silence) }
                }
            } catch {
                if !Task.isCancelled, !(error is CancellationError) { problem = error.localizedDescription }
            }
            if !Task.isCancelled { end() }
        }
    }

    /// Turns the microphone off and waits a moment for the last words.
    func finish() {
        switch state {
        case .idle, .finishing: return
        case .starting: stop()
        case .listening:
            state = .finishing
            source.finish()
            timer?.cancel()
            timer = Task {
                try? await Task.sleep(for: finishLimit)
                if !Task.isCancelled { stop() }
            }
        }
    }

    /// Ends at once. What was heard so far stays in the composer.
    func stop() {
        guard state != .idle else { return }
        run?.cancel()
        end()
    }

    /// Typing, sending and a message that comes back all end the dictation, or
    /// the next words would overwrite them.
    func textChanged() {
        if state == .listening || state == .finishing, composer?.text != written { stop() }
    }

    private func end() {
        timer?.cancel()
        timer = nil
        run = nil
        state = .idle
    }

    private func finish(after silence: Duration) {
        timer?.cancel()
        timer = Task {
            try? await Task.sleep(for: silence)
            if !Task.isCancelled { finish() }
        }
    }
}

struct DictationButton: View {
    @Bindable var dictation: Dictation
    let composer: Composer

    var body: some View {
        Button {
            if dictation.state == .idle { dictation.start(in: composer) } else { dictation.finish() }
        } label: {
            Image(systemName: isOn ? "mic.fill" : "mic")
                .font(.body.weight(.medium))
                .symbolEffect(.pulse, isActive: dictation.state == .listening)
                .foregroundStyle(isOn ? Color.white : .accentColor)
                .frame(width: 34, height: 34)
                .background(isOn ? Color.red : .clear, in: .circle)
                .frame(width: 44, height: 44)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        // Larger, it would leave the model no room.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .disabled(dictation.state == .finishing)
        .accessibilityLabel(isOn ? "Stop dictation" : "Dictate")
        .problemAlert("Dictation ended", $dictation.problem)
        .settingsAlert(
            "Dictation is not allowed", isPresented: $dictation.isDenied,
            message: "Allow the microphone and speech recognition for FIT Analyzer in Settings to dictate messages.")
    }

    private var isOn: Bool { dictation.state != .idle }
}
