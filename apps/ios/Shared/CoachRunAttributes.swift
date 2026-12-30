import ActivityKit
import Foundation

/// A coach run as a Live Activity.
struct CoachRunAttributes: ActivityAttributes {
    enum Subject: Codable, Hashable {
        /// A reply in a chat, to the message `question`.
        case reply(thread: String, question: String)
        case analysis(ride: String)
    }

    struct ContentState: Codable, Hashable {
        enum Phase: Codable, Hashable {
            case running, done, failed
        }
        var phase = Phase.running
        /// What the coach is doing now.
        var step = ""
    }

    let subject: Subject
    /// The chat's name or the day of the ride.
    let title: String
    let startedAt: Date

    /// The server stops any run after this long.
    static let longestRun: TimeInterval = 15 * 60

    var url: URL {
        switch subject {
        case .reply(let thread, _): WidgetLink.url("coach/\(thread)")
        case .analysis(let ride): WidgetLink.url("activity/\(ride)")
        }
    }
}
