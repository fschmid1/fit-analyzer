import FitAPI
import Foundation

/// The block the app manages in a ride's Strava description, as the athlete
/// reads it: without the marker lines that let the server find it again.
public func displayedDescriptionBlock(_ text: String) -> String {
    func isBlank(_ line: String) -> Bool { line.allSatisfy(\.isWhitespace) }
    var lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n").filter {
        !["[fit-analyzer]", "[/fit-analyzer]"].contains($0.trimmingCharacters(in: .whitespacesAndNewlines))
    }
    while let first = lines.first, isBlank(first) { lines.removeFirst() }
    while let last = lines.last, isBlank(last) { lines.removeLast() }
    return lines.joined(separator: "\n")
}

/// What the athlete reads after publishing or removing the block.
public struct StravaDescriptionOutcome: Hashable, Sendable {
    public enum Tone: Sendable { case success, info, error }

    public let tone: Tone
    public let message: String
    /// The block on Strava is not ours any more; offer to replace it anyway.
    public var needsForce = false

    public init(tone: Tone, message: String, needsForce: Bool = false) {
        self.tone = tone
        self.message = message
        self.needsForce = needsForce
    }

    public init(_ result: StravaDescriptionPublishResponse) {
        switch result.status {
        case .published: self.init(tone: .success, message: "Strava description updated.")
        case .removed: self.init(tone: .success, message: "Block removed from Strava.")
        case .unchanged: self.init(tone: .info, message: "Strava already has this description.")
        case .athleteEdited:
            self.init(
                tone: .info, message: "You changed this block on Strava. Replace it with the generated version?",
                needsForce: true)
        case .scopeMissing:
            self.init(tone: .error, message: "Strava has not granted write access. Reconnect to continue.")
        case .notConnected: self.init(tone: .error, message: "Strava is not connected.")
        case .notLinked:
            self.init(tone: .error, message: "No matching Strava activity was found for this ride.")
        case .notFound: self.init(tone: .error, message: "Strava no longer has this activity.")
        case .tooLong: self.init(tone: .error, message: "The description would be too long for Strava.")
        case .blockIncomplete:
            self.init(tone: .error, message: "The managed block is malformed. Fix it on Strava first.")
        default: self.init(tone: .error, message: result.error ?? "Strava rejected the update. Try again.")
        }
    }
}
