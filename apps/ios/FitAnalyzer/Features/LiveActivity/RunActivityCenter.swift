import ActivityKit
import Foundation
import OSLog

private let logger = Logger(subsystem: "app.fitanalyzer.ios", category: "live-activity")

/// A coach run that has a Live Activity.
struct ShownRun: Identifiable {
    let id: String
    let attributes: CoachRunAttributes
    let state: CoachRunAttributes.ContentState
    /// It has left the Dynamic Island.
    var isOver = false
}

/// The Live Activities there are. Behind a protocol, because tests cannot
/// start any.
@MainActor
protocol RunActivityCenter {
    /// Whether the athlete allows them.
    var isEnabled: Bool { get }
    /// Also those of earlier launches and finished ones still on the Lock Screen.
    var shown: [ShownRun] { get }
    /// Only works while the app is in front. Answers with the id.
    func start(_ attributes: CoachRunAttributes, _ state: CoachRunAttributes.ContentState, staleAt: Date) -> String?
    func update(_ id: String, _ state: CoachRunAttributes.ContentState, staleAt: Date) async
    /// Shows how a run ended, and lights up the phone for it.
    func announce(_ id: String, _ state: CoachRunAttributes.ContentState, title: String, text: String) async
    /// Leaves the Dynamic Island. With a state the activity stays on the Lock
    /// Screen for some hours, without one it is gone at once.
    func end(_ id: String, _ state: CoachRunAttributes.ContentState?) async
}

struct SystemRunActivities: RunActivityCenter {
    private typealias Run = Activity<CoachRunAttributes>

    var isEnabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    var shown: [ShownRun] {
        Run.activities.filter { $0.activityState != .dismissed }.map {
            ShownRun(
                id: $0.id, attributes: $0.attributes, state: $0.content.state, isOver: $0.activityState == .ended)
        }
    }

    func start(_ attributes: CoachRunAttributes, _ state: CoachRunAttributes.ContentState, staleAt: Date) -> String? {
        do {
            return try Run.request(attributes: attributes, content: ActivityContent(state: state, staleDate: staleAt)).id
        } catch {
            logger.error("No Live Activity: \(error)")
            return nil
        }
    }

    func update(_ id: String, _ state: CoachRunAttributes.ContentState, staleAt: Date) async {
        await Self.update(id, ActivityContent(state: state, staleDate: staleAt), nil)
    }

    func announce(_ id: String, _ state: CoachRunAttributes.ContentState, title: String, text: String) async {
        await Self.update(
            id, ActivityContent(state: state, staleDate: nil),
            AlertConfiguration(title: "\(title)", body: "\(text)", sound: .default))
    }

    func end(_ id: String, _ state: CoachRunAttributes.ContentState?) async {
        await Self.end(id, state.map { ActivityContent(state: $0, staleDate: nil) })
    }

    // Not on the main actor: an `Activity` may not be sent from one to another.

    nonisolated private static func update(
        _ id: String, _ content: ActivityContent<CoachRunAttributes.ContentState>, _ alert: AlertConfiguration?
    ) async {
        await find(id)?.update(content, alertConfiguration: alert)
    }

    nonisolated private static func end(
        _ id: String, _ content: ActivityContent<CoachRunAttributes.ContentState>?
    ) async {
        await find(id)?.end(content, dismissalPolicy: content == nil ? .immediate : .default)
    }

    nonisolated private static func find(_ id: String) -> Run? { Run.activities.first { $0.id == id } }
}
