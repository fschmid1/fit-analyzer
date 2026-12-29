import Charts
import FitAPI
import FitCore
import FitStore
import SwiftUI

/// Everything about one planned workout.
struct WorkoutScreen: View {
    let library: FitLibrary
    let workout: PlanWorkout
    @Environment(AppModel.self) private var app
    /// For the watts behind the targets; unknown, only the percentages show.
    @State private var ftp: Double?
    @ScaledMetric(relativeTo: .title2) private var iconWidth = 32.0

    var body: some View {
        List {
            Section {
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: workout.sport.icon).font(.title2).foregroundStyle(workout.sport.color)
                        .frame(width: iconWidth)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(workout.focus).font(.title3.bold())
                        Text("\(formatDay(workout.date)), \(workout.startTime)")
                        Text(detail)
                    }
                    .font(.subheadline)
                }
                .accessibilityElement(children: .combine)
                if workout.edited {
                    Label("You changed this workout, so the coach leaves it as it is.", systemImage: "pencil")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if let description = workout.description, !description.isEmpty {
                    Text(description).textSelection(.enabled)
                }
            }
            if !workout.steps.isEmpty {
                Section("Profile") { WorkoutProfileChart(steps: workout.steps, ftp: ftp) }
                Section {
                    ForEach(Array(workout.steps.enumerated()), id: \.offset) { _, item in
                        StepItemRow(item: item, ftp: ftp)
                    }
                } header: {
                    Text("Steps")
                } footer: {
                    if let ftp { Text("Watts for an FTP of \(ftp.formatted(.number.precision(.fractionLength(0)))) W.") }
                }
            }
        }
        .navigationTitle("Workout")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: app.profileChanges) {
            ftp = await library.cachedFtp()
            if let fresh = try? await library.refreshFtp() { ftp = fresh }
        }
    }

    private var detail: String {
        let structured = workout.steps.totalMinutes
        let parts = [
            workout.sport.label, formatMinutes(workout.durationMinutes),
            structured > 0 ? "\(formatMinutes(structured)) in steps" : nil,
        ]
        return parts.compactMap(\.self).joined(separator: " · ")
    }
}

private struct StepItemRow: View {
    let item: WorkoutStepItem
    let ftp: Double?

    var body: some View {
        switch item {
        case .step(let step): StepRow(step: step, ftp: ftp)
        case .repeat(let set):
            VStack(alignment: .leading, spacing: 8) {
                Label("\(set.repeat) ×", systemImage: "repeat").font(.subheadline.bold())
                    .accessibilityLabel("Repeat \(set.repeat) times")
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(set.steps.enumerated()), id: \.offset) { _, step in StepRow(step: step, ftp: ftp) }
                }
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Capsule().fill(.quaternary).frame(width: 3) }
            }
        case .unknown: Text("A step this version of the app cannot show").foregroundStyle(.secondary)
        }
    }
}

private struct StepRow: View {
    let step: WorkoutStep
    let ftp: Double?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Circle().fill(step.kind.color).frame(width: 9, height: 9).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) { facts }
                    VStack(alignment: .leading, spacing: 2) { facts }
                }
                if let note = step.note { Text(note).font(.subheadline).foregroundStyle(.secondary) }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var facts: some View {
        Text(step.durationLabel).fontWeight(.semibold).monospacedDigit()
        if let target = step.target {
            Text(target.label)
            if let watts = target.watts(ftp: ftp) { Text(watts).foregroundStyle(.secondary) }
        }
        if step.kind != .interval { Text(step.kind.label).foregroundStyle(.secondary) }
    }
}

extension WorkoutSegment {
    var color: Color { step.target == nil ? Color(.systemGray3) : step.kind.color }
}

/// Duration against intensity, with the target range as the lighter top.
struct WorkoutProfileChart: View {
    let steps: [WorkoutStepItem]
    let ftp: Double?
    @State private var minute: Double?

    /// How high a step without a target is drawn, in percent. It is grey and in
    /// the legend, because the height means nothing.
    static let untargetedHeight = 40.0

