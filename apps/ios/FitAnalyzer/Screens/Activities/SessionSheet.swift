import FitAPI
import FitCore
import SwiftUI

/// Everything known about a cross-training session. There is nothing to edit:
/// intervals.icu or Apple Health owns it.
struct SessionSheet: View {
    let session: CrossTrainingSession
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("Sport", session.sportLabel)
                    row("Date", formatDay(session.date))
                    row("Start", session.startTime)
                    row("Time", formatDuration(seconds: session.durationSeconds))
                    if let elapsed = session.elapsedSeconds, elapsed > session.durationSeconds {
                        row("Elapsed", formatDuration(seconds: elapsed))
                    }
                    row("Distance", session.distanceKm.map(formatDistance))
                }
                Section {
                    row("Average heart rate", session.avgHeartRate.map { "\(formatNumber($0)) bpm" })
                    row("Maximum heart rate", session.maxHeartRate.map { "\(formatNumber($0)) bpm" })
                    row("Load", session.trainingLoad.map(formatNumber))
                    row("Lifted", session.kgLifted.map { "\(formatNumber($0)) kg" })
                }
                if let description = session.description, !description.isEmpty {
                    Section("Notes") { Text(description).textSelection(.enabled) }
                }
                Section {
                    row("Tags", session.tags.isEmpty ? nil : session.tags.joined(separator: ", "))
                    row("Source", session.sourceLabel)
                }
            }
            .navigationTitle(session.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
        .presentationDetents([.medium, .large])
    }

    @ViewBuilder private func row(_ label: String, _ value: String?) -> some View {
        if let value { LabeledContent(label, value: value) }
    }
}

extension CrossTrainingSession {
    var sourceLabel: String {
        switch source {
        case "apple-health": "Apple Health"
        case "intervals-icu": "intervals.icu"
        default: source
        }
    }

    var icon: String {
        switch sport {
        case "WeightTraining", "Crossfit": "dumbbell.fill"
        case "Run": "figure.run"
        case "Walk": "figure.walk"
        case "Hike": "figure.hiking"
        case "Swim": "figure.pool.swim"
        case "Rowing": "figure.rower"
        case "Yoga": "figure.yoga"
        default: "figure.mixed.cardio"
        }
    }

    var color: Color {
        switch sport {
        case "WeightTraining", "Crossfit": Color(uiColor: ChartColor.orange)
        case "Run", "Walk", "Hike": Color(uiColor: ChartColor.green)
        case "Swim", "Rowing": Color(uiColor: ChartColor.aqua)
        default: Color(uiColor: ChartColor.violet)
        }
    }
}

/// A whole number, rounded like the web app does.
func formatNumber(_ value: Double) -> String {
    value.jsRounded.formatted(.number.precision(.fractionLength(0)))
}
