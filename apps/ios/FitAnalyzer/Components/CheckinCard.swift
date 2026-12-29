import FitAPI
import FitCore
import SwiftUI

extension CheckinKind {
    var label: String {
        switch self {
        case .rideDebrief: "Ride debrief"
        case .readiness: "Readiness"
        case .missedWorkout: "Missed workout"
        default: "Check-in"
        }
    }

    var icon: String {
        switch self {
        case .rideDebrief: "bicycle"
        case .readiness: "heart.text.square"
        case .missedWorkout: "calendar.badge.exclamationmark"
        default: "bubble.left"
        }
    }

    var color: Color {
        switch self {
        case .rideDebrief: Color(uiColor: ChartColor.blue)
        case .readiness: Color(uiColor: ChartColor.magenta)
        case .missedWorkout: Color(uiColor: ChartColor.yellow)
        default: .secondary
        }
    }
}

struct CheckinIcon: View {
    let kind: CheckinKind
    @ScaledMetric private var size = 32.0

    var body: some View {
        Image(systemName: kind.icon)
            .foregroundStyle(kind.color)
            .frame(width: size, height: size)
            .background(kind.color.opacity(0.15), in: .rect(cornerRadius: 8))
            .accessibilityHidden(true)
    }
}

/// What the coach wrote in a check-in, with the tools it used.
struct CheckinBody: View {
    let checkin: CoachCheckin

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ToolCallCards(calls: checkin.toolCalls)
            MarkdownText(markdown: checkin.body)
        }
    }
}

/// A check-in on the screen of what it is about, such as the plan.
struct InlineCheckin: View {
    let checkin: CoachCheckin
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                CheckinIcon(kind: checkin.kind)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Coach check-in").font(.caption).foregroundStyle(.secondary)
                    Text(checkin.title).font(.headline)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            CheckinBody(checkin: checkin)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 20) { buttons }.fixedSize()
                VStack(alignment: .leading, spacing: 0) { buttons }
            }
        }
    }

    // Borderless, or a list row would press both at once.
    @ViewBuilder private var buttons: some View {
        Button("Discuss with coach", systemImage: "bubble.left.and.text.bubble.right") {
            app.router.discuss(checkin.discussionDraft)
        }
        .frame(minHeight: 44)
        .buttonStyle(.borderless)
        Button("Open in inbox", systemImage: "tray") { app.router.open(.checkin(checkin.id)) }
            .frame(minHeight: 44)
            .buttonStyle(.borderless)
    }
}
