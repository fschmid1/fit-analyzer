import FitAPI
import FitCore
import SwiftUI
import WidgetKit

struct WorkoutWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "workout", provider: SnapshotProvider()) { entry in
            SnapshotView(entry: entry) { WorkoutView(day: $0) }
                .widgetURL(entry.content.day.map { WidgetLink.plan(on: $0.date) } ?? WidgetLink.plan)
        }
        .configurationDisplayName("Today's workout")
        .description("What is planned for today.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

private struct WorkoutView: View {
    let day: WidgetDay

    var body: some View {
        switch day.plan {
        case .workout(let workout, let others): PlannedWorkoutView(day: day, workout: workout, others: others)
        case .nothingPlanned:
            note("checkmark.circle", "No workout today", "Nothing is planned.")
        case .notConnected:
            note("calendar.badge.plus", "No calendar", "Connect intervals.icu or Google Calendar in the app.")
        case .unavailable:
            note("calendar.badge.exclamationmark", "Plan not loaded", "Your calendar did not answer.")
        case .outOfDate:
            note("arrow.clockwise", "Plan out of date", "Open the app to see today's plan.")
        }
    }

    private func note(_ icon: String, _ title: String, _ detail: String) -> some View {
        WidgetNote(icon: icon, title: title, detail: detail, age: day.age)
    }
}

private struct PlannedWorkoutView: View {
    let day: WidgetDay
    let workout: TodayWorkout
    let others: [TodayWorkout]

    @Environment(\.widgetFamily) private var family
    @Environment(\.dynamicTypeSize) private var textSize

    private var time: String { "\(workout.startTime) · \(formatMinutes(workout.durationMinutes))" }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label("\(workout.startTime) \(workout.title)", systemImage: workout.sport.icon).privacySensitive()
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Text(workout.title).font(.headline).widgetAccentable()
                // Beside the title it would cost a third of the width.
                HStack(spacing: 4) {
                    Image(systemName: workout.sport.icon).imageScale(.small).accessibilityLabel(workout.sport.label)
                    Text(time)
                }
                if let detail = workout.target ?? more ?? day.age { Text(detail).foregroundStyle(.secondary) }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .privacySensitive()
            .accessibilityElement(children: .combine)
        default: home
        }
    }

    private var home: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Image(systemName: workout.sport.icon).font(.title3).foregroundStyle(workout.sport.color)
                    .widgetAccentable()
                    .accessibilityLabel(workout.sport.label)
                Spacer()
                Text(PlanDay.formatted(day.date, .dateTime.weekday(.abbreviated).day()))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            VStack(alignment: .leading, spacing: 3) {
                Text(workout.title).font(.headline).lineLimit(2)
                Text(time).font(.subheadline)
                if let target = workout.target {
                    // Joined up, so that a range does not break after its dash.
                    Text(target.replacing("–", with: "\u{2060}–\u{2060}"))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        .minimumScaleFactor(0.5)
                }
            }
            .minimumScaleFactor(0.7)
            .privacySensitive()
            // Large text needs the room for the workout itself.
            if family != .systemSmall || !textSize.isAccessibilitySize || day.age != nil { footer }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    @ViewBuilder private var footer: some View {
        if family == .systemMedium, let other = others.first {
            HStack {
                Label("\(other.startTime) \(other.title)", systemImage: other.sport.icon).privacySensitive()
                Spacer(minLength: 4)
                AgeText(age: day.age)
            }
            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        } else if let more {
            Text([more, day.age].compactMap { $0 }.joined(separator: " · "))
                .font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
        } else {
            AgeText(age: day.age)
        }
    }

    private var more: String? { others.isEmpty ? nil : "+\(others.count) more" }
}
