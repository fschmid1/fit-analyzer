import FitAPI
import FitStore
import SwiftUI

struct PlanScreen: View {
    let library: FitLibrary
    /// The day a link points to, or nil for the coming plan.
    @Binding var date: String?

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                date == nil ? await library.cached(.plan) : nil
            } refresh: {
                if let date { try await library.plan(around: date) } else { try await library.refreshPlan() }
            },
            empty: note
        ) { plan in
            ScrollViewReader { proxy in
                List {
                    ForEach(days(plan), id: \.self) { day in
                        Section(formatDay(day)) {
                            ForEach(plan.workouts.filter { $0.date == day }) { WorkoutRow(workout: $0) }
                        }
                        .id(day)
                    }
                }
                .onAppear {
                    if let date { proxy.scrollTo(date, anchor: .top) }
                }
            }
        }
        // Another day is another document.
        .id(date)
        .navigationTitle("Plan")
        .toolbar {
            if date != nil { Button("Coming days") { date = nil } }
        }
    }

    private func days(_ plan: TrainingPlanResponse) -> [String] {
        Set(plan.workouts.map(\.date)).sorted()
    }

    private func note(_ plan: TrainingPlanResponse) -> EmptyNote? {
        if !plan.connected {
            return EmptyNote(
                title: "No calendar connected", icon: "calendar.badge.exclamationmark",
                detail: "Connect intervals.icu or Google Calendar in the web app.")
        }
        return plan.workouts.isEmpty ? EmptyNote(title: "Nothing planned", icon: "calendar") : nil
    }
}

private struct WorkoutRow: View {
    let workout: PlanWorkout

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(workout.focus).font(.headline)
            Text("\(workout.startTime) · \(formatDuration(seconds: workout.durationMinutes * 60))")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let description = workout.description, !description.isEmpty {
                Text(description).font(.footnote).lineLimit(3)
            }
        }
    }
}
