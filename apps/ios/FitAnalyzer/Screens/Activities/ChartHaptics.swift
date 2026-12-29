import FitCore
import QuartzCore
import UIKit

/// What a finger feels in the ride chart. The generators are prepared when a
/// drag begins, so that a tick comes without a delay.
@MainActor
final class ChartHaptics {
    private let step = UISelectionFeedbackGenerator()
    private let edge = UIImpactFeedbackGenerator(style: .rigid)
    private var lastStep = 0.0

    func prepare() {
        step.prepare()
        edge.prepare()
    }

    /// The start or the end of a selection.
    func mark() { edge.impactOccurred() }

    func play(_ tick: ScrubTick?) {
        switch tick {
        case nil: return
        case .edge: edge.impactOccurred()
        case .step:
            // A quick swipe would only buzz.
            let now = CACurrentMediaTime()
            guard now - lastStep > 0.04 else { return }
            lastStep = now
            step.selectionChanged()
        }
        prepare()
    }
}
