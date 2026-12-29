import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// The gestures of a chart inside a page that scrolls: a horizontal drag, a tap
/// and a pinch. UIKit's recognizers, because only they can leave a vertical
/// drag to the page before anything has moved.
struct ChartGestures: UIViewRepresentable {
    enum Phase { case began, changed, ended }

    /// Positions are parts of the width.
    var onDrag: (Phase, Double) -> Void
    var onTap: (Double) -> Void = { _ in }
    /// The scale since the pinch began and where its middle is.
    var onPinch: ((Phase, _ scale: Double, _ fraction: Double) -> Void)?

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        let coordinator = context.coordinator
        coordinator.pan.addTarget(coordinator, action: #selector(Coordinator.panned))
        coordinator.pan.maximumNumberOfTouches = 1
        coordinator.pinch.addTarget(coordinator, action: #selector(Coordinator.pinched))
        coordinator.pinch.isEnabled = onPinch != nil
        let tap = UITapGestureRecognizer(target: coordinator, action: #selector(Coordinator.tapped))
        for recognizer in [coordinator.pan, coordinator.pinch, tap] {
            recognizer.delegate = coordinator
            view.addGestureRecognizer(recognizer)
        }
        return view
    }

    func updateUIView(_ view: UIView, context: Context) { context.coordinator.gestures = self }

    @MainActor final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var gestures: ChartGestures
        let pan = UIPanGestureRecognizer()
        let pinch = TwoFingerRecognizer()

        init(_ gestures: ChartGestures) { self.gestures = gestures }

        private func fraction(_ recognizer: UIGestureRecognizer) -> Double {
            guard let view = recognizer.view, view.bounds.width > 0 else { return 0 }
            return min(1, max(0, recognizer.location(in: view).x / view.bounds.width))
        }

        @objc func panned() {
            guard let phase = Phase(pan.state) else { return }
            // Where the finger went down, not where the drag was recognized.
            let moved = pan.view.map { pan.translation(in: $0).x / max(1, $0.bounds.width) } ?? 0
            gestures.onDrag(phase, phase == .began ? min(1, max(0, fraction(pan) - moved)) : fraction(pan))
        }

        @objc func pinched() {
            guard let phase = Phase(pinch.state) else { return }
            gestures.onPinch?(phase, pinch.scale, fraction(pinch))
        }

        @objc func tapped(_ recognizer: UITapGestureRecognizer) { gestures.onTap(fraction(recognizer)) }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard recognizer === pan else { return true }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.x) > abs(velocity.y)
        }

        /// The page and the swipe back wait until it is clear that the drag is
        /// not horizontal and has one finger, which is after a few points.
        func gestureRecognizer(
            _ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer
        ) -> Bool {
            (recognizer === pan || recognizer === pinch) && other is UIPanGestureRecognizer
                && !(other is UIScreenEdgePanGestureRecognizer)
        }
    }
}

/// A pinch that begins with the second finger. UIKit's own waits until the
/// fingers have moved apart, and by then the page scrolls.
final class TwoFingerRecognizer: UIGestureRecognizer {
    private(set) var scale = 1.0
    private var fingers: [UITouch] = []
    private var start = CGPoint.zero
    private var startDistance = 1.0

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches {
            if fingers.count < 2 { fingers.append(touch) } else { ignore(touch, for: event) }
        }
        if fingers.count == 1 { start = fingers[0].location(in: view) }
        guard fingers.count == 2, state == .possible else { return }
        startDistance = distance
        state = .began
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        if fingers.count == 2 {
            scale = distance / startDistance
            state = .changed
        } else if state == .possible, let finger = fingers.first {
            // One finger that moves wants something else.
            let now = finger.location(in: view)
            if hypot(now.x - start.x, now.y - start.y) > 6 { state = .failed }
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        state = state == .possible ? .failed : .ended
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = state == .possible ? .failed : .cancelled
    }

    override func reset() {
        fingers = []
        scale = 1
    }

    /// Fingers that touch each other would make the scale jump.
    private var distance: Double {
        let (a, b) = (fingers[0].location(in: view), fingers[1].location(in: view))
        return max(24, hypot(a.x - b.x, a.y - b.y))
    }
}

extension ChartGestures.Phase {
    fileprivate init?(_ state: UIGestureRecognizer.State) {
        switch state {
        case .began: self = .began
        case .changed: self = .changed
        case .ended, .cancelled, .failed: self = .ended
        default: return nil
        }
    }
}
