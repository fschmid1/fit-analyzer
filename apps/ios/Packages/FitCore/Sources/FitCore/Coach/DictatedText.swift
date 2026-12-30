import Foundation

/// Dictation at the end of what is already written. The recogniser corrects
/// its last words all the time; what was there before is never touched.
public struct DictatedText: Equatable, Sendable {
    private let base: String
    /// Finished utterances.
    private var said = ""
    /// The utterance being spoken.
    private var current = ""

    public init(after base: String) { self.base = base }

    public var isEmpty: Bool { said.isEmpty && current.isEmpty }

    public var text: String { Self.join(Self.join(base, said), current) }

    /// - Parameters:
    ///   - transcript: Everything the recogniser reports by now.
    ///   - endsUtterance: The recogniser is done with these words. On some iOS
    ///     versions its next report starts with an empty text, on others it
    ///     repeats them.
    public mutating func hear(_ transcript: String, endsUtterance: Bool = false) {
        let transcript = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        // An empty report at the end says nothing about the words before it.
        if !transcript.isEmpty {
            if !said.isEmpty, Self.words(transcript).starts(with: Self.words(said)) { said = "" }
            current = transcript
        }
        if endsUtterance {
            said = Self.join(said, current)
            current = ""
        }
    }

    private static func join(_ first: String, _ second: String) -> String {
        if first.isEmpty || second.isEmpty { return first + second }
        return first.last?.isWhitespace == true ? first + second : "\(first) \(second)"
    }

    /// Without case and punctuation, which are corrected later than the words.
    private static func words(_ text: String) -> [String] {
        text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }
}
