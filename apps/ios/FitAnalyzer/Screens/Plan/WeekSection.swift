import FitAPI
import FitCore
import SwiftUI

/// One Plan week as an agenda: every day with its workouts and the rides that
/// were recorded on it.
struct WeekSection: View {
    let weeks: [PlanWeek]
    let week: PlanWeek
    let today: String?
    let focus: String?
    let rides: [ActivityListItem]
    @Binding var selection: String?

    private enum Entry: Hashable {
        case workout(PlanWorkout)
        case ride(ActivityListItem)
        case rest
    }

    private struct Row: Identifiable {
        let day: String
        let entry: Entry
        /// The first row of a day carries the date, and the link to the day.
        let isFirst: Bool
        var id: String {
            if isFirst { return day }
            return switch entry {
            case .workout(let workout): "workout/\(workout.id)"
            case .ride(let ride): "ride/\(ride.id)"
            case .rest: "rest/\(day)"
            }
        }
    }

    var body: some View {
        Section {
            WeekSwitcher(weeks: weeks, week: week, today: today, selection: $selection)
            ForEach(rows) { row in
                content(row)
                    .listRowBackground(row.day == focus ? Color.accentColor.opacity(0.12) : nil)
            }
        }
    }

    private var rows: [Row] {
        week.days.flatMap { day in
            let entries =
                week.workouts(on: day).map(Entry.workout)
                + rides.filter { $0.date.hasPrefix(day) }.map(Entry.ride)
            return (entries.isEmpty ? [.rest] : entries).enumerated().map { index, entry in
                Row(day: day, entry: entry, isFirst: index == 0)
            }
        }
    }

    @ViewBuilder private func content(_ row: Row) -> some View {
        switch row.entry {
        case .workout(let workout):
            NavigationLink(value: Route.workout(workout)) { line(row) { WorkoutRow(workout: workout) } }
        case .ride(let ride):
            NavigationLink(value: Route.activity(ride.id)) { line(row) { RideRow(ride: ride) } }
        case .rest:
            line(row) { Text("Rest").foregroundStyle(.secondary) }
        }
    }

    private func line(_ row: Row, @ViewBuilder _ content: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            DayMark(day: row.day, isToday: row.day == today).opacity(row.isFirst ? 1 : 0)
            content().frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct DayMark: View {
    let day: String
    let isToday: Bool
    /// The same for every day, or the workouts would not line up.
    @ScaledMetric(relativeTo: .title3) private var width = 34.0

    var body: some View {
        VStack(spacing: 0) {
            Text(formatPlanDay(day, .dateTime.weekday(.abbreviated))).font(.caption2.weight(.semibold))
                .foregroundStyle(isToday ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            Text(formatPlanDay(day, .dateTime.day())).font(.title3.weight(isToday ? .bold : .regular)).monospacedDigit()
                .foregroundStyle(isToday ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
        }
        .frame(width: width)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .accessibilityElement()
        .accessibilityLabel(formatPlanDay(day, .dateTime.weekday(.wide).month().day()) + (isToday ? ", today" : ""))
    }
}

private struct WeekSwitcher: View {
    let weeks: [PlanWeek]
    let week: PlanWeek
    let today: String?
    @Binding var selection: String?

    var body: some View {
        let index = weeks.firstIndex { $0.key == week.key } ?? 0
        HStack(spacing: 4) {
            if weeks.count > 1 { step("Previous week", "chevron.left", to: index - 1) }
            Menu {
                Picker("Week", selection: Binding { week.key } set: { selection = $0 }) {
                    ForEach(weeks) { Text(range($0) + ($0.contains(today) ? " · This week" : "")).tag($0.key) }
                }
            } label: {
                VStack(spacing: 2) {
                    Text(range(week)).font(.headline).foregroundStyle(Color.primary)
                    Text(detail).font(.caption).foregroundStyle(Color.secondary).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(.rect)
            }
            .disabled(weeks.count < 2)
            .accessibilityHint(weeks.count < 2 ? "" : "Shows all weeks of the plan")
            if weeks.count > 1 { step("Next week", "chevron.right", to: index + 1) }
        }
    }

    private func step(_ title: String, _ icon: String, to index: Int) -> some View {
        Button {
            selection = weeks[index].key
        } label: {
            Label(title, systemImage: icon).labelStyle(.iconOnly).frame(width: 44, height: 44).contentShape(.rect)
        }
        // Borderless, or tapping anywhere in the row presses it.
        .buttonStyle(.borderless)
        .disabled(!weeks.indices.contains(index))
    }

    private func range(_ week: PlanWeek) -> String {
        "\(formatShortDay(week.start)) – \(formatShortDay(week.end))"
    }

    private var detail: String {
        let count = week.workouts.count
        let parts = [
            week.contains(today) ? "This week" : nil, "\(count) \(count == 1 ? "session" : "sessions")",
            formatMinutes(week.minutes), week.key,
        ]
        return parts.compactMap(\.self).joined(separator: " · ")
    }
}

private struct WorkoutRow: View {
    let workout: PlanWorkout

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(workout.focus).font(.headline)
            HStack(spacing: 6) {
                Image(systemName: workout.sport.icon).foregroundStyle(workout.sport.color).accessibilityHidden(true)
                Text(detail)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            if !workout.steps.isEmpty { ProfileThumbnail(steps: workout.steps) }
        }
    }

    private var detail: String {
        let parts = [
            workout.startTime, formatMinutes(workout.durationMinutes), workout.sport.label,
            workout.edited ? "Edited" : nil,
        ]
        return parts.compactMap(\.self).joined(separator: " · ")
    }
}

/// A ride that was recorded on the day. The server does not say whether it was
/// the planned workout, so neither does this.
private struct RideRow: View {
    let ride: ActivityListItem

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Recorded ride").font(.subheadline.weight(.medium))
            HStack(spacing: 6) {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.good).accessibilityHidden(true)
                Text(detail)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
    }

    private var detail: String {
        let parts = [
            formatMinutes(ride.summary.totalTimerTime / 60), ride.summary.totalDistanceKm.map(formatDistance),
        ]
        return parts.compactMap(\.self).joined(separator: " · ")
    }
}

/// The shape of a workout: how long and how hard each step is.
private struct ProfileThumbnail: View {
    let steps: [WorkoutStepItem]

    var body: some View {
        let segments = steps.segments()
        let total = max(segments.last?.end ?? 0, 1)
        let top = max(segments.compactMap { $0.step.target?.pct }.max() ?? 0, 100)
        Canvas { context, size in
            for segment in segments {
                let percent = segment.step.target?.pct ?? WorkoutProfileChart.untargetedHeight
                let height = size.height * percent / top
                let width = size.width * segment.minutes / total
                let bar = CGRect(
                    x: size.width * segment.start / total, y: size.height - height,
                    // A hair between the steps, but never nothing of a step.
                    width: max(width - 1, 0.5), height: height)
                context.fill(Path(bar), with: .color(segment.color))
            }
        }
        .frame(height: 24)
        .accessibilityHidden(true)
    }
}
