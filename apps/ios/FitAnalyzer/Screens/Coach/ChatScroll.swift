import Observation
import SwiftUI
import UIKit

/// Keeps a chat where its reader is: at the end while they are there, and at
/// the message they look at when older ones are put in front. SwiftUI's own
/// scroll anchors cannot tell the two apart on iOS 17, so this works on the
/// `UIScrollView` underneath.
@MainActor @Observable
final class ChatScroll {
    private(set) var isAtEnd = true

    @ObservationIgnored var onNearStart: () -> Void = {}
    @ObservationIgnored private weak var scrollView: UIScrollView?
    @ObservationIgnored private var observations: [NSKeyValueObservation] = []
    /// Older messages were put in but not laid out yet; what they add goes
    /// above the reader.
    @ObservationIgnored private var growsAtStart = false
    @ObservationIgnored private var hasPosition = false
    /// Whether a reply is being written.
    @ObservationIgnored private var isFollowing = false
    /// A new layout takes a few frames to find its height.
    @ObservationIgnored private var settlesUntil = Date.distantPast

    private static let endThreshold: CGFloat = 80
    private static let startThreshold: CGFloat = 200

    /// To be called right before older messages are put in front.
    func willGrowAtStart() { growsAtStart = true }

    /// Stays with the end of a reply for as long as it grows. At other times
    /// only the reader makes the chat grow, by opening a card, and what they
    /// opened has to stay where it is.
    func follow(_ isFollowing: Bool) {
        self.isFollowing = isFollowing
        settle()
    }

    private func settle() { settlesUntil = .now + 1 }

    func scrollToEnd(animated: Bool = false) {
        isAtEnd = true
        settle()
        guard let scrollView else { return }
        scrollView.setContentOffset(CGPoint(x: 0, y: endOffset(scrollView)), animated: animated)
    }

    /// The room for the messages changed, by the keyboard or the composer.
    func roomChanged() {
        guard isAtEnd else { return }
        // The scroll view learns its new insets with the next layout.
        DispatchQueue.main.async { [self] in if isAtEnd { scrollToEnd() } }
    }

    fileprivate func attach(_ scrollView: UIScrollView) {
        guard scrollView !== self.scrollView else { return }
        self.scrollView = scrollView
        hasPosition = false
        settle()
        observations = [
            scrollView.observe(\.contentSize, options: [.old, .new]) { [weak self] _, change in
                let grown = (change.newValue?.height ?? 0) - (change.oldValue?.height ?? 0)
                MainActor.assumeIsolated { self?.contentChanged(by: grown) }
            },
            scrollView.observe(\.contentOffset) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.moved() }
            },
        ]
        contentChanged(by: 0)
    }

    private func contentChanged(by grown: CGFloat) {
        guard let scrollView, scrollView.contentSize.height > 0 else { return }
        if growsAtStart, hasPosition {
            guard grown != 0 else { return }
            growsAtStart = false
            scrollView.contentOffset.y += grown
        } else if isAtEnd {
            if isFollowing || Date.now < settlesUntil {
                scrollView.contentOffset.y = endOffset(scrollView)
            } else if grown != 0 {
                isAtEnd = isNearEnd(scrollView)
            }
        }
        hasPosition = true
    }

    private func moved() {
        // Until the older messages have their place the reader only seems to be
        // at the start.
        guard let scrollView, hasPosition, !growsAtStart else { return }
        // Only the reader leaves the end, not a layout that is still settling.
        let isNearEnd = isNearEnd(scrollView)
        if isNearEnd != isAtEnd, isNearEnd || scrollView.isTracking || scrollView.isDecelerating {
            isAtEnd = isNearEnd
        }
        if scrollView.contentOffset.y + scrollView.adjustedContentInset.top < Self.startThreshold,
            !isAtEnd || scrollView.contentSize.height < scrollView.bounds.height
        {
            onNearStart()
        }
    }

    private func isNearEnd(_ scrollView: UIScrollView) -> Bool {
        endOffset(scrollView) - scrollView.contentOffset.y < Self.endThreshold
    }

    private func endOffset(_ scrollView: UIScrollView) -> CGFloat {
        let insets = scrollView.adjustedContentInset
        return max(-insets.top, scrollView.contentSize.height + insets.bottom - scrollView.bounds.height)
    }
}

/// Goes into the content of the scroll view that `scroll` looks after.
struct ChatScrollProbe: UIViewRepresentable {
    let scroll: ChatScroll

    func makeUIView(context: Context) -> Probe {
        let view = Probe()
        view.scroll = scroll
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        return view
    }

    func updateUIView(_ view: Probe, context: Context) {}

    final class Probe: UIView {
        var scroll: ChatScroll?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            var view = superview
            while let current = view, !(current is UIScrollView) { view = current.superview }
            if let scrollView = view as? UIScrollView { scroll?.attach(scrollView) }
        }
    }
}
