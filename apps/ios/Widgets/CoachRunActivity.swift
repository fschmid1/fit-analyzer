import ActivityKit
import SwiftUI
import WidgetKit

struct CoachRunActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CoachRunAttributes.self) { context in
            LockScreenView(run: RunStatus(context), attributes: context.attributes)
                .padding(16)
                .activityBackgroundTint(nil)
                .widgetURL(context.attributes.url)
        } dynamicIsland: { context in
            let run = RunStatus(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: run.icon).font(.title2).foregroundStyle(run.color).padding(.leading, 4)
                        .accessibilityHidden(true)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if run.isLive { RunClock(startedAt: context.attributes.startedAt).font(.title3) }
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(run.headline).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 2) {
                        Text(run.detail).font(.subheadline)
                        Text(context.attributes.title).font(.caption).foregroundStyle(.secondary).privacySensitive()
                    }
                    .lineLimit(1)
                }
            } compactLeading: {
                Image(systemName: run.icon).foregroundStyle(run.color).accessibilityLabel(run.headline)
            } compactTrailing: {
                if run.isLive {
                    RunClock(startedAt: context.attributes.startedAt).font(.caption).frame(maxWidth: 44)
                } else {
                    Image(systemName: run.badge).foregroundStyle(run.color).accessibilityLabel(run.detail)
                }
            } minimal: {
                Image(systemName: run.isLive ? run.icon : run.badge).foregroundStyle(run.color)
                    .accessibilityLabel(run.headline)
            }
            .widgetURL(context.attributes.url)
            .keylineTint(run.color)
        }
    }
}

/// What to say about a run.
private struct RunStatus {
    let headline: String
    let detail: String
    let icon: String
    /// Stands for the state where there is no room for words.
    let badge: String
    let color: Color
    /// Whether what is shown is up to date and still going on.
    let isLive: Bool

    init(_ context: ActivityViewContext<CoachRunAttributes>) {
        let isReply = if case .reply = context.attributes.subject { true } else { false }
        isLive = context.state.phase == .running && !context.isStale
        switch context.state.phase {
        // The app was suspended, so nobody knows how far the coach is.
        case .running where context.isStale:
            headline = isReply ? "Your coach got to work" : "Ride analysis started"
            detail = "Open the app to see the result"
            badge = "arrow.up.forward.app"
            color = .secondary
        case .running:
            headline = isReply ? "Your coach is replying" : "Analyzing your ride"
            detail = context.state.step
            badge = "ellipsis"
            color = .coach
        case .done:
            headline = isReply ? "Your coach replied" : "Ride analysis ready"
            detail = isReply ? "Tap to read the reply" : "Tap to read the analysis"
            badge = "checkmark.circle.fill"
            color = .good
        case .failed:
            headline = isReply ? "No reply from your coach" : "Ride analysis failed"
            detail = "Tap to try again in the app"
            badge = "exclamationmark.triangle.fill"
            color = .orange
        }
        icon = isReply ? "bubble.left.and.text.bubble.right" : "waveform.path.ecg"
    }
}

private struct LockScreenView: View {
    let run: RunStatus
    let attributes: CoachRunAttributes

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: run.isLive ? run.icon : run.badge).font(.title2).foregroundStyle(run.color)
                .frame(minWidth: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(run.headline).font(.headline)
                Text(run.detail).font(.subheadline)
                Text(attributes.title).font(.caption).foregroundStyle(.secondary).privacySensitive()
            }
            .lineLimit(1).minimumScaleFactor(0.8)
            Spacer(minLength: 0)
            if run.isLive { RunClock(startedAt: attributes.startedAt).font(.title3).frame(maxWidth: 64) }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Counts by itself, also while the app is suspended.
private struct RunClock: View {
    let startedAt: Date

    var body: some View {
        Text(timerInterval: startedAt...startedAt + CoachRunAttributes.longestRun, countsDown: false)
            .monospacedDigit()
            .multilineTextAlignment(.trailing)
    }
}
