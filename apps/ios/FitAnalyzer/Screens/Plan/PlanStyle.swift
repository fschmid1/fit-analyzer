import FitAPI
import FitCore
import SwiftUI

extension PlannedSport {
    var label: String {
        switch self {
        case .ride: "Ride"
        case .virtualRide: "Virtual ride"
        case .weightTraining: "Strength"
        case .rowing: "Row"
        case .crossfit: "CrossFit"
        default: rawValue
        }
    }

    var icon: String {
        switch self {
        case .ride: "figure.outdoor.cycle"
        case .virtualRide: "figure.indoor.cycle"
        case .weightTraining: "dumbbell"
        case .run: "figure.run"
        case .swim: "figure.pool.swim"
        case .rowing: "figure.rower"
        case .yoga: "figure.yoga"
        case .walk: "figure.walk"
        case .hike: "figure.hiking"
        case .crossfit: "figure.cross.training"
        default: "figure.mixed.cardio"
        }
    }

    var color: Color {
        switch self {
        case .weightTraining, .crossfit: Color(uiColor: ChartColor.yellow)
        case .run, .walk, .hike: Color(uiColor: ChartColor.green)
        case .swim, .rowing: Color(uiColor: ChartColor.aqua)
        case .yoga: Color(uiColor: ChartColor.magenta)
        default: Color(uiColor: ChartColor.blue)
        }
    }
}

extension WorkoutStepKind {
    /// Warm-up and cool-down share a colour: they are never next to each other,
    /// and three colours stay apart for everyone.
    var color: Color {
        switch self {
        case .warmup, .cooldown: Color(uiColor: ChartColor.orange)
        case .recovery: Color(uiColor: ChartColor.aqua)
        case .free: Color(.systemGray)
        default: Color(uiColor: ChartColor.blue)
        }
    }
}

extension PlanTargetId {
    var label: String {
        switch self {
        case .google: "Training calendar"
        case .intervalsIcu: "intervals.icu"
        default: rawValue
        }
    }
}

/// "Dec 28", for a day of the plan.
func formatShortDay(_ day: String) -> String { formatPlanDay(day, .dateTime.month(.abbreviated).day()) }

/// The day in another form; the text itself when it is no day.
func formatPlanDay(_ day: String, _ style: Date.FormatStyle) -> String {
    var style = style
    style.timeZone = .gmt
    return PlanDay.date(day)?.formatted(style) ?? day
}
