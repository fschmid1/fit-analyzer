import FitAPI
import FitCore
import SwiftUI

struct ActivityLookupView: View {
    let ride: ActivityLookupDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Activity · \(ride.date)").foregroundStyle(.secondary)
            ToolFactGrid(facts: ride.facts)
            if !ride.peaks.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Peak power").font(.caption).foregroundStyle(.secondary)
                    ToolFactGrid(facts: ride.peaks)
                }
            }
            if let intervals = ride.intervals { Text(intervals).foregroundStyle(.secondary) }
            OpenRideButton(activityId: ride.activityId)
        }
    }
}

struct CardiacDriftView: View {
    let drift: CardiacDriftDisplay
    @State private var showsAll = false
    private static let limit = 6

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            let shown = showsAll ? drift.blocks : Array(drift.blocks.prefix(Self.limit))
            ForEach(shown.indices, id: \.self) { index in
                let block = shown[index]
                VStack(alignment: .leading, spacing: 2) {
                    ToolRow(name: "\(block.range) · \(block.effort)", value: block.watts)
                    HStack(spacing: 6) {
                        Circle().fill(color(block.interpretation)).frame(width: 8, height: 8)
                        Text("Drift \(block.drift)").fontWeight(.medium)
                        Text(block.interpretation).foregroundStyle(.secondary)
                    }
                }
                .monospacedDigit()
                .accessibilityElement(children: .combine)
            }
            if drift.blocks.count > Self.limit, !showsAll {
                Button("Show all \(drift.blocks.count)") { showsAll = true }
                    .buttonStyle(.borderless).frame(minHeight: 44)
            }
        }
    }

    private func color(_ interpretation: String) -> Color {
        switch interpretation {
        case "excellent": .good
        case "good": .power
        case "moderate fatigue": .interval
        case "significant decoupling": .heartRate
        default: .secondary
        }
    }
}

struct HighlightView: View {
    let highlight: ChartHighlight
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let label = highlight.label { Text(label).fontWeight(.medium) }
            Text(highlight.rangeText).monospacedDigit().foregroundStyle(.secondary)
            // A stored card may be from before this launch, which knows no highlights.
            OpenRideButton(activityId: highlight.activityId, title: "Open ride") { app.highlights.add(highlight) }
        }
    }
}

struct WeatherView: View {
    let weather: WeatherDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(weather.title, systemImage: icon).foregroundStyle(.secondary)
            ToolFactGrid(facts: weather.facts)
        }
    }

    private var icon: String {
        switch weather.sky {
        case .hot: "thermometer.sun"
        case .rain: "cloud.rain"
        case .wind: "wind"
        case .clear: "sun.max"
        }
    }
}

struct RideRecommendationView: View {
    let ride: RideRecommendationDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(ride.recommendation).font(.subheadline.weight(.semibold))
            if !ride.rationale.isEmpty { Text(ride.rationale) }
            if !ride.facts.isEmpty {
                Text(ride.facts.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                    .monospacedDigit()
            }
        }
    }
}

struct EventCountdownView: View {
    let event: EventCountdownDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ToolRow(name: event.name, value: event.date).fontWeight(.medium)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(event.days).font(.title2.weight(.semibold)).monospacedDigit()
                Text("days")
                if let weeks = event.weeks { Text("(\(weeks))").foregroundStyle(.secondary) }
            }
            .accessibilityElement(children: .combine)
            if let phase = event.phase { Text(phase).fontWeight(.medium) }
            if let advice = event.advice { Text(advice).foregroundStyle(.secondary) }
        }
    }
}

struct WorkoutView: View {
    let workout: WorkoutDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(workout.focus.capitalized).font(.subheadline.weight(.semibold))
                Text(workout.summary).foregroundStyle(.secondary)
            }
            if let warmup = workout.warmup { phase("Warmup", warmup) }
            ForEach(workout.intervals.indices, id: \.self) { index in
                let interval = workout.intervals[index]
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(index + 1).").foregroundStyle(.secondary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(interval.name)
                        Text([interval.target, interval.rest].compactMap { $0 }.joined(separator: " · "))
                            .foregroundStyle(.secondary)
                            .accessibilityLabel(
                                interval.target + (interval.rest.map { ", rest \($0.dropFirst(3))" } ?? ""))
                    }
                }
                .monospacedDigit()
                .accessibilityElement(children: .combine)
            }
            if let cooldown = workout.cooldown { phase("Cooldown", cooldown) }
        }
    }

    private func phase(_ name: LocalizedStringKey, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(name)
            Text(text).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}
