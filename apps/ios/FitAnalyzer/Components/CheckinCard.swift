import FitAPI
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
