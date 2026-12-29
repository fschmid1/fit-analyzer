import FitAPI
import Observation

/// Parts of a ride the coach pointed out, for the chart of that ride. They last
/// as long as the app runs.
@MainActor @Observable
final class ChartHighlights {
    private var all: [ChartHighlight] = []

    /// A coach run replays its tool calls to whoever attaches, so a highlight
    /// that is already there is ignored.
    func add(_ highlight: ChartHighlight) {
        let isKnown = all.contains {
            $0.activityId == highlight.activityId && $0.startSeconds == highlight.startSeconds
                && $0.endSeconds == highlight.endSeconds && $0.label == highlight.label
        }
        if !isKnown { all.append(highlight) }
    }

    func highlights(of activityId: String) -> [ChartHighlight] { all.filter { $0.activityId == activityId } }

    func reset() { all = [] }
}
