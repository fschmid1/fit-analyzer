import FitAPI
import FitStore
import SwiftUI

struct ActivitiesScreen: View {
    let library: FitLibrary

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cached(.activities)
            } refresh: {
                try await library.refreshActivities()
            },
            empty: { $0.isEmpty ? EmptyNote(title: "No activities yet", icon: "bicycle") : nil }
        ) { activities in
            List(activities) { activity in
                NavigationLink(value: Route.activity(activity.id)) { ActivityRow(activity: activity) }
            }
        }
        .navigationTitle("Activities")
    }
}

private struct ActivityRow: View {
    let activity: ActivityListItem

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(formatDay(activity.date)).font(.headline)
            Text(details).font(.subheadline).foregroundStyle(.secondary)
        }
    }

    private var details: String {
        let summary = activity.summary
        return [
            formatDuration(seconds: summary.totalTimerTime),
            summary.totalDistanceKm.map(formatDistance),
            summary.avgPower.map { "\(Int($0.rounded())) W" },
            summary.locationCity,
        ].compactMap { $0 }.joined(separator: " · ")
    }
}

/// The summary only. Charts, map and analysis are Phase 2.
struct ActivityScreen: View {
    let library: FitLibrary
    let id: String

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cached(.activity(id))
            } refresh: {
                try await library.refreshActivity(id)
            }
        ) { activity in
            let summary = activity.summary
            List {
                row("Date", formatDay(activity.date))
                row("Duration", formatDuration(seconds: summary.totalTimerTime))
                row("Distance", summary.totalDistanceKm.map(formatDistance))
                row("Average power", summary.avgPower, "W")
                row("Normalized power", summary.normalizedPower, "W")
                row("Average heart rate", summary.avgHeartRate, "bpm")
                row("Average cadence", summary.avgCadence, "rpm")
                row("Work", summary.totalWork.map { $0 / 1000 }, "kJ")
            }
        }
        .navigationTitle("Activity")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func row(_ label: String, _ value: String?) -> some View {
        if let value { LabeledContent(label, value: value) }
    }

    private func row(_ label: String, _ value: Double?, _ unit: String) -> some View {
        row(label, value.map { "\(Int($0.rounded())) \(unit)" })
    }
}