    var body: some View {
        let segments = profile
        let selected = minute.flatMap { segments.segment(at: $0) }
        VStack(alignment: .leading, spacing: 10) {
            Text(selected?.step.summary(ftp: ftp) ?? "Hold and drag to read a step")
                .font(.subheadline)
                .foregroundStyle(selected == nil ? .secondary : .primary)
                .accessibilityHidden(true)
            chart(segments, selected: selected)
            legend(segments)
        }
        .padding(.vertical, 4)
    }

    /// Long sets are drawn with fewer copies once the marks become too many.
    private var profile: [WorkoutSegment] {
        let full = steps.segments(maxCopies: 20)
        return full.count <= 200 ? full : steps.segments()
    }

    private func chart(_ segments: [WorkoutSegment], selected: WorkoutSegment?) -> some View {
        let end = segments.last?.end ?? 0
        let top = segments.compactMap { $0.step.target.map { $0.range?.high ?? $0.pct } }.max() ?? 0
        return Chart {
            ForEach(segments) { segment in
                let target = segment.step.target
                let low = target.map { $0.range?.low ?? $0.pct } ?? Self.untargetedHeight
                let opacity = selected == nil || selected == segment ? 1 : 0.4
                RectangleMark(
                    xStart: .value("Start", segment.start), xEnd: .value("End", segment.end),
                    yStart: .value("Base", 0), yEnd: .value("Target", low)
                )
                .foregroundStyle(segment.color.opacity(opacity))
                if let range = target?.range {
                    RectangleMark(
                        xStart: .value("Start", segment.start), xEnd: .value("End", segment.end),
                        yStart: .value("Low", range.low), yEnd: .value("High", range.high)
                    )
                    .foregroundStyle(segment.color.opacity(opacity * 0.5))
                }
            }
        }
        .chartXScale(domain: 0...max(end, 1))
        .chartYScale(domain: 0...max(top * 1.05, 110))
        .chartXSelection(value: $minute)
        .chartXAxis {
            AxisMarks(values: .automatic(desiredCount: 5)) { value in
                AxisGridLine().foregroundStyle(Color(.separator).opacity(0.5))
                AxisValueLabel { Text(formatMinutes(value.as(Double.self) ?? 0)) }
            }
        }
        .chartYAxis {
            AxisMarks(values: [0, 50, 100, 150, 200].filter { $0 <= max(top * 1.05, 110) }) { value in
                AxisGridLine().foregroundStyle(Color(.separator).opacity(0.5))
                AxisValueLabel { Text("\(value.as(Int.self) ?? 0)%") }
            }
        }
        .frame(height: 180)
        .accessibilityElement()
        .accessibilityLabel("Workout profile")
        .accessibilityValue(
            "\(formatMinutes(end))\(top > 0 ? ", up to \(Int(top)) percent of the threshold" : ""). The steps follow below.")
    }

    @ViewBuilder private func legend(_ segments: [WorkoutSegment]) -> some View {
        let targeted = segments.filter { $0.step.target != nil }
        let kinds = Set(targeted.map(\.step.kind))
        let hasUntargeted = targeted.count < segments.count
        let entries: [(String, Color)] =
            [
                (kinds.contains(.interval), kinds.count == 1 ? "With a target" : "Interval", WorkoutStepKind.interval.color),
                (kinds.contains(.recovery), "Recovery", WorkoutStepKind.recovery.color),
                (
                    kinds.contains(.warmup) || kinds.contains(.cooldown), "Warm-up and cool-down",
                    WorkoutStepKind.warmup.color
                ),
                (hasUntargeted, "No target", Color(.systemGray3)),
            ].filter(\.0).map { ($0.1, $0.2) }
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) { legendEntries(entries) }
            VStack(alignment: .leading, spacing: 4) { legendEntries(entries) }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .accessibilityHidden(true)
        Text("Percent of \(threshold)").font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
    }

    @ViewBuilder private func legendEntries(_ entries: [(String, Color)]) -> some View {
        if entries.count > 1 {
            ForEach(entries, id: \.0) { name, color in
                HStack(spacing: 5) {
                    RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 10, height: 10)
                    Text(name)
                }
            }
        }
    }

    private var threshold: String {
        let metrics = Set(steps.segments().compactMap(\.step.target?.metric))
        return switch metrics {
        case [.power]: "FTP"
        case [.hr]: "the threshold heart rate"
        case [.pace]: "the threshold pace"
        default: "the threshold"
        }
    }
}
